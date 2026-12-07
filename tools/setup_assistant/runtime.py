from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from .compose import ComposeProject
from .services import discover_compose_services
from .models import Profile
from .runner import CommandResult, CommandRunner

PROFILE_SERVICES = {
    Profile.CORE: ("postgres", "redis", "api", "frontend"),
    Profile.TTS: ("postgres", "redis", "api", "tts_service", "worker", "frontend"),
    Profile.AVATAR: ("postgres", "redis", "api", "tts_service", "worker", "worker-avatar", "frontend"),
}


@dataclass
class RuntimeActionResult:
    action: str
    profile: Profile
    executed: bool
    preview: str
    result: CommandResult | None = None
    error: str = ""

    @property
    def ok(self) -> bool:
        return self.executed and self.result is not None and self.result.ok and not self.error


class RuntimeManager:
    def __init__(self, repository: Path, runner: CommandRunner | None = None) -> None:
        self.repository = repository.resolve()
        self.runner = runner or CommandRunner()

    def _command(self, action: str, profile: Profile, no_frontend: bool) -> tuple[str, ...]:
        argv, services = self._selection(profile, no_frontend)
        if action == "start":
            argv.extend(("up", "-d", "--no-build", "--pull", "never", "--no-recreate", *services))
        elif action == "stop":
            argv.extend(("stop", *services))
        elif action == "status":
            argv.extend(("ps", "--all", "--no-trunc", "--format", "json", *services))
        elif action == "health":
            argv.extend(("ps", "--all", "--no-trunc", "--format", "json", *services))
        else:
            raise ValueError(f"Unsupported runtime action: {action}")
        return tuple(argv)

    def _selection(self, profile: Profile, no_frontend: bool):
        base = ComposeProject(self.repository).base()
        if profile is Profile.AVATAR:
            base.extend(("--profile", "avatar"))
        services = tuple(service for service in PROFILE_SERVICES[profile] if not (no_frontend and service == "frontend"))
        if not set(services) <= discover_compose_services(self.repository).keys():
            raise ValueError("The selected checkout does not support this service profile.")
        return base, services

    def preview(self, action: str, profile: Profile, no_frontend: bool = False) -> str:
        result = CommandResult(self._command(action, profile, no_frontend), os.fspath(self.repository), None, "", "", 0)
        warning = ""
        if action == "start" and profile is Profile.AVATAR:
            warning = " Avatar start can consume queued avatar work."
        return f"{result.display_command}{warning}"

    def execute(
        self,
        action: str,
        profile: Profile,
        *,
        no_frontend: bool = False,
        confirmed: bool = False,
        allow_avatar_queue_risk: bool = False,
        cancel_event=None,
    ) -> RuntimeActionResult:
        try:
            preview = self.preview(action, profile, no_frontend)
        except (OSError, ValueError) as exc:
            return RuntimeActionResult(action, profile, False, "", error=str(exc))
        mutating = action in {"start", "stop"}
        if mutating and not confirmed:
            return RuntimeActionResult(action, profile, False, preview, error="Explicit confirmation is required.")
        if action == "start" and profile is Profile.AVATAR and not allow_avatar_queue_risk:
            return RuntimeActionResult(
                action,
                profile,
                False,
                preview,
                error="Avatar start requires explicit acknowledgement that queued avatar work may be consumed.",
            )
        try:
            base, services = self._selection(profile, no_frontend)
            result = ComposeProject(self.repository).execute(self.runner, base, action, services, cancel_event)
        except (OSError, ValueError) as exc:
            return RuntimeActionResult(action, profile, False, preview, error=str(exc))
        return RuntimeActionResult(action, profile, True, preview, result=result)
