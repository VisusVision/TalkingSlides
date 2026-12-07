"""Bind Compose operations to one checkout and verify container ownership."""
from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

from .repository import plain_path
from .reports.sanitize import is_secret_key
from .runner import CommandResult, CommandRunner, CommandSpec

DOCKER = ("docker", "--context", "default")


@dataclass(frozen=True)
class ComposeProject:
    root: Path

    @property
    def name(self) -> str:
        key = os.path.normcase(os.fspath(self.root))
        return "talkingslides-" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]

    @property
    def directory(self) -> Path:
        return self.root / "infra"

    @property
    def file(self) -> Path:
        return self.directory / "docker-compose.yml"

    @property
    def files(self) -> tuple[Path, ...]:
        override = plain_path(self.directory / "docker-compose.setup-assistant.yml")
        if override.exists():
            if not override.is_file():
                raise ValueError("The Setup Assistant Compose override must be a regular file.")
            return self.file, override
        return (self.file,)

    def _configuration(self) -> dict[str, str]:
        env = plain_path(self.directory / '.env')
        if not env.is_file() or env.stat().st_size > 1024 * 1024:
            raise ValueError('The selected checkout needs a readable infra/.env (up to 1 MiB).')
        try:
            text = env.read_text(encoding='utf-8-sig')
        except (OSError, UnicodeError) as exc:
            raise ValueError('The selected infra/.env could not be read.') from exc
        config = {}
        for key, raw in re.findall(r"(?m)^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=(.*)$", text):
            raw = raw.strip()
            quoted = re.match(r"""(['"])((?:\\.|(?!\1).)*)\1""", raw)
            config[key.upper()] = quoted[2] if quoted else raw.partition(" #")[0].strip()
        return config

    def base(self) -> list[str]:
        env = self.directory / ".env"
        if not plain_path(self.file).is_file() or not plain_path(env).is_file():
            raise ValueError("The selected checkout needs infra/docker-compose.yml and infra/.env.")
        configuration = self._configuration()
        reserved = {"PATH", "SYSTEMROOT", "WINDIR", "HOME", "APPDATA", "LOCALAPPDATA"}
        if configuration.keys() & reserved or any(name.startswith(("COMPOSE_", "DOCKER_")) for name in configuration):
            raise ValueError("Remove host and Compose control variables from infra/.env for isolated service control.")
        argv = [
            *DOCKER, "compose", "--project-name", self.name,
            "--project-directory", str(self.directory), "--env-file", str(env),
        ]
        for file in self.files:
            argv.extend(("-f", str(file)))
        return argv

    def spec(self, argv, *, timeout=30, raw=False) -> CommandSpec:
        # The checkout's configuration wins over ambient values with the same names.
        config = self._configuration()
        secrets = tuple(sorted({value for key, value in config.items() if value and is_secret_key(key)}, key=len, reverse=True))
        return CommandSpec.create(
            argv, cwd=self.directory, timeout_seconds=timeout, sanitize_output=not raw,
            exclude_env_prefixes=("COMPOSE_", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_CERT_PATH"),
            exclude_env_names=frozenset(config), redact_values=secrets,
        )

    def containers(self, runner: CommandRunner, cancel_event=None) -> list[tuple[str, str]]:
        self.base()
        expected_config = os.path.normcase(",".join(map(str, self.files)))
        listed = runner.run(self.spec([
            *DOCKER, "ps", "-a", "--no-trunc", "--filter",
            f"label=com.docker.compose.project={self.name}", "--format", "{{.ID}}",
        ]), cancel_event)
        if not listed.ok:
            raise ValueError(listed.error or listed.stderr.strip() or "Docker container inventory failed.")
        ids = listed.stdout.split()
        if len(ids) > 100 or any(not re.fullmatch(r"[0-9a-f]{64}", item) for item in ids):
            raise ValueError("Unexpected Docker container inventory.")
        if not ids:
            return []
        inspected = runner.run(self.spec([
            *DOCKER, "inspect", "--type", "container", "--format",
            '{{.Id}} {{json .Config.Labels}}', *ids,
        ], raw=True), cancel_event)
        if not inspected.ok:
            raise ValueError("Docker ownership inspection failed. Refresh and retry.")
        owned = []
        try:
            for line in inspected.stdout.splitlines():
                container_id, labels_json = line.split(" ", 1)
                labels = json.loads(labels_json)
                service = labels["com.docker.compose.service"]
                if (
                    labels["com.docker.compose.project"] != self.name
                    or Path(labels["com.docker.compose.project.working_dir"]) != self.directory
                    or os.path.normcase(labels["com.docker.compose.project.config_files"]) != expected_config
                    or labels.get("com.docker.compose.oneoff", "").lower() != "false"
                    or not re.fullmatch(r"[A-Za-z0-9_-]+", service)
                ):
                    raise ValueError
                owned.append((container_id, service))
            if sorted(item[0] for item in owned) != sorted(ids):
                raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ValueError("Project ownership could not be verified. Existing containers were left alone.") from None
        return owned

    def verify_model(self, runner, base, services, cancel_event=None) -> None:
        result = runner.run(self.spec([*base, "config", "--format", "json"], raw=True), cancel_event)
        if not result.ok:
            raise ValueError("Compose configuration failed. Check the selected checkout's infra/.env.")
        try:
            model = json.loads(result.stdout)
            if model["name"] != self.name or not set(services) <= model["services"].keys():
                raise ValueError
            for group in ("volumes", "networks", "configs", "secrets"):
                for key, item in model.get(group, {}).items():
                    if item.get("external") or item.get("driver_opts") or (
                        "name" in item and item["name"] != f"{self.name}_{key}"
                    ):
                        raise ValueError
                    if "file" in item and not plain_path(Path(item["file"])).is_relative_to(self.root):
                        raise ValueError
            for service in model["services"].values():
                if service.get("container_name") or service.get("volumes_from"):
                    raise ValueError
                for key in ("network_mode", "ipc", "pid"):
                    if service.get(key, "").startswith(("container:", "host")):
                        raise ValueError
                for mount in service.get("volumes", []):
                    if mount["type"] == "bind":
                        if not plain_path(Path(mount["source"])).is_relative_to(self.root):
                            raise ValueError
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            raise ValueError("The resolved Compose model has an unsupported service or shared resource.") from None
        self._verify_resources(runner, model, cancel_event)

    def _verify_resources(self, runner, model, cancel_event) -> None:
        for kind in ("volume", "network"):
            expected = {f"{self.name}_{key}": key for key in model.get(f"{kind}s", {})}
            if not expected:
                continue
            listed = runner.run(self.spec([
                *DOCKER, kind, "ls", "--filter", f"name={self.name}_", "--format", "{{.Name}}",
            ]), cancel_event)
            if not listed.ok:
                raise ValueError(f"Could not verify existing Docker {kind} ownership.")
            existing = sorted(set(listed.stdout.splitlines()) & expected.keys())
            if not existing:
                continue
            inspected = runner.run(self.spec([
                *DOCKER, kind, "inspect", "--format", "{{.Name}} {{json .Labels}}", *existing,
            ], raw=True), cancel_event)
            try:
                if not inspected.ok:
                    raise ValueError
                verified = []
                for line in inspected.stdout.splitlines():
                    name, labels_json = line.split(" ", 1)
                    labels = json.loads(labels_json)
                    if labels.get("com.docker.compose.project") != self.name or (
                        labels.get(f"com.docker.compose.{kind}") != expected[name]
                    ):
                        raise ValueError
                    verified.append(name)
                if sorted(verified) != existing:
                    raise ValueError
            except (ValueError, KeyError, AttributeError):
                raise ValueError(f"An existing Docker {kind} could not be attributed to this project.") from None

    def execute(self, runner, base, action, services, cancel_event=None):
        owned = self.containers(runner, cancel_event)
        selected = [container_id for container_id, service in owned if service in services]
        if action == "stop":
            if selected:
                return runner.run(self.spec([*DOCKER, "stop", *selected], timeout=120), cancel_event)
            return CommandResult(("docker", "stop"), str(self.directory), 0, "No selected containers exist.\n", "", 0)
        if action == "start":
            self.verify_model(runner, base, services, cancel_event)
            # Keep existing containers and their data. Compose may start declared dependencies.
            return runner.run(self.spec([
                *base, "up", "-d", "--no-build", "--pull", "never", "--no-recreate", *services,
            ], timeout=120), cancel_event)
        if action in {"status", "health"}:
            return runner.run(self.spec([*base, "ps", "--all", "--no-trunc", "--format", "json", *services]), cancel_event)
        if action == "logs":
            if selected:
                outputs = [
                    runner.run(self.spec([*DOCKER, "logs", "--tail", "200", "--timestamps", item]), cancel_event)
                    for item in selected
                ]
                failure = next((item for item in outputs if not item.ok), None)
                if failure:
                    return failure
                combined = "\n".join(item.stdout + item.stderr for item in outputs)
                if len(combined) > 256 * 1024:
                    combined = "[Output exceeded the safe display limit.]"
                return CommandResult(("docker", "logs"), str(self.directory), 0, combined, "", 0)
            raise ValueError("There is no selected container with logs yet.")
        if action in {"pull", "build"}:
            self.verify_model(runner, base, services, cancel_event)
            return runner.run(self.spec([*base, action, *services], timeout=900), cancel_event)
        raise ValueError("Unsupported Compose action.")
