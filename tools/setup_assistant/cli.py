from __future__ import annotations

import argparse
import os
import sys
import signal
from threading import Event
from pathlib import Path
from typing import Sequence

from .actions import SafeActionExecutor
from .clone import CloneManager, CloneRequest, DEFAULT_REPOSITORY_REF
from .checks import CheckEngine
from .models import APP_NAME, VERSION, CheckStatus, Profile
from .reports import render_json, render_markdown, render_text, write_report
from .repository import discover_repository, validate_repository
from .runtime import RuntimeManager
from .services import ServiceController, ServiceType
from .reports.sanitize import sanitize_text

EXIT_OK = 0
EXIT_CHECK_FAILURE = 1
EXIT_USAGE_OR_SAFETY = 2


def _profile(value: str) -> Profile:
    try:
        return Profile(value.lower())
    except ValueError as exc:
        raise argparse.ArgumentTypeError("profile must be core, tts, or avatar") from exc


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="talkingslides-setup", description=APP_NAME)
    parser.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    subcommands = parser.add_subparsers(dest="command")

    check = subcommands.add_parser("check", help="Run read-only Health Center checks.")
    check.add_argument("--profile", type=_profile, default=Profile.CORE)
    check.add_argument("--full", action="store_true", help="Include ports, Compose validation, health, and profile assets.")
    check.add_argument("--internet", action="store_true", help="Explicitly include an internet connectivity probe.")
    check_scope = check.add_mutually_exclusive_group()
    check_scope.add_argument("--repository", type=Path)
    check_scope.add_argument("--system-only", action="store_true", help="Run host checks without repository discovery.")
    check.add_argument("--json", action="store_true", dest="json_output")

    report = subcommands.add_parser("report", help="Run checks and render a sanitized report.")
    report.add_argument("--profile", type=_profile, default=Profile.CORE)
    report.add_argument("--full", action="store_true")
    report.add_argument("--internet", action="store_true")
    report_scope = report.add_mutually_exclusive_group()
    report_scope.add_argument("--repository", type=Path)
    report_scope.add_argument("--system-only", action="store_true", help="Run host checks without repository discovery.")
    report.add_argument("--format", choices=("json", "markdown", "text"), default="json")
    report.add_argument("--output", type=Path, help="Write to this path; stdout is used when omitted.")

    runtime = subcommands.add_parser("runtime", help="Inspect or manage supported runtime profiles.")
    runtime_subcommands = runtime.add_subparsers(dest="runtime_action", required=True)
    for action in ("status", "health", "start", "stop"):
        action_parser = runtime_subcommands.add_parser(action)
        action_parser.add_argument("--profile", type=_profile, default=Profile.CORE)
        action_parser.add_argument("--repository", type=Path, required=True)
        action_parser.add_argument("--no-frontend", action="store_true")
        if action in {"start", "stop"}:
            action_parser.add_argument("--confirm", action="store_true", help="Execute after showing the exact command.")
        if action == "start":
            action_parser.add_argument("--allow-avatar-queue-risk", action="store_true")

    clone = subcommands.add_parser("clone", help="Clone the public TalkingSlides repository into a new folder.")
    clone.add_argument("destination", type=Path)
    clone.add_argument("--developer-branch", default=DEFAULT_REPOSITORY_REF, help="Advanced: explicitly select a public development branch.")
    clone.add_argument("--confirm", action="store_true")

    service = subcommands.add_parser("service", help="Inspect or control one service in the selected checkout.")
    service.add_argument("service_action", choices=("status", "start", "stop", "logs", "build"))
    service.add_argument("service_id")
    service.add_argument("--repository", type=Path, required=True)
    service.add_argument("--confirm", action="store_true")
    service.add_argument("--allow-avatar-queue-risk", action="store_true")

    gui = subcommands.add_parser("gui", help="Launch the desktop application.")
    gui.add_argument("--repository", type=Path)

    action = subcommands.add_parser("action", help="Preview or execute a narrow local setup action.")
    action.add_argument("action_id", choices=("config.create_env", "config.create_storage"))
    action.add_argument("--repository", type=Path, required=True)
    action.add_argument("--confirm", action="store_true", help="Execute the displayed action.")
    return parser


def _run_checks(args: argparse.Namespace):
    return CheckEngine().run(
        profile=args.profile,
        full=args.full,
        internet=args.internet,
        repository=args.repository,
        system_only=bool(getattr(args, "system_only", False)),
    )


def _exit_for_run(run) -> int:
    return EXIT_CHECK_FAILURE if run.status is CheckStatus.FAILURE else EXIT_OK


def _print_human(run) -> None:
    output = render_text(run)
    stream = sys.stdout
    stream.write(output)


def _runtime(args: argparse.Namespace, cancel_event=None) -> int:
    validation = discover_repository(args.repository)
    if not validation or not validation.valid:
        message = validation.revision_issue if validation else ""
        print(message or "A valid TalkingSlides repository is required.", file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    manager = RuntimeManager(validation.path)
    confirmed = bool(getattr(args, "confirm", False))
    avatar_ack = bool(getattr(args, "allow_avatar_queue_risk", False))
    try:
        preview = manager.preview(args.runtime_action, args.profile, args.no_frontend)
    except (OSError, ValueError) as exc:
        print(sanitize_text(str(exc)), file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    print(f"Command: {preview}")
    result = manager.execute(
        args.runtime_action,
        args.profile,
        no_frontend=args.no_frontend,
        confirmed=confirmed,
        allow_avatar_queue_risk=avatar_ack,
        cancel_event=cancel_event,
    )
    if not result.executed:
        print(result.error, file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    if result.result:
        if result.result.stdout:
            sys.stdout.write(result.result.stdout)
        if result.result.stderr:
            sys.stderr.write(result.result.stderr)
        if not result.result.ok:
            if result.result.error:
                print(result.result.error, file=sys.stderr)
            return _native_exit(result.result)
    return EXIT_OK


def _native_exit(result) -> int:
    if result.cancelled:
        return 130
    if result.timed_out:
        return 124
    return result.exit_code if result.exit_code and 0 < result.exit_code < 256 else EXIT_CHECK_FAILURE


def _service(args, cancel_event) -> int:
    validation = validate_repository(args.repository)
    if not validation.valid:
        print(validation.problem, file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    controller = ServiceController(args.repository)
    try:
        definition = controller.definition(args.service_id)
    except KeyError:
        print("Unknown service. Choose a service declared by this checkout.", file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    if definition.service_type is not ServiceType.COMPOSE or not controller.repository:
        print("Select a compatible checkout and a Compose service.", file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    if args.service_action == "status":
        snapshot = controller.inspect(args.service_id, cancel_event)
        print(f"{snapshot.status.value}: {snapshot.explanation}")
        if snapshot.details:
            print(snapshot.details)
        return EXIT_CHECK_FAILURE if snapshot.status.value in {"failed", "blocked", "unknown"} else EXIT_OK
    if args.service_action == "start" and args.service_id == "worker-avatar" and not args.allow_avatar_queue_risk:
        print("Starting the avatar worker requires --allow-avatar-queue-risk.", file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    result = controller.execute(args.service_id, args.service_action, confirmed=args.confirm, cancel_event=cancel_event)
    if not result.ok:
        print(result.error or result.outcome, file=sys.stderr)
        return _native_exit(result.command_results[-1]) if result.command_results else EXIT_USAGE_OR_SAFETY
    for command in result.command_results:
        if command.stdout:
            sys.stdout.write(command.stdout)
    return EXIT_OK


def _action(args: argparse.Namespace) -> int:
    validation = discover_repository(args.repository)
    if not validation or not validation.valid:
        print("A valid TalkingSlides repository is required.", file=sys.stderr)
        return EXIT_USAGE_OR_SAFETY
    executor = SafeActionExecutor()
    try:
        preview = executor.preview(args.action_id, validation.path)
        print(f"Action: {preview}")
        if not args.confirm:
            print("Preview only. Re-run with --confirm to execute.")
            return EXIT_OK
        result = executor.execute(args.action_id, validation.path, confirmed=True)
        print(result.summary)
        return EXIT_OK
    except (ValueError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return EXIT_CHECK_FAILURE


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command is None:
        try:
            from .gui import launch_gui
        except ImportError as exc:
            parser.print_help(sys.stderr)
            print(f"\nGUI dependency unavailable: {exc}", file=sys.stderr)
            return EXIT_USAGE_OR_SAFETY
        return launch_gui(None)
    if args.command == "gui":
        try:
            from .gui import launch_gui
        except ImportError as exc:
            print(f"GUI dependency unavailable: {exc}", file=sys.stderr)
            return EXIT_USAGE_OR_SAFETY
        return launch_gui(args.repository)
    if args.command == "check":
        run = _run_checks(args)
        if args.json_output:
            sys.stdout.write(render_json(run))
        else:
            _print_human(run)
        return _exit_for_run(run)
    if args.command == "report":
        run = _run_checks(args)
        if args.output:
            target = write_report(run, args.output, args.format)
            print(os.fspath(target))
        else:
            renderer = {"json": render_json, "markdown": render_markdown, "text": render_text}[args.format]
            sys.stdout.write(renderer(run))
        return _exit_for_run(run)
    if args.command in {"runtime", "service", "clone"}:
        cancel = Event()
        previous = signal.signal(signal.SIGINT, lambda *_: cancel.set())
        try:
            if args.command == "runtime":
                code = _runtime(args, cancel)
            elif args.command == "service":
                code = _service(args, cancel)
            else:
                result = CloneManager().execute(
                    CloneRequest(args.destination, ref=args.developer_branch),
                    confirmed=args.confirm, cancel_event=cancel,
                )
                if result.ok:
                    print(f"Checkout verified at {result.validation.path}")
                    code = EXIT_OK
                else:
                    print(result.error, file=sys.stderr)
                    code = _native_exit(result.command_result) if result.command_result else EXIT_USAGE_OR_SAFETY
            return 130 if cancel.is_set() else code
        finally:
            signal.signal(signal.SIGINT, previous)
    if args.command == "action":
        return _action(args)
    parser.error(f"Unsupported command: {args.command}")
    return EXIT_USAGE_OR_SAFETY


if __name__ == "__main__":
    raise SystemExit(main())
