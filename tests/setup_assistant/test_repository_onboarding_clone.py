from __future__ import annotations

import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

import pytest
from pathlib import Path

from tools.setup_assistant.checks import CheckEngine
from tools.setup_assistant.clone import CloneManager, CloneRequest
from tools.setup_assistant.models import CheckStatus
from tools.setup_assistant.repository import (
    RECENT_REPOSITORY_LIMIT,
    RepositorySettings,
    RepositoryState,
    forget_repository,
    initial_repository_context,
    load_repository_settings,
    save_repository_preference,
    save_repository_settings,
    select_system_only,
    validate_repository,
)
from tools.setup_assistant.runner import CommandResult


def make_repository(path: Path) -> Path:
    for directory in ("infra", "scripts", "tools/setup_assistant", "services/api", "services/frontend"):
        (path / directory).mkdir(parents=True, exist_ok=True)
    (path / "infra" / "docker-compose.yml").write_text("services: {}\n", encoding="utf-8")
    (path / "scripts" / "windows-runtime.ps1").write_text("# runtime\n", encoding="utf-8")
    (path / "tools" / "setup_assistant" / "__init__.py").write_text("", encoding="utf-8")
    return path


class CloneRunner:
    def __init__(self, mode: str = "success") -> None:
        self.mode = mode
        self.specs = []

    def run(self, spec, cancel_event=None, output_callback=None):
        self.specs.append(spec)
        if 'rev-parse' in spec.argv or 'symbolic-ref' in spec.argv:
            output = '1' * 40
            if 'symbolic-ref' in spec.argv:
                output = 'refs/remotes/origin/main' if spec.argv[-1] == 'refs/remotes/origin/HEAD' else 'main'
            return CommandResult(spec.argv, str(spec.cwd), 0, output, '', 1)
        destination = Path(spec.argv[-1])
        destination.mkdir(parents=True, exist_ok=True)
        if output_callback:
            output_callback("stderr", "Cloning objects\n")
        if self.mode in {'success', 'wrong-origin'}:
            make_repository(destination)
            (destination / '.git').mkdir()
            origin = 'https://github.com/VisusVision/TalkingSlides.git' if self.mode == 'success' else 'https://github.com/example/TalkingSlides.git'
            (destination / '.git' / 'config').write_text(f'[remote "origin"]\nurl = {origin}\n')
            return CommandResult(spec.argv, str(spec.cwd), 0, "done\n", "progress\n", 1)
        if self.mode == "cancel":
            return CommandResult(spec.argv, str(spec.cwd), None, "", "", 1, cancelled=True, error="Command cancelled.")
        if self.mode == "invalid":
            return CommandResult(spec.argv, str(spec.cwd), 0, "done\n", "", 1)
        return CommandResult(spec.argv, str(spec.cwd), 7, "", "clone failed\n", 1)


def test_lookalike_repository_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "infra").mkdir()
    (tmp_path / "infra" / "docker-compose.yml").write_text("services: {}\n", encoding="utf-8")
    validation = validate_repository(tmp_path)
    assert not validation.valid
    assert "scripts/windows-runtime.ps1" in validation.missing_markers
    assert "tools/setup_assistant/__init__.py" in validation.missing_markers


def test_repository_paths_with_spaces_and_unicode_are_valid(tmp_path: Path) -> None:
    repository = make_repository(tmp_path / "Talking Slides Türkçe")
    assert validate_repository(repository).valid
    assert validate_repository(repository).path == repository.resolve()


def test_recent_repositories_are_bounded_and_forgettable(tmp_path: Path) -> None:
    settings_path = tmp_path / "settings.json"
    repositories = [make_repository(tmp_path / f"repo-{index}") for index in range(7)]
    for repository in repositories:
        save_repository_preference(repository, settings_path)
    settings = load_repository_settings(settings_path)
    assert len(settings.recent_repositories) == RECENT_REPOSITORY_LIMIT
    assert settings.recent_repositories[0] == repositories[-1].resolve()
    forget_repository(repositories[-1], settings_path)
    assert load_repository_settings(settings_path).repository is None


def test_saved_repository_disappearance_returns_to_onboarding(monkeypatch, tmp_path: Path) -> None:
    missing = tmp_path / "missing"
    monkeypatch.setattr(
        "tools.setup_assistant.repository.load_repository_settings",
        lambda path=None: RepositorySettings(missing, (missing,), False),
    )
    monkeypatch.setattr("tools.setup_assistant.repository._repository_candidates", lambda: [missing])
    context = initial_repository_context()
    assert context.state is RepositoryState.NONE_SELECTED


def test_system_only_setting_round_trip(tmp_path: Path) -> None:
    settings_path = tmp_path / "settings.json"
    save_repository_settings(RepositorySettings(), settings_path)
    select_system_only(settings_path)
    assert load_repository_settings(settings_path).system_only is True


def test_system_only_diagnostics_do_not_fail_for_repository(monkeypatch) -> None:
    monkeypatch.setattr("tools.setup_assistant.checks.engine.platform_checks", lambda *args, **kwargs: [])
    monkeypatch.setattr(CheckEngine, "_docker_checks", lambda *args, **kwargs: [])
    monkeypatch.setattr(CheckEngine, "_ollama_checks", lambda *args, **kwargs: [])
    run = CheckEngine().run(system_only=True)
    result = next(item for item in run.results if item.check_id == "repository.discovery")
    assert result.status is CheckStatus.SKIPPED
    assert run.mode == "system-only"
    repository_gated = [
        item
        for item in run.results
        if item.check_id in {
            "config.repository_required",
            "profile.repository_required",
            "git.repository_required",
        }
    ]
    assert len(repository_gated) == 3
    assert all(item.summary == "Repository required" for item in repository_gated)


def test_clone_missing_git_is_guidance_only(tmp_path: Path) -> None:
    request = CloneRequest(tmp_path / "repo")
    result = CloneManager(CloneRunner(), git_executable="").execute(request, confirmed=True)
    assert not result.executed
    assert "Git is unavailable" in result.error
    assert not request.destination.exists()


def test_successful_clone_uses_argument_array_and_validates(tmp_path: Path) -> None:
    runner = CloneRunner()
    destination = tmp_path / "path with spaces" / "Türkçe repo"
    destination.parent.mkdir()
    request = CloneRequest(destination, ref="main")
    progress = []
    result = CloneManager(runner, git_executable="git").execute(
        request,
        confirmed=True,
        progress=lambda channel, text: progress.append((channel, text)),
    )
    assert result.ok
    temporary_checkout = Path(runner.specs[0].argv[-1])
    assert temporary_checkout.parent.parent == destination.parent.resolve()
    assert temporary_checkout.parent != destination.resolve()
    assert temporary_checkout.name == 'checkout'
    assert destination.is_dir()
    assert runner.specs[0].argv[-6:-1] == (
        "--branch", "main", "--single-branch", "--", request.repository_url,
    )
    assert progress


def test_clone_without_ref_uses_and_checks_the_remote_default(tmp_path: Path) -> None:
    runner = CloneRunner()
    request = CloneRequest(tmp_path / "default-branch")
    result = CloneManager(runner, git_executable="git").execute(request, confirmed=True)

    assert result.ok
    assert "--branch" not in runner.specs[0].argv
    assert any(spec.argv[-2:] == ("symbolic-ref", "refs/remotes/origin/HEAD") for spec in runner.specs)
    assert any(spec.argv[-2:] == ("--verify", "refs/remotes/origin/main") for spec in runner.specs)


def test_failed_and_cancelled_clones_leave_the_destination_absent(tmp_path: Path) -> None:
    for mode in ("failure", "cancel"):
        destination = tmp_path / mode
        result = CloneManager(CloneRunner(mode), git_executable="git").execute(
            CloneRequest(destination),
            confirmed=True,
        )
        assert not result.ok
        assert result.temporary_directory.is_dir()
        assert not destination.exists()

    existing = tmp_path / "existing-empty"
    existing.mkdir()
    result = CloneManager(CloneRunner("failure"), git_executable="git").execute(
        CloneRequest(existing),
        confirmed=True,
    )
    assert not result.ok
    assert result.temporary_directory is None
    assert existing.is_dir()


def test_non_empty_destination_and_unsafe_ref_are_rejected(tmp_path: Path) -> None:
    destination = tmp_path / "occupied"
    destination.mkdir()
    (destination / "keep.txt").write_text("keep", encoding="utf-8")
    manager = CloneManager(CloneRunner(), git_executable="git")
    assert "already exists" in manager.preflight(CloneRequest(destination))
    assert "safe branch" in manager.preflight(CloneRequest(tmp_path / "new", ref="--upload-pack=bad"))


@pytest.mark.parametrize('url', ['--upload-pack=bad', 'file:///tmp/repo', 'https://[bad', 'https://user:password@github.com/VisusVision/TalkingSlides.git', 'https://github.com/VisusVision/TalkingSlides.git?token=test'])
def test_malformed_and_untrusted_urls_never_start_git(tmp_path, url):
    runner = CloneRunner()
    result = CloneManager(runner, git_executable='git').execute(CloneRequest(tmp_path / 'new', url), confirmed=True)
    assert not result.ok and not runner.specs
    assert url not in result.error


def test_concurrent_destination_is_preserved(tmp_path):
    destination = tmp_path / 'new'

    class RacedRunner(CloneRunner):
        def run(self, spec, cancel_event=None, output_callback=None):
            if 'clone' in spec.argv:
                destination.mkdir()
                (destination / 'keep.txt').write_text('irreplaceable')
            return super().run(spec, cancel_event, output_callback)

    result = CloneManager(RacedRunner(), git_executable='git').execute(CloneRequest(destination), confirmed=True)
    assert not result.ok and 'appeared' in result.error
    assert (destination / 'keep.txt').read_text() == 'irreplaceable'


def test_concurrent_attempts_promote_at_most_one_checkout(tmp_path):
    destination = tmp_path / 'new'
    barrier = Barrier(2)

    class ConcurrentRunner(CloneRunner):
        def run(self, spec, cancel_event=None, output_callback=None):
            if 'clone' in spec.argv:
                barrier.wait(timeout=5)
            return super().run(spec, cancel_event, output_callback)

    def clone(_):
        return CloneManager(ConcurrentRunner(), git_executable='git').execute(CloneRequest(destination), confirmed=True)

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(clone, range(2)))
    assert sum(item.ok for item in results) == 1
    assert len({item.temporary_directory for item in results}) == 2
    assert validate_repository(destination).valid


def test_cancellation_at_verification_preserves_destination_absence(tmp_path):
    destination = tmp_path / 'new'
    cancel = Event()

    def progress(_channel, message):
        if 'Verifying' in message:
            cancel.set()

    result = CloneManager(CloneRunner(), git_executable='git').execute(
        CloneRequest(destination), confirmed=True, cancel_event=cancel, progress=progress,
    )
    assert not result.ok and 'cancelled' in result.error
    assert not destination.exists()


def test_incorrect_origin_is_never_promoted(tmp_path):
    destination = tmp_path / 'new'
    result = CloneManager(CloneRunner('wrong-origin'), git_executable='git').execute(CloneRequest(destination), confirmed=True)
    assert not result.ok and 'origin did not match' in result.error
    assert not destination.exists()


def test_linked_destination_and_parent_are_rejected(tmp_path):
    original = tmp_path / 'owned-by-user'
    original.mkdir()
    (original / 'keep.txt').write_text('irreplaceable')
    link = tmp_path / 'junction'
    if os.name == 'nt':
        created = subprocess.run(['cmd.exe', '/d', '/c', 'mklink', '/J', str(link), str(original)], capture_output=True)
        assert created.returncode == 0
    else:
        link.symlink_to(original, target_is_directory=True)
    runner = CloneRunner()
    for path in (link, link / 'new'):
        result = CloneManager(runner, git_executable='git').execute(CloneRequest(path), confirmed=True)
        assert not result.ok and 'reparse' in result.error
    assert not runner.specs
    assert (original / 'keep.txt').read_text() == 'irreplaceable'


def test_clone_reports_permission_failure_without_touching_destination(monkeypatch, tmp_path):
    def deny(*args, **kwargs):
        raise PermissionError('Access denied')

    monkeypatch.setattr(Path, 'mkdir', deny)
    destination = tmp_path / 'new'
    result = CloneManager(CloneRunner(), git_executable='git').execute(CloneRequest(destination), confirmed=True)
    assert not result.ok and 'Access denied' in result.error
    assert not destination.exists()


def test_post_clone_validation_failure_is_reported_and_retained(tmp_path: Path) -> None:
    destination = tmp_path / "invalid-clone"
    result = CloneManager(CloneRunner("invalid"), git_executable="git").execute(
        CloneRequest(destination),
        confirmed=True,
    )
    assert not result.ok
    assert "validation failed" in result.error
    assert result.temporary_directory.is_dir()
    assert not destination.exists()
