from __future__ import annotations

import json
import os
import platform
import re
import shutil
import stat
import tempfile
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Iterable

from .resources import executable_directory
from .runner import CommandRunner, CommandSpec

PUBLIC_REPOSITORY_URL = "https://github.com/VisusVision/TalkingSlides.git"
PUBLIC_REPOSITORY_PATTERN = re.compile(r"https://github\.com/VisusVision/TalkingSlides(?:\.git)?/?", re.I)
CANDIDATE_REVISION_ENV = "TALKINGSLIDES_SETUP_TARGET_REVISION"
CANDIDATE_LOCAL_ONLY = "This release candidate uses an existing checkout of its exact revision. Select it on the Repository page."
RUNTIME_SOURCE_PATHS = (
    ".dockerignore", "infra/.env.example", "infra/docker-compose.yml", "infra/dockerfiles",
    "services", "scripts", "tools/setup_assistant", "packaging/setup_assistant",
)

REPOSITORY_MARKERS = (
    "infra/docker-compose.yml",
    "scripts/windows-runtime.ps1",
    "tools/setup_assistant/__init__.py",
    "services/api",
    "services/frontend",
)
RECENT_REPOSITORY_LIMIT = 5
SETTINGS_SCHEMA = 2


class RepositoryState(str, Enum):
    NONE_SELECTED = "no_repository_selected"
    CANDIDATE_DETECTED = "repository_candidate_detected"
    VALID_SELECTED = "valid_repository_selected"
    INVALID_SELECTED = "invalid_repository_selected"
    CLONING = "cloning"
    CLONE_FAILED = "clone_failed"
    SYSTEM_ONLY = "system_only"


@dataclass(frozen=True)
class RepositoryValidation:
    path: Path
    valid: bool
    missing_markers: tuple[str, ...]
    git_metadata: bool = False
    revision_issue: str = ""

    @property
    def problem(self) -> str:
        return self.revision_issue or f"Missing project markers: {', '.join(self.missing_markers)}"


@dataclass(frozen=True)
class RepositorySettings:
    repository: Path | None = None
    recent_repositories: tuple[Path, ...] = ()
    system_only: bool = False


@dataclass(frozen=True)
class RepositoryContext:
    state: RepositoryState
    validation: RepositoryValidation | None = None
    message: str = ""

    @property
    def repository(self) -> Path | None:
        if self.validation and self.validation.valid:
            return self.validation.path
        return None


def canonicalize_path(path: str | os.PathLike[str]) -> Path:
    value = os.fspath(path).strip()
    if not value:
        raise ValueError("Repository path is empty.")
    if any(character in value for character in "\0\n\r\t"):
        raise ValueError("Repository path contains unsupported control characters.")
    return Path(value).expanduser().resolve(strict=False)


def plain_path(path: Path) -> Path:
    """Check lexical components before following any filesystem indirection."""
    path = path.expanduser().absolute()
    if ".." in path.parts:
        raise ValueError("Choose a path without parent traversal.")
    for component in (*reversed(path.parents), path):
        try:
            metadata = component.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(metadata.st_mode) or getattr(metadata, "st_file_attributes", 0) & 0x400:
            raise ValueError("Linked paths, junctions and reparse points are unavailable for this operation.")
    return path


def has_public_origin(root: Path) -> bool:
    # Read only local Git configuration. Avoid includes, URL rewrites and credential helpers.
    import configparser

    config = configparser.ConfigParser(interpolation=None, strict=True)
    try:
        git_config = plain_path(root / ".git" / "config")
        if git_config.stat().st_size > 65536:
            return False
        config.read_string(git_config.read_text(encoding="utf-8"))
        origin = config.get('remote "origin"', "url", fallback="")
        return bool(PUBLIC_REPOSITORY_PATTERN.fullmatch(origin))
    except (configparser.Error, OSError, UnicodeError, ValueError):
        return False


def candidate_revision() -> str:
    return os.environ.get(CANDIDATE_REVISION_ENV, "")


def _candidate_issue(root: Path, expected: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{40}", expected):
        return "The Setup Assistant candidate revision is invalid. Verify the package checksum."
    git = shutil.which("git")
    if not git:
        return "Git is required to verify this release candidate."
    runner = CommandRunner()
    options = {
        "cwd": root,
        "timeout_seconds": 10,
        "exclude_env_prefixes": ("GIT_",),
        "env": {"GIT_OPTIONAL_LOCKS": "0"},
    }
    identity = runner.run(CommandSpec.create((git, "rev-parse", "--show-prefix", "HEAD"), **options))
    if not identity.ok or identity.stdout.rstrip("\r\n").splitlines() != ["", expected]:
        return f"Select the repository root at candidate revision {expected}."
    changes = runner.run(CommandSpec.create(
        (git, "status", "--porcelain=v1", "--untracked-files=all", "--", *RUNTIME_SOURCE_PATHS), **options
    ))
    if not changes.ok:
        return "Git could not verify the candidate's runtime source files."
    if changes.stdout.strip():
        return "This checkout has local runtime source changes. Select a checkout with the reviewed runtime files."
    return ""


def validate_repository(path: str | os.PathLike[str]) -> RepositoryValidation:
    try:
        plain_path(Path(os.fspath(path).strip()))
        candidate = canonicalize_path(path)
    except (OSError, ValueError):
        candidate = Path(os.fspath(path) or ".").expanduser().absolute()
        return RepositoryValidation(candidate, False, REPOSITORY_MARKERS)
    missing: list[str] = []
    for marker in REPOSITORY_MARKERS:
        target = candidate / marker
        try:
            plain_path(target)
            present = target.is_dir() if marker in {"services/api", "services/frontend"} else target.is_file()
        except (OSError, ValueError):
            present = False
        if not present:
            missing.append(marker)
    legacy_markers = {"scripts/windows-runtime.ps1", "tools/setup_assistant/__init__.py"}
    if missing and set(missing) <= legacy_markers and has_public_origin(candidate):
        missing.clear()
    expected = candidate_revision()
    revision_issue = _candidate_issue(candidate, expected) if expected and not missing else ""
    return RepositoryValidation(
        candidate,
        not missing and not revision_issue,
        tuple(missing),
        (candidate / ".git").exists(),
        revision_issue,
    )


def preference_path() -> Path:
    if platform.system() == "Windows":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "TalkingSlides" / "setup-assistant.json"


def load_repository_settings(path: Path | None = None) -> RepositorySettings:
    target = path or preference_path()
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, ValueError, TypeError):
        return RepositorySettings()
    if not isinstance(data, dict):
        return RepositorySettings()

    def read_path(value: object) -> Path | None:
        if not isinstance(value, str) or not value.strip():
            return None
        try:
            return canonicalize_path(value)
        except (OSError, ValueError):
            return None

    selected = read_path(data.get("repository"))
    recent_values = data.get("recent_repositories", [])
    recent: list[Path] = []
    if isinstance(recent_values, list):
        for value in recent_values:
            candidate = read_path(value)
            if candidate and candidate not in recent:
                recent.append(candidate)
    if selected and selected not in recent:
        recent.insert(0, selected)
    return RepositorySettings(
        repository=selected,
        recent_repositories=tuple(recent[:RECENT_REPOSITORY_LIMIT]),
        system_only=bool(data.get("system_only", False)),
    )


def save_repository_settings(settings: RepositorySettings, path: Path | None = None) -> Path:
    target = path or preference_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema": SETTINGS_SCHEMA,
        "repository": os.fspath(settings.repository) if settings.repository else None,
        "recent_repositories": [os.fspath(item) for item in settings.recent_repositories],
        "system_only": settings.system_only,
    }
    with tempfile.NamedTemporaryFile(mode="w", dir=target.parent, encoding="utf-8", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(payload, stream, indent=2, ensure_ascii=False)
        except BaseException:
            stream.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return target


def load_repository_preference(path: Path | None = None) -> Path | None:
    return load_repository_settings(path).repository


def save_repository_preference(repository: Path, path: Path | None = None) -> Path:
    validation = validate_repository(repository)
    if not validation.valid:
        raise ValueError(validation.problem)
    current = load_repository_settings(path)
    recent = [validation.path, *current.recent_repositories]
    unique: list[Path] = []
    for item in recent:
        if item not in unique:
            unique.append(item)
    return save_repository_settings(
        RepositorySettings(validation.path, tuple(unique[:RECENT_REPOSITORY_LIMIT]), False),
        path,
    )


def select_system_only(path: Path | None = None) -> Path:
    current = load_repository_settings(path)
    return save_repository_settings(
        RepositorySettings(current.repository, current.recent_repositories, True),
        path,
    )


def forget_repository(repository: Path, path: Path | None = None) -> Path:
    current = load_repository_settings(path)
    try:
        canonical = canonicalize_path(repository)
    except (OSError, ValueError):
        canonical = repository
    recent = tuple(item for item in current.recent_repositories if item != canonical)
    selected = None if current.repository == canonical else current.repository
    return save_repository_settings(RepositorySettings(selected, recent, current.system_only), path)


def _parents(path: Path, limit: int = 5) -> Iterable[Path]:
    current = path
    for _ in range(limit):
        yield current
        if current.parent == current:
            break
        current = current.parent


def _repository_candidates() -> list[Path]:
    candidates: list[Path] = []
    env_path = os.environ.get("TALKINGSLIDES_REPOSITORY")
    if env_path:
        candidates.append(Path(env_path))
    settings = load_repository_settings()
    if settings.repository:
        candidates.append(settings.repository)
    candidates.extend(settings.recent_repositories)
    for start in (executable_directory(), Path.cwd(), Path(__file__).resolve()):
        candidates.extend(_parents(start))
    return candidates


def discover_repository(explicit: str | os.PathLike[str] | None = None) -> RepositoryValidation | None:
    if explicit:
        return validate_repository(explicit)
    seen: set[str] = set()
    for candidate in _repository_candidates():
        try:
            resolved = plain_path(candidate)
        except (OSError, ValueError):
            continue
        key = os.path.normcase(os.fspath(resolved))
        if key in seen:
            continue
        seen.add(key)
        validation = validate_repository(resolved)
        if validation.valid and has_public_origin(validation.path):
            return validation
    return None


def initial_repository_context(explicit: str | os.PathLike[str] | None = None) -> RepositoryContext:
    if explicit:
        validation = validate_repository(explicit)
        return RepositoryContext(
            RepositoryState.VALID_SELECTED if validation.valid else RepositoryState.INVALID_SELECTED,
            validation,
            "Repository selected." if validation.valid else "The selected folder is not compatible.",
        )
    settings = load_repository_settings()
    if settings.system_only:
        return RepositoryContext(RepositoryState.SYSTEM_ONLY, message="System-only diagnostics mode.")
    if settings.repository:
        validation = validate_repository(settings.repository)
        if validation.valid:
            return RepositoryContext(RepositoryState.VALID_SELECTED, validation, "Saved repository reopened.")
    discovered = discover_repository()
    if discovered:
        return RepositoryContext(RepositoryState.CANDIDATE_DETECTED, discovered, "Compatible repository detected.")
    return RepositoryContext(RepositoryState.NONE_SELECTED, message="Choose, clone, or continue without a repository.")
