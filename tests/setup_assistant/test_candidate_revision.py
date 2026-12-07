from __future__ import annotations

import shutil
import subprocess

import pytest

from tools.setup_assistant.clone import CloneManager, CloneRequest
from tools.setup_assistant.repository import CANDIDATE_REVISION_ENV, validate_repository


def test_candidate_only_uses_its_exact_local_runtime(talking_slides_repo, monkeypatch):
    git = shutil.which("git")
    if not git:
        pytest.skip("Git is required for a pinned checkout.")

    def run_git(*args):
        return subprocess.check_output([git, *args], cwd=talking_slides_repo, text=True).strip()

    run_git("init")
    run_git("add", ".")
    run_git("-c", "user.name=Setup Test", "-c", "user.email=test@example.invalid", "commit", "-m", "Fixture")
    head = run_git("rev-parse", "HEAD")
    monkeypatch.setenv(CANDIDATE_REVISION_ENV, head)
    assert validate_repository(talking_slides_repo).valid

    result = CloneManager().execute(CloneRequest(talking_slides_repo / "clone"), confirmed=True)
    assert not result.executed
    assert "exact revision" in result.error

    monkeypatch.setenv(CANDIDATE_REVISION_ENV, "0" * 40)
    assert "candidate revision" in validate_repository(talking_slides_repo).revision_issue
    monkeypatch.setenv(CANDIDATE_REVISION_ENV, head)

    new_file = talking_slides_repo / "services" / "frontend" / "runtime.js"
    new_file.write_text("// local change\n", encoding="utf-8")
    assert "local runtime source changes" in validate_repository(talking_slides_repo).revision_issue
    monkeypatch.delenv(CANDIDATE_REVISION_ENV)
    assert validate_repository(talking_slides_repo).valid
