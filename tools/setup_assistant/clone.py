from __future__ import annotations

import ctypes
import os
import re
import shutil
from uuid import uuid4
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from threading import Event
from typing import Callable

from .repository import (
    CANDIDATE_LOCAL_ONLY, PUBLIC_REPOSITORY_PATTERN, PUBLIC_REPOSITORY_URL, RepositoryValidation,
    candidate_revision, has_public_origin, plain_path, validate_repository,
)
from .reports.sanitize import sanitize_text
from .runner import CommandResult, CommandRunner, CommandSpec

DEFAULT_REPOSITORY_URL = PUBLIC_REPOSITORY_URL
DEFAULT_REPOSITORY_REF = ""


@dataclass(frozen=True)
class CloneRequest:
    destination: Path
    repository_url: str = DEFAULT_REPOSITORY_URL
    ref: str = DEFAULT_REPOSITORY_REF


@dataclass
class CloneResult:
    request: CloneRequest
    executed: bool
    validation: RepositoryValidation | None = None
    command_result: CommandResult | None = None
    error: str = ""
    temporary_directory: Path | None = None

    @property
    def ok(self) -> bool:
        return bool(self.validation and self.validation.valid and not self.error)


def sanitized_repository_url(repository_url: str) -> str:
    return PUBLIC_REPOSITORY_URL if PUBLIC_REPOSITORY_PATTERN.fullmatch(repository_url) else "(unsupported URL)"


def _directory_identity(path: Path) -> tuple[int, int]:
    metadata = plain_path(path).stat()
    return metadata.st_dev, metadata.st_ino


def _promote(source: Path, target: Path, handle=None) -> None:
    if handle is not None:
        from .windows_paths import rename_directory

        rename_directory(handle, target)
        return
    libc = ctypes.CDLL(None, use_errno=True)
    rename = getattr(libc, "renameat2", None)
    if rename is None:
        raise OSError("This filesystem host does not provide a no-replace rename.")
    if rename(-100, os.fsencode(source), -100, os.fsencode(target), 1):
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), str(target))


def _destination(path: Path) -> Path:
    raw = os.fspath(path)
    if any(ord(character) < 32 for character in raw):
        raise ValueError("Destination contains unsupported characters.")
    destination = plain_path(path)
    if not destination.name or not destination.parent.is_dir():
        raise ValueError("Choose a new folder under an existing local directory.")
    if os.name == "nt":
        if (
            destination.drive.startswith("\\")
            or destination.name.endswith((" ", "."))
            or destination.is_reserved()
            or re.search(r'[<>:"|?*]', destination.name)
        ):
            raise ValueError("Choose a regular folder name on a local drive.")
    return destination


class CloneManager:
    def __init__(
        self,
        runner: CommandRunner | None = None,
        *,
        git_executable: str | None = None,
    ) -> None:
        self.runner = runner or CommandRunner()
        self.git_executable = git_executable if git_executable is not None else shutil.which("git.exe" if os.name == "nt" else "git")

    def preflight(self, request: CloneRequest) -> str:
        if candidate_revision():
            return CANDIDATE_LOCAL_ONLY
        if not self.git_executable:
            return "Git is unavailable. Install Git, then reopen the assistant."
        if not PUBLIC_REPOSITORY_PATTERN.fullmatch(request.repository_url):
            return "Use the public HTTPS VisusVision/TalkingSlides repository URL."
        if request.ref and (
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,119}", request.ref) or ".." in request.ref
        ):
            return "A safe branch name is required."
        try:
            destination = _destination(request.destination)
            if os.path.lexists(destination):
                return "Destination already exists. Choose a new folder or select the existing checkout separately."
            if not os.access(destination.parent, os.W_OK | os.X_OK):
                return "Destination parent is not writable."
        except (OSError, ValueError) as exc:
            return sanitize_text(str(exc))
        return ""

    def command(self, request: CloneRequest, staging: Path) -> tuple[str, ...]:
        if not self.git_executable:
            raise FileNotFoundError("Git is unavailable.")
        branch_option = ("--branch", request.ref) if request.ref else ()
        return (
            self.git_executable, "-c", "http.followRedirects=false",
            "-c", "core.symlinks=false", "clone", "--template=", "--progress",
            *branch_option, "--single-branch", "--",
            PUBLIC_REPOSITORY_URL, os.fspath(staging),
        )

    @staticmethod
    def _git_spec(argv, cwd, timeout):
        return CommandSpec.create(
            argv, cwd=cwd, timeout_seconds=timeout,
            exclude_env_prefixes=("GIT_",),
            env={
                "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "https",
            },
        )

    def _verify(self, checkout: Path, request: CloneRequest, cancel_event: Event | None) -> None:
        if not has_public_origin(checkout) or not validate_repository(checkout).valid:
            raise ValueError("Clone validation failed. Repository structure or origin did not match.")
        result = self.runner.run(self._git_spec(
            (self.git_executable, "rev-parse", "--verify", "HEAD"), checkout, 10,
        ), cancel_event)
        branch = self.runner.run(self._git_spec(
            (self.git_executable, "symbolic-ref", "--short", "HEAD"), checkout, 10,
        ), cancel_event)
        expected_branch = request.ref
        if not expected_branch:
            origin_head = self.runner.run(self._git_spec(
                (self.git_executable, "symbolic-ref", "refs/remotes/origin/HEAD"), checkout, 10,
            ), cancel_event)
            remote_prefix = "refs/remotes/origin/"
            remote_ref = origin_head.stdout.strip()
            if not origin_head.ok or not remote_ref.startswith(remote_prefix):
                raise ValueError("Clone validation failed. The origin default branch could not be verified.")
            expected_branch = remote_ref.removeprefix(remote_prefix)
        tracking = self.runner.run(self._git_spec(
            (self.git_executable, "rev-parse", "--verify", f"refs/remotes/origin/{expected_branch}"), checkout, 10,
        ), cancel_event)
        if (
            not all(item.ok for item in (result, tracking, branch))
            or not re.fullmatch(r"[0-9a-f]{40}", result.stdout.strip())
            or result.stdout.strip() != tracking.stdout.strip()
            or branch.stdout.strip() != expected_branch
        ):
            raise ValueError("Clone validation failed. Checked-out branch or commit did not match origin.")

    def execute(
        self,
        request: CloneRequest,
        *,
        confirmed: bool,
        cancel_event: Event | None = None,
        progress: Callable[[str, str], None] | None = None,
    ) -> CloneResult:
        error = self.preflight(request)
        if error:
            return CloneResult(request, False, error=error)
        if not confirmed:
            return CloneResult(request, False, error="Explicit confirmation is required.")
        if cancel_event and cancel_event.is_set():
            return CloneResult(request, False, error="Clone cancelled.")
        try:
            with ExitStack() as leases:
                return self._clone(request, cancel_event, progress, leases)
        except (OSError, ValueError) as exc:
            return CloneResult(request, False, error=sanitize_text(str(exc)))

    def _clone(self, request, cancel_event, progress, leases) -> CloneResult:
        result = staging = None
        try:
            destination = _destination(request.destination)
            parent = destination.parent
            if os.name == "nt":
                from .windows_paths import directory_handle

                leases.enter_context(directory_handle(parent))
            parent_id = _directory_identity(parent)
            candidate = parent / f".talkingslides-clone-{uuid4().hex}"
            candidate.mkdir(mode=0o700)
            staging = candidate
            if os.name == "nt":
                leases.enter_context(directory_handle(staging))
            staging_id = _directory_identity(staging)
            checkout = staging / "checkout"
            if progress:
                progress("status", "Downloading and checking out the selected branch.")
            result = self.runner.run(self._git_spec(self.command(request, checkout), staging, 600), cancel_event, progress)
            if result.cancelled or (cancel_event and cancel_event.is_set()):
                raise ValueError("Clone cancelled.")
            if not result.ok:
                raise ValueError(result.error or result.stderr.strip() or f"Git exited with code {result.exit_code}.")
            handle = leases.enter_context(directory_handle(checkout, rename=True)) if os.name == "nt" else None
            checkout_id = _directory_identity(checkout)
            if progress:
                progress("status", "Verifying the repository before moving it into place.")
            self._verify(checkout, request, cancel_event)
            if (
                _directory_identity(parent) != parent_id
                or _directory_identity(staging) != staging_id
                or _directory_identity(checkout) != checkout_id
            ):
                raise ValueError("Clone paths changed during the operation.")
            if cancel_event and cancel_event.is_set():
                raise ValueError("Clone cancelled.")
            if os.path.lexists(destination):
                raise ValueError("Destination appeared during the clone. Choose a different folder.")
            _promote(checkout, destination, handle)
            validation = validate_repository(destination)
            return CloneResult(request, True, validation=validation, command_result=result, temporary_directory=staging)
        except (OSError, ValueError) as exc:
            error = "Clone cancelled." if cancel_event and cancel_event.is_set() else sanitize_text(str(exc))
            if staging:
                error += f" Temporary files were kept in {sanitize_text(str(staging))}. You can retry."
            return CloneResult(request, result is not None, command_result=result, error=error, temporary_directory=staging)
