from __future__ import annotations

import os
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
import sys
import threading
from pathlib import Path

import pytest

from tools.setup_assistant.runner import CommandResult, CommandRunner, CommandSpec


def python_command(source: str) -> tuple[str, ...]:
    return (sys.executable, "-c", source)


def test_stderr_progress_with_exit_zero_is_success() -> None:
    result = CommandRunner().run(
        CommandSpec.create(python_command("import sys; sys.stderr.write('Docker progress\\n')"))
    )
    assert result.ok
    assert result.exit_code == 0
    assert result.stdout == ""
    assert "Docker progress" in result.stderr


def test_stderr_with_nonzero_exit_is_failure() -> None:
    result = CommandRunner().run(
        CommandSpec.create(python_command("import sys; sys.stderr.write('failed\\n'); raise SystemExit(7)"))
    )
    assert not result.ok
    assert result.exit_code == 7
    assert "failed" in result.stderr


def test_timeout_terminates_process() -> None:
    result = CommandRunner().run(
        CommandSpec.create(python_command("import time; time.sleep(10)"), timeout_seconds=0.1)
    )
    assert result.timed_out
    assert not result.ok


def test_missing_executable_is_structured_error() -> None:
    result = CommandRunner().run(CommandSpec.create(("definitely-not-a-real-command-setup-assistant",)))
    assert result.exit_code is None
    assert "Native executable unavailable" in result.error


def test_working_directory_with_spaces(tmp_path: Path) -> None:
    cwd = tmp_path / "path with spaces"
    cwd.mkdir()
    result = CommandRunner().run(
        CommandSpec.create(python_command("import os; print(os.getcwd())"), cwd=cwd)
    )
    assert result.ok
    assert "path with spaces" in result.stdout


def test_unicode_working_directory(tmp_path: Path) -> None:
    cwd = tmp_path / "Türkçe-路径"
    cwd.mkdir()
    result = CommandRunner().run(
        CommandSpec.create(python_command("import os; print(os.getcwd())"), cwd=cwd)
    )
    assert result.ok
    assert "Türkçe" in result.stdout


def test_missing_working_directory_is_structured_error(tmp_path: Path) -> None:
    result = CommandRunner().run(
        CommandSpec.create(python_command("print('never')"), cwd=tmp_path / "missing")
    )
    assert result.exit_code is None
    assert "Working directory does not exist" in result.error


def test_process_cancellation() -> None:
    event = threading.Event()
    timer = threading.Timer(0.1, event.set)
    timer.start()
    try:
        result = CommandRunner().run(
            CommandSpec.create(python_command("import time; time.sleep(10)"), timeout_seconds=20),
            event,
        )
    finally:
        timer.cancel()
    assert result.cancelled
    assert not result.ok


@pytest.mark.skipif(os.name != "nt", reason="Windows Job Object regression")
def test_windows_cancels_child_tree_without_killing_other_process(tmp_path):
    import ctypes
    from ctypes import wintypes

    marker = tmp_path / "spawned"
    heartbeat = tmp_path / "heartbeat"
    child = "import os,pathlib,sys,time; pathlib.Path(sys.argv[1]).write_text(str(os.getpid())); time.sleep(60)"
    parent = (
        "import subprocess,sys,time; "
        f"subprocess.Popen([sys.executable, '-c', {child!r}, {str(marker)!r}]); "
        "time.sleep(60)"
    )
    unrelated = subprocess.Popen([sys.executable, "-c", f"import pathlib,time; pathlib.Path({str(heartbeat)!r}).touch(); time.sleep(60)"])
    cancel = threading.Event()
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = None
    try:
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(CommandRunner().run, CommandSpec.create(python_command(parent), timeout_seconds=15), cancel)
            deadline = time.monotonic() + 10
            try:
                while not (marker.exists() and heartbeat.exists()) and time.monotonic() < deadline:
                    time.sleep(0.02)
                assert marker.is_file() and heartbeat.is_file()
                handle = kernel.OpenProcess(0x00100000, False, int(marker.read_text()))
                assert handle
            finally:
                cancel.set()
            result = future.result(timeout=5)
            assert result.cancelled
            assert kernel.WaitForSingleObject(handle, 3000) == 0
            assert unrelated.poll() is None
    finally:
        if handle:
            kernel.CloseHandle(handle)
        unrelated.terminate()
        unrelated.wait(timeout=5)


def test_output_is_bounded_and_quoted_secrets_are_sanitized():
    sample = 'plain=ok API_TOKEN="several words"\\n{"private-key": "hidden value"}\\nAuthorization: Bearer abc.def'
    result = CommandRunner().run(CommandSpec.create(python_command(f"print({sample!r})")))
    assert result.ok
    assert all(secret not in result.stdout for secret in ('several words', 'hidden value', 'abc.def'))
    flood = CommandRunner().run(CommandSpec.create(python_command("print('a' * 300000)")))
    assert flood.ok and "safe display limit" in flood.stdout
    assert len(flood.stdout) < 1024


def test_secret_output_is_sanitized() -> None:
    result = CommandRunner().run(
        CommandSpec.create(python_command("print('API_TOKEN=super-secret')"))
    )
    assert "super-secret" not in result.stdout


def test_sensitive_command_arguments_are_sanitized_in_display_and_data() -> None:
    result = CommandResult(
        ("example", "--api-token", "super-secret", "--password=hunter2", "--safe", "visible"),
        None,
        0,
        "",
        "",
        1,
    )
    assert "super-secret" not in result.display_command
    assert "hunter2" not in result.display_command
    assert result.to_dict()["argv"] == [
        "example",
        "--api-token",
        "<redacted>",
        "--password=<redacted>",
        "--safe",
        "visible",
    ]


@pytest.mark.skipif(os.name != "nt" or not shutil.which("powershell.exe"), reason="PowerShell 5.1 regression")
def test_powershell_51_native_stderr_with_exit_zero_uses_native_exit_code() -> None:
    command = (
        f"& '{sys.executable}' -c \"import sys; sys.stderr.write('docker progress')\"; "
        "exit $LASTEXITCODE"
    )
    result = CommandRunner().run(
        CommandSpec.create(("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command))
    )
    assert result.exit_code == 0
    assert result.ok


@pytest.mark.skipif(os.name != "nt" or not shutil.which("powershell.exe"), reason="PowerShell 5.1 regression")
def test_powershell_51_native_nonzero_exit_is_failure() -> None:
    command = f"& '{sys.executable}' -c \"raise SystemExit(9)\"; exit $LASTEXITCODE"
    result = CommandRunner().run(
        CommandSpec.create(("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command))
    )
    assert result.exit_code == 9
    assert not result.ok
