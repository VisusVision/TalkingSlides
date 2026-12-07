from __future__ import annotations

import locale
import os
import shlex
import shutil
import signal
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from threading import Event, Thread
from typing import Callable, Mapping, Sequence

from .reports.sanitize import sanitize_argv, sanitize_text


def _decode_output(value: bytes | None) -> str:
    if not value:
        return ""
    encodings = ["utf-8-sig"]
    preferred = locale.getpreferredencoding(False)
    if preferred.lower() not in {"utf-8", "utf-8-sig"}:
        encodings.append(preferred)
    if os.name == "nt":
        encodings.extend(["mbcs", "cp850", "cp437"])
    for encoding in encodings:
        try:
            return value.decode(encoding)
        except (UnicodeDecodeError, LookupError):
            continue
    return value.decode("utf-8", errors="replace")


@dataclass(frozen=True)
class CommandSpec:
    argv: tuple[str, ...]
    cwd: Path | None = None
    timeout_seconds: float = 30.0
    env: Mapping[str, str] = field(default_factory=dict)
    sanitize_output: bool = True
    exclude_env_prefixes: tuple[str, ...] = ()
    exclude_env_names: frozenset[str] = frozenset()
    redact_values: tuple[str, ...] = field(default=(), repr=False)

    @classmethod
    def create(
        cls,
        argv: Sequence[str | os.PathLike[str]],
        *,
        cwd: str | os.PathLike[str] | None = None,
        timeout_seconds: float = 30.0,
        env: Mapping[str, str] | None = None,
        sanitize_output: bool = True,
        exclude_env_prefixes: tuple[str, ...] = (),
        exclude_env_names: frozenset[str] = frozenset(),
        redact_values: tuple[str, ...] = (),
    ) -> "CommandSpec":
        return cls(
            tuple(os.fspath(item) for item in argv),
            Path(cwd) if cwd is not None else None,
            timeout_seconds,
            dict(env or {}),
            sanitize_output,
            exclude_env_prefixes,
            exclude_env_names,
            redact_values,
        )


@dataclass
class CommandResult:
    argv: tuple[str, ...]
    cwd: str | None
    exit_code: int | None
    stdout: str
    stderr: str
    duration_ms: int
    timed_out: bool = False
    cancelled: bool = False
    error: str = ""

    @property
    def ok(self) -> bool:
        return self.exit_code == 0 and not self.timed_out and not self.cancelled and not self.error

    @property
    def display_command(self) -> str:
        argv = sanitize_argv(self.argv)
        if os.name == "nt":
            return subprocess.list2cmdline(list(argv))
        return shlex.join(argv)

    def to_dict(self) -> dict[str, object]:
        return {
            "argv": list(sanitize_argv(self.argv)),
            "cwd": self.cwd,
            "exit_code": self.exit_code,
            "stdout": self.stdout,
            "stderr": self.stderr,
            "duration_ms": self.duration_ms,
            "timed_out": self.timed_out,
            "cancelled": self.cancelled,
            "error": self.error,
        }


class CommandRunner:
    """Run argv-only commands without a shell and preserve native process semantics."""

    def run(
        self,
        spec: CommandSpec,
        cancel_event: Event | None = None,
        output_callback: Callable[[str, str], None] | None = None,
    ) -> CommandResult:
        started = time.monotonic()
        cwd = spec.cwd.resolve() if spec.cwd else None
        if cwd is not None and not cwd.is_dir():
            return self._error_result(spec, started, f"Working directory does not exist: {cwd}")
        if not spec.argv:
            return self._error_result(spec, started, "No executable was provided.")

        if cancel_event and cancel_event.is_set():
            return self._error_result(spec, started, "Command cancelled.", cancelled=True)
        process_env = {
            name: value for name, value in os.environ.items()
            if not name.upper().startswith(spec.exclude_env_prefixes)
            and name.upper() not in spec.exclude_env_names
        }
        process_env.update(spec.env)
        process_env.setdefault("PYTHONIOENCODING", "utf-8")
        program = spec.argv[0]
        if os.name == "nt" and not Path(program).suffix:
            program += ".exe"
        search_path = os.pathsep.join(part for part in process_env.get("PATH", os.defpath).split(os.pathsep) if part and Path(part).is_absolute())
        executable = shutil.which(program, path=search_path)
        if not executable or (os.name == "nt" and Path(executable).suffix.lower() != ".exe"):
            return self._error_result(spec, started, f"Native executable unavailable: {spec.argv[0]}")
        job = None
        process = None
        try:
            flags = 0
            if os.name == "nt":
                from .windows_job import WindowsJob

                job = WindowsJob()
                flags = subprocess.CREATE_NO_WINDOW | job.creation_flag
            process = subprocess.Popen(
                [executable, *spec.argv[1:]], cwd=cwd, env=process_env,
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                creationflags=flags, start_new_session=os.name != "nt",
            )
            if job:
                job.start(process)
        except OSError as exc:
            if process is not None:
                process.kill()
                process.wait()
                process.stdout.close()
                process.stderr.close()
            if job:
                job.close()
            return self._error_result(spec, started, f"Could not start {spec.argv[0]}: {exc}")

        buffers = {"stdout": bytearray(), "stderr": bytearray()}
        limit = 256 * 1024
        overflow = set()

        def read(name, stream):
            with stream:
                while chunk := stream.read1(8192):
                    buffer = buffers[name]
                    if len(buffer) + len(chunk) > limit:
                        overflow.add(name)
                        continue
                    buffer.extend(chunk)

        readers = [
            Thread(target=read, args=("stdout", process.stdout), daemon=True),
            Thread(target=read, args=("stderr", process.stderr), daemon=True),
        ]
        for reader in readers:
            reader.start()
        deadline = started + max(spec.timeout_seconds, 0.01)
        timed_out = cancelled = False
        try:
            while process.poll() is None:
                cancelled = bool(cancel_event and cancel_event.is_set())
                timed_out = not cancelled and time.monotonic() >= deadline
                if cancelled or timed_out:
                    break
                time.sleep(0.05)
        finally:
            if job:
                job.close()
            else:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            process.wait(timeout=5)

        for reader in readers:
            reader.join(timeout=1)
        output = {}
        for name, buffer in buffers.items():
            if name in overflow:
                # An arbitrary tail can begin inside a credential or a machine-readable record.
                output[name] = "[Output exceeded the safe display limit.]"
            else:
                value = _decode_output(bytes(buffer))
                if spec.sanitize_output:
                    for secret in spec.redact_values:
                        value = value.replace(secret, '<redacted>')
                    value = sanitize_text(value)
                output[name] = value
            if output_callback and output[name]:
                output_callback(name, output[name])
        error = "Command cancelled." if cancelled else ("Command timed out." if timed_out else "")
        if overflow and not spec.sanitize_output and not error:
            error = "Command output exceeded the inspection limit."
        return CommandResult(
            argv=sanitize_argv(spec.argv),
            cwd=os.fspath(cwd) if cwd else None,
            exit_code=process.returncode,
            stdout=output["stdout"],
            stderr=output["stderr"],
            duration_ms=round((time.monotonic() - started) * 1000),
            timed_out=timed_out,
            cancelled=cancelled,
            error=error,
        )

    @staticmethod
    def _error_result(spec: CommandSpec, started: float, message: str, *, cancelled=False) -> CommandResult:
        return CommandResult(
            argv=spec.argv,
            cwd=os.fspath(spec.cwd) if spec.cwd else None,
            exit_code=None,
            stdout="",
            stderr="",
            duration_ms=round((time.monotonic() - started) * 1000),
            error=sanitize_text(message),
            cancelled=cancelled,
        )
