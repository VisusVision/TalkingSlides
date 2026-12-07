from __future__ import annotations

import json
from pathlib import Path

from tools.setup_assistant.compose import ComposeProject
from tools.setup_assistant.runner import CommandResult
from tools.setup_assistant.services import (
    SERVICE_REGISTRY,
    ServiceController,
    ServiceStatus,
    available_service_groups,
    discover_compose_services,
    registry_errors,
)
from tools.setup_assistant.status import STATUS_PRESENTATIONS, status_presentation, status_text


class MappingRunner:
    def __init__(self, stdout: str = "", service="api", *, foreign=False) -> None:
        self.stdout = stdout
        self.service = service
        self.foreign = foreign
        self.specs = []

    def run(self, spec, cancel_event=None, output_callback=None):
        self.specs.append(spec)
        argv = spec.argv
        identifier = "a" * 64
        project = ComposeProject(spec.cwd.parent)
        output = self.stdout
        if "ps" in argv and "compose" not in argv:
            output = identifier + "\n"
        elif "inspect" in argv:
            output = f"{identifier} " + json.dumps({
                "com.docker.compose.project": project.name,
                "com.docker.compose.project.working_dir": str(project.directory if not self.foreign else project.root),
                "com.docker.compose.project.config_files": str(project.file),
                "com.docker.compose.oneoff": "False",
                "com.docker.compose.service": self.service,
            })
        elif "compose" in argv and "ps" in argv:
            output = json.dumps(dict(json.loads(self.stdout), ID=identifier))
        return CommandResult(argv, str(spec.cwd), 0, output, "", 1)


def test_every_service_status_has_accessible_presentation() -> None:
    assert set(STATUS_PRESENTATIONS) == set(ServiceStatus)
    for status in ServiceStatus:
        presentation = status_presentation(status)
        assert presentation.icon
        assert presentation.label
        assert presentation.description
        assert presentation.light_color.startswith("#")
        assert presentation.dark_color.startswith("#")
        assert presentation.label in status_text(status)
        assert presentation.icon in status_text(status)


def test_status_roles_support_light_and_dark_appearance() -> None:
    for status in ServiceStatus:
        light = status_presentation(status, dark=False)
        dark = status_presentation(status, dark=True)
        assert light.light_color
        assert dark.light_color == light.dark_color


def test_declarative_registry_is_valid_and_unique() -> None:
    assert not registry_errors()
    assert len({item.service_id for item in SERVICE_REGISTRY}) == len(SERVICE_REGISTRY)
    assert {item.service_type.value for item in SERVICE_REGISTRY} == {
        "docker_compose",
        "host_application",
        "external_http",
        "configuration_only",
    }


def test_real_compose_services_and_profiles_are_discovered() -> None:
    repository = Path(__file__).resolve().parents[2]
    services = discover_compose_services(repository)
    assert set(services) == {
        "api",
        "tts_service",
        "worker",
        "worker-avatar",
        "redis",
        "postgres",
        "minio",
        "libretranslate",
        "frontend",
    }
    assert services["minio"].profiles == ("s3",)
    assert services["worker-avatar"].profiles == ("avatar",)
    assert services["libretranslate"].profiles == ("translation",)
    assert services["frontend"].ports == (3000,)


def test_only_existing_runtime_groups_are_exposed() -> None:
    repository = Path(__file__).resolve().parents[2]
    groups = available_service_groups(repository)
    assert {item.group_id for item in groups} == {"core", "tts", "translation", "avatar", "full"}


def test_repository_gating_is_explicit() -> None:
    snapshot = ServiceController(None, MappingRunner()).inspect("api")
    assert snapshot.status is ServiceStatus.BLOCKED
    assert snapshot.explanation == "Repository required"


def test_start_stop_restart_commands_are_nondestructive(compose_repo: Path) -> None:
    controller = ServiceController(compose_repo, MappingRunner())
    start = controller.command_specs("api", "start")[0].argv
    assert start[-7:] == ("up", "-d", "--no-build", "--pull", "never", "--no-recreate", "api")
    assert "down" not in start
    assert "-v" not in start
    restart = controller.command_specs("api", "restart")
    assert len(restart) == 2
    assert "stop" in restart[0].argv
    assert "--no-build" in restart[1].argv
    assert controller.command_specs("api", "stop")[0].argv[-2:] == ("stop", "api")


def test_start_never_implicitly_builds_or_pulls(compose_repo: Path) -> None:
    argv = ServiceController(compose_repo, MappingRunner()).command_specs("tts_service", "start")[0].argv
    assert "--no-build" in argv
    assert argv[argv.index("--pull") + 1] == "never"
    assert argv[-1] == "tts_service"
    assert "build" not in argv


def test_operation_conflict_prevention(compose_repo: Path) -> None:
    controller = ServiceController(compose_repo, MappingRunner())
    controller._active.add("api")
    result = controller.execute("api", "start", confirmed=True)
    assert not result.executed
    assert "conflicting" in result.error


def test_compose_health_state_transitions(compose_repo: Path) -> None:
    cases = (
        ('{"State":"running","Health":"healthy"}', ServiceStatus.HEALTHY),
        ('{"State":"running","Health":"starting"}', ServiceStatus.STARTING),
        ('{"State":"running","Health":"unhealthy"}', ServiceStatus.DEGRADED),
        ('{"State":"exited"}', ServiceStatus.STOPPED),
    )
    for output, expected in cases:
        snapshot = ServiceController(compose_repo, MappingRunner(output)).inspect("api")
        assert snapshot.status is expected


def test_bounded_logs_and_secret_redaction(compose_repo: Path) -> None:
    output = "\n".join([f"line-{index}" for index in range(600)] + ["API_TOKEN=do-not-show"])
    result = ServiceController(compose_repo, MappingRunner(output)).logs("api", tail=9999)
    assert result.command_results
    text = result.command_results[0].stdout
    assert len(text.splitlines()) <= 500
    assert "do-not-show" not in text
    spec = ServiceController(compose_repo, MappingRunner()).command_specs("api", "logs", tail=9999)[0]
    assert spec.argv[spec.argv.index("--tail") + 1] == "500"


def test_stop_refuses_foreign_compose_labels(compose_repo):
    runner = MappingRunner(foreign=True)
    result = ServiceController(compose_repo, runner).execute('api', 'stop', confirmed=True)
    assert not result.ok and 'ownership' in result.error.lower()
    assert not any('stop' in spec.argv for spec in runner.specs)


def test_stop_targets_verified_container_id(compose_repo):
    runner = MappingRunner()
    result = ServiceController(compose_repo, runner).execute('api', 'stop', confirmed=True)
    assert result.ok
    assert runner.specs[-1].argv[-2:] == ('stop', 'a' * 64)
    assert 'compose' not in runner.specs[-1].argv


def test_selected_configuration_supplies_scope_and_secret_redaction(compose_repo):
    path = compose_repo / 'infra' / '.env'
    path.write_text('API_SECRET="quoted value # kept"\nAPP_MODE=local\n', encoding='utf-8')
    project = ComposeProject(compose_repo)
    spec = project.spec([*project.base(), 'config', '--quiet'])
    assert spec.exclude_env_names == {'API_SECRET', 'APP_MODE'}
    assert spec.redact_values == ('quoted value # kept',)
    assert 'quoted value' not in repr(spec)


def test_group_commands_bind_explicit_project(compose_repo: Path) -> None:
    spec = ServiceController(compose_repo, MappingRunner()).group_specs("core", "start")[0]
    assert spec.argv[spec.argv.index("--project-name") + 1] == ComposeProject(compose_repo).name
    assert spec.argv[-4:] == ("postgres", "redis", "api", "frontend")


def test_override_is_pinned_to_the_selected_checkout(compose_repo):
    project = ComposeProject(compose_repo)
    override = project.directory / "docker-compose.setup-assistant.yml"
    override.write_text("services: {}\n", encoding="utf-8")
    assert project.base()[-4:] == ["-f", str(project.file), "-f", str(override)]
    result = ServiceController(compose_repo, MappingRunner()).execute("api", "stop", confirmed=True)
    assert not result.ok and "ownership" in result.error.lower()


def test_open_studio_targets_the_studio_route_on_the_owned_port(compose_repo, monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import Mock

    record = {
        "State": "running",
        "Publishers": [{"TargetPort": 3000, "PublishedPort": 13300, "Protocol": "tcp", "URL": "127.0.0.1"}],
    }
    controller = ServiceController(compose_repo, MappingRunner(json.dumps(record), service="frontend"))
    connection = Mock()
    connection.return_value.getresponse.return_value.status = 200
    monkeypatch.setattr("tools.setup_assistant.services.http.client.HTTPConnection", connection)
    api_snapshot = SimpleNamespace(open_ready=True)
    monkeypatch.setattr(controller, "inspect", lambda service, cancel=None: api_snapshot)

    frontend = ServiceController.inspect(controller, "frontend")
    connection.assert_called_once_with("127.0.0.1", 13300, timeout=2)
    connection.return_value.request.assert_called_once_with("GET", "/studio")
    assert frontend.open_ready and frontend.open_url == "http://localhost:13300/studio"

    api_snapshot.open_ready = False
    frontend = ServiceController.inspect(controller, "frontend")
    assert not frontend.open_ready and not frontend.open_url


def test_readiness_probes_only_the_published_container_target(monkeypatch):
    from unittest.mock import Mock

    http = Mock()
    http.return_value.getresponse.return_value.status = 200
    monkeypatch.setattr("tools.setup_assistant.services.http.client.HTTPConnection", http)
    web = {"TargetPort": 3000, "PublishedPort": 13300, "Protocol": "tcp", "URL": "127.0.0.1"}
    unrelated = dict(web, TargetPort=8080, PublishedPort=3000)
    record = {"Publishers": [web, unrelated]}
    assert ServiceController._ready_url(record, 3000, "/") == "http://localhost:13300"
    http.assert_called_once_with("127.0.0.1", 13300, timeout=2)
    assert ServiceController._ready_url({"Publishers": [unrelated]}, 3000, "/") == ""
    assert ServiceController._ready_url({"Publishers": [web, dict(web, PublishedPort=13301)]}, 3000, "/") == ""
    http.return_value.getresponse.return_value.status = 503
    assert ServiceController._ready_url(record, 3000, "/") == ""
