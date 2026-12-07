from __future__ import annotations

import html
import os
import platform
from pathlib import Path
from threading import Event
from typing import Callable

from PySide6 import QtCore, QtGui, QtWidgets

from .actions import SafeActionExecutor
from .checks import CheckEngine
from .clone import (
    DEFAULT_REPOSITORY_REF,
    DEFAULT_REPOSITORY_URL,
    CloneManager,
    CloneRequest,
    sanitized_repository_url,
)
from .configuration import AttentionLevel, action_required_items, inspect_configuration
from .models import APP_NAME, VERSION, CheckResult, CheckRun, CheckStatus, Profile
from .reports import render_text, sanitize_text, write_report
from .repository import (
    CANDIDATE_LOCAL_ONLY,
    RepositoryContext,
    RepositoryState,
    candidate_revision,
    forget_repository,
    initial_repository_context,
    has_public_origin,
    load_repository_settings,
    preference_path,
    save_repository_preference,
    select_system_only,
    validate_repository,
)
from .resources import asset_path
from .runner import CommandResult
from .services import (
    SERVICE_REGISTRY,
    ServiceController,
    ServiceDefinition,
    ServiceOperationResult,
    ServiceSnapshot,
    ServiceType,
    available_service_groups,
)
from .status import ServiceStatus, status_presentation, status_text

CHECK_STATUS_MAP = {
    CheckStatus.PASS: ServiceStatus.HEALTHY,
    CheckStatus.WARNING: ServiceStatus.DEGRADED,
    CheckStatus.FAILURE: ServiceStatus.FAILED,
    CheckStatus.SKIPPED: ServiceStatus.UNKNOWN,
    CheckStatus.RUNNING: ServiceStatus.CHECKING,
}


class CheckWorker(QtCore.QObject):
    progress = QtCore.Signal(str, int, int)
    completed = QtCore.Signal(object)
    failed = QtCore.Signal(str)

    def __init__(self, repository: str, profile: Profile, full: bool, system_only: bool = False) -> None:
        super().__init__()
        self.repository = repository
        self.profile = profile
        self.full = full
        self.system_only = system_only
        self.cancel_event = Event()

    @QtCore.Slot()
    def run(self) -> None:
        try:
            result = CheckEngine().run(
                repository=self.repository or None,
                profile=self.profile,
                full=self.full,
                system_only=self.system_only,
                progress=self.progress.emit,
                cancel_event=self.cancel_event,
            )
            if self.cancel_event.is_set():
                self.failed.emit("Diagnostics cancelled.")
            else:
                self.completed.emit(result)
        except Exception as exc:  # GUI boundary
            self.failed.emit(sanitize_text(str(exc)))


class TaskWorker(QtCore.QObject):
    completed = QtCore.Signal(object)
    failed = QtCore.Signal(str)

    def __init__(self, function: Callable[[Event], object]) -> None:
        super().__init__()
        self.function = function
        self.cancel_event = Event()

    @QtCore.Slot()
    def run(self) -> None:
        try:
            self.completed.emit(self.function(self.cancel_event))
        except Exception as exc:  # GUI boundary
            self.failed.emit(sanitize_text(str(exc)))


class CloneWorker(QtCore.QObject):
    progress = QtCore.Signal(str)
    completed = QtCore.Signal(object)

    def __init__(self, request: CloneRequest) -> None:
        super().__init__()
        self.request = request
        self.cancel_event = Event()

    @QtCore.Slot()
    def run(self) -> None:
        manager = CloneManager()
        result = manager.execute(
            self.request,
            confirmed=True,
            cancel_event=self.cancel_event,
            progress=lambda channel, text: self.progress.emit(f"[{channel}] {text}"),
        )
        self.completed.emit(result)

    def cancel(self) -> None:
        self.cancel_event.set()


class ServiceLogDialog(QtWidgets.QDialog):
    def __init__(
        self,
        service_name: str,
        initial_text: str,
        parent: QtWidgets.QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setWindowTitle(f"{service_name} — sanitized logs")
        self.resize(850, 560)
        layout = QtWidgets.QVBoxLayout(self)
        self.output = QtWidgets.QPlainTextEdit()
        self.output.setReadOnly(True)
        self.output.setMaximumBlockCount(500)
        self.output.setPlainText(sanitize_text(initial_text))
        layout.addWidget(self.output, 1)
        controls = QtWidgets.QHBoxLayout()
        copy_button = QtWidgets.QPushButton("Copy")
        copy_button.clicked.connect(lambda: QtWidgets.QApplication.clipboard().setText(self.output.toPlainText()))
        save_button = QtWidgets.QPushButton("Save sanitized logs")
        save_button.clicked.connect(self._save)
        clear_button = QtWidgets.QPushButton("Clear display")
        clear_button.setToolTip("Clears only this display. Docker logs are not deleted.")
        clear_button.clicked.connect(self.output.clear)
        controls.addWidget(copy_button)
        controls.addWidget(save_button)
        controls.addWidget(clear_button)
        controls.addStretch()
        layout.addLayout(controls)

    def _save(self) -> None:
        target, _ = QtWidgets.QFileDialog.getSaveFileName(self, "Save sanitized logs", "", "Text (*.txt)")
        if not target:
            return
        try:
            Path(target).write_text(sanitize_text(self.output.toPlainText()), encoding="utf-8")
        except OSError as exc:
            QtWidgets.QMessageBox.critical(self, "Save failed", sanitize_text(str(exc)))


class SetupAssistantWindow(QtWidgets.QMainWindow):
    def __init__(self, repository: Path | None = None) -> None:
        super().__init__()
        self.setWindowTitle(APP_NAME)
        icon = asset_path("talkingslides-setup.svg")
        if icon.exists():
            self.setWindowIcon(QtGui.QIcon(os.fspath(icon)))
        self.resize(1180, 780)
        self.setMinimumSize(900, 620)
        self._closing = False
        self._settings = QtCore.QSettings(str(preference_path().with_name("setup-appearance.ini")), QtCore.QSettings.Format.IniFormat)
        self._dark = self._settings.value("appearance", "light") == "dark" or (
            self._settings.value("appearance", "light") == "system"
            and self.palette().color(QtGui.QPalette.ColorRole.Window).lightness() < 128
        )
        self._last_run: CheckRun | None = None
        self._last_service_snapshots: tuple[ServiceSnapshot, ...] = ()
        self._thread: QtCore.QThread | None = None
        self._worker: CheckWorker | None = None
        self._task_thread: QtCore.QThread | None = None
        self._task_worker: TaskWorker | None = None
        self._task_callback: Callable[[object], None] | None = None
        self._clone_thread: QtCore.QThread | None = None
        self._clone_worker: CloneWorker | None = None
        self._action_executor = SafeActionExecutor()
        self._context = initial_repository_context(repository)
        self._active_repository = self._context.repository if self._context.state is RepositoryState.VALID_SELECTED else None
        self._system_only = self._context.state is RepositoryState.SYSTEM_ONLY
        self.service_cards: dict[str, dict[str, object]] = {}
        self._operation_buttons: list[QtWidgets.QPushButton] = []

        initial_path = self._context.validation.path if self._context.validation else None
        self.repository_edit = QtWidgets.QLineEdit(os.fspath(initial_path) if initial_path is not None else "")
        self.profile_combo = QtWidgets.QComboBox()
        self.profile_combo.addItems([profile.value for profile in Profile])
        self.no_frontend = QtWidgets.QCheckBox("Run without frontend")

        root = QtWidgets.QWidget()
        self.setCentralWidget(root)
        outer = QtWidgets.QVBoxLayout(root)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)
        outer.addWidget(self._header())
        body = QtWidgets.QHBoxLayout()
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(0)
        outer.addLayout(body, 1)

        self.navigation = QtWidgets.QListWidget()
        self.navigation.setObjectName("navigation")
        self.navigation.setFixedWidth(195)
        self.navigation.addItems(
            [
                "Overview",
                "Repository",
                "Prerequisites",
                "Health Center",
                "Service Control",
                "Configuration",
                "Report",
            ]
        )
        self.pages = QtWidgets.QStackedWidget()
        body.addWidget(self.navigation)
        body.addWidget(self.pages, 1)
        self.navigation.currentRowChanged.connect(self.pages.setCurrentIndex)

        self.pages.addWidget(self._welcome_page())
        self.pages.addWidget(self._repository_page())
        self.pages.addWidget(self._requirements_page())
        self.pages.addWidget(self._diagnostics_page())
        self.pages.addWidget(self._services_page())
        self.pages.addWidget(self._configuration_page())
        self.pages.addWidget(self._report_page())
        self._set_styles()
        self._refresh_repository_header()
        self._validate_repository()
        self._refresh_configuration()
        self._initialize_service_cards()
        self._update_action_required()
        self.navigation.setCurrentRow(0)
        self.cancel_operation = QtWidgets.QPushButton("Cancel operation")
        self.cancel_operation.clicked.connect(self._cancel_operation)
        self.cancel_operation.hide()
        self.statusBar().addPermanentWidget(self.cancel_operation)

    def _header(self) -> QtWidgets.QWidget:
        header = QtWidgets.QFrame()
        header.setObjectName("appHeader")
        layout = QtWidgets.QHBoxLayout(header)
        layout.setContentsMargins(18, 10, 18, 10)
        title = QtWidgets.QLabel(APP_NAME)
        title.setObjectName("headerTitle")
        layout.addWidget(title)
        layout.addStretch()
        self.header_mode = QtWidgets.QLabel()
        self.header_mode.setAccessibleName("Operating mode")
        layout.addWidget(self.header_mode)
        self.repository_selector = QtWidgets.QComboBox()
        self.repository_selector.setMinimumWidth(185)
        self.repository_selector.setSizeAdjustPolicy(QtWidgets.QComboBox.SizeAdjustPolicy.AdjustToMinimumContentsLengthWithIcon)
        self.repository_selector.setAccessibleName("Active repository selector")
        self.repository_selector.activated.connect(self._select_recent_repository)
        layout.addWidget(self.repository_selector)
        change = QtWidgets.QPushButton("Change")
        change.clicked.connect(lambda: self.navigation.setCurrentRow(1))
        layout.addWidget(change)
        theme = QtWidgets.QComboBox()
        theme.setAccessibleName("Appearance theme")
        theme.addItems(["System", "Light", "Dark"])
        theme.setCurrentText(str(self._settings.value("appearance", "light")).title())
        theme.currentTextChanged.connect(self._change_theme)
        layout.addWidget(theme)
        return header

    @staticmethod
    def _page(title: str, subtitle: str) -> tuple[QtWidgets.QWidget, QtWidgets.QVBoxLayout]:
        page = QtWidgets.QWidget()
        layout = QtWidgets.QVBoxLayout(page)
        layout.setContentsMargins(28, 24, 28, 24)
        heading = QtWidgets.QLabel(title)
        heading.setObjectName("pageTitle")
        layout.addWidget(heading)
        description = QtWidgets.QLabel(subtitle)
        description.setWordWrap(True)
        description.setObjectName("pageSubtitle")
        layout.addWidget(description)
        layout.addSpacing(12)
        return page, layout

    def _welcome_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Set up your local workspace",
            "Check this PC, connect a TalkingSlides checkout, and manage its local services.",
        )
        product = QtWidgets.QLabel("TalkingSlides  /  Windows setup" if platform.system() == "Windows" else "TalkingSlides  /  Local setup")
        product.setObjectName("hero")
        layout.addWidget(product)
        self.overview_mode = QtWidgets.QLabel()
        self.overview_mode.setObjectName("infoCard")
        self.overview_mode.setWordWrap(True)
        layout.addWidget(self.overview_mode)
        layout.addWidget(QtWidgets.QLabel(f"Detected host: {platform.system()} {platform.release()}"))
        layout.addWidget(QtWidgets.QLabel(f"Setup Assistant version: {VERSION}"))
        if revision := candidate_revision():
            candidate = QtWidgets.QLabel(f"Release candidate · revision {revision[:12]}")
            candidate.setToolTip(revision)
            layout.addWidget(candidate)
        buttons = QtWidgets.QHBoxLayout()
        quick = QtWidgets.QPushButton("1. Check prerequisites")
        quick.setObjectName("primaryButton")
        quick.clicked.connect(lambda: self._start_check(False))
        full = QtWidgets.QPushButton("Open Health Center")
        choose = QtWidgets.QPushButton("2. Connect a checkout")
        choose.clicked.connect(lambda: self.navigation.setCurrentRow(1))
        config = QtWidgets.QPushButton("3. Review configuration")
        config.clicked.connect(lambda: self.navigation.setCurrentRow(5))
        full.clicked.connect(lambda: self.navigation.setCurrentRow(3))
        services = QtWidgets.QPushButton("4. Open service controls")
        services.clicked.connect(lambda: self.navigation.setCurrentRow(4))
        buttons.addWidget(quick)
        buttons.addWidget(choose)
        buttons.addWidget(config)
        buttons.addWidget(services)
        layout.addWidget(full, alignment=QtCore.Qt.AlignmentFlag.AlignLeft)
        buttons.addStretch()
        layout.addLayout(buttons)
        action_group = QtWidgets.QGroupBox("Action Required")
        action_layout = QtWidgets.QVBoxLayout(action_group)
        self.action_required_list = QtWidgets.QTreeWidget()
        self.action_required_list.setHeaderLabels(["Priority", "Item", "Affected feature"])
        self.action_required_list.setRootIsDecorated(False)
        self.action_required_list.setColumnWidth(0, 115)
        self.action_required_list.setColumnWidth(1, 245)
        action_layout.addWidget(self.action_required_list)
        self.action_required_detail = QtWidgets.QLabel()
        self.action_required_detail.setTextFormat(QtCore.Qt.TextFormat.PlainText)
        self.action_required_detail.setWordWrap(True)
        self.action_required_list.currentItemChanged.connect(self._show_action_required_detail)
        action_layout.addWidget(self.action_required_detail)
        layout.addWidget(action_group, 1)
        safety = QtWidgets.QLabel(
            "Review prerequisites in Health Center. Follow the provider’s installation and terms prompts for any missing software."
        )
        safety.setObjectName("infoCard")
        safety.setWordWrap(True)
        layout.addWidget(safety)
        return page

    def _repository_page(self) -> QtWidgets.QWidget:
        revision = candidate_revision()
        page, layout = self._page(
            "Repository onboarding",
            CANDIDATE_LOCAL_ONLY if revision else
            "Use a detected checkout, choose an existing folder, clone the public repository, or continue with system checks only.",
        )
        self.detected_button = QtWidgets.QPushButton("Use detected repository")
        self.detected_button.clicked.connect(self._use_detected_repository)
        layout.addWidget(self.detected_button, alignment=QtCore.Qt.AlignmentFlag.AlignLeft)
        layout.addWidget(QtWidgets.QLabel("Selected or detected path"))
        row = QtWidgets.QHBoxLayout()
        self.repository_edit.setPlaceholderText("Choose the TalkingSlides repository root")
        self.repository_edit.setAccessibleName("TalkingSlides repository path")
        self.repository_edit.textChanged.connect(self._validate_repository)
        browse = QtWidgets.QPushButton("Browse…")
        browse.clicked.connect(self._browse_repository)
        use_selected = QtWidgets.QPushButton("Use selected folder")
        use_selected.clicked.connect(self._activate_selected_repository)
        forget_selected = QtWidgets.QPushButton("Forget entry")
        forget_selected.setToolTip("Remove this path from recent repositories. Repository files are not changed.")
        forget_selected.clicked.connect(self._forget_selected_repository)
        row.addWidget(self.repository_edit, 1)
        row.addWidget(browse)
        row.addWidget(use_selected)
        row.addWidget(forget_selected)
        layout.addLayout(row)
        self.repository_state = QtWidgets.QLabel()
        self.repository_state.setWordWrap(True)
        self.repository_state.setAccessibleName("Repository validation status")
        layout.addWidget(self.repository_state)

        clone_group = QtWidgets.QGroupBox("Clone TalkingSlides")
        clone_form = QtWidgets.QFormLayout(clone_group)
        self.clone_url = QtWidgets.QLineEdit(DEFAULT_REPOSITORY_URL)
        self.clone_url.setReadOnly(True)
        self.clone_url.setAccessibleName("Clone repository URL")
        self.clone_ref = QtWidgets.QLineEdit(DEFAULT_REPOSITORY_REF)
        self.clone_ref.setAccessibleName("Clone branch or ref")
        self.clone_ref.setPlaceholderText("Repository default branch")
        destination_row = QtWidgets.QHBoxLayout()
        self.clone_destination = QtWidgets.QLineEdit(
            os.fspath(Path.home() / "TalkingSlides")
        )
        self.clone_destination.setAccessibleName("Clone destination")
        destination_browse = QtWidgets.QPushButton("Browse…")
        destination_browse.clicked.connect(self._browse_clone_destination)
        destination_row.addWidget(self.clone_destination, 1)
        destination_row.addWidget(destination_browse)
        clone_form.addRow("Repository URL", self.clone_url)
        clone_form.addRow("Public branch (advanced)", self.clone_ref)
        clone_form.addRow("Destination", destination_row)
        clone_actions = QtWidgets.QHBoxLayout()
        self.clone_button = QtWidgets.QPushButton("Clone")
        self.clone_button.clicked.connect(self._start_clone)
        self.clone_cancel = QtWidgets.QPushButton("Cancel clone")
        self.clone_cancel.setEnabled(False)
        self.clone_cancel.clicked.connect(self._cancel_clone)
        clone_actions.addWidget(self.clone_button)
        clone_actions.addWidget(self.clone_cancel)
        clone_actions.addStretch()
        clone_form.addRow("", clone_actions)
        self.clone_progress = QtWidgets.QProgressBar()
        self.clone_progress.setRange(0, 0)
        self.clone_progress.setVisible(False)
        clone_form.addRow(self.clone_progress)
        self.clone_output = QtWidgets.QPlainTextEdit()
        self.clone_output.setReadOnly(True)
        self.clone_output.setMaximumBlockCount(500)
        self.clone_output.setMaximumHeight(120)
        self.clone_output.setPlaceholderText("Sanitized Git progress appears here.")
        clone_form.addRow(self.clone_output)
        layout.addWidget(clone_group)
        clone_group.setHidden(bool(revision))
        system_only = QtWidgets.QPushButton("Continue with system checks only")
        system_only.clicked.connect(self._enable_system_only)
        layout.addWidget(system_only, alignment=QtCore.Qt.AlignmentFlag.AlignLeft)
        layout.addStretch()
        return page

    def _requirements_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Prerequisites",
            "Host, architecture, memory, storage, Docker, Compose, virtualization, display, and GPU readiness.",
        )
        self.requirements_summary = QtWidgets.QTextBrowser()
        self.requirements_summary.setHtml(
            "<p>Run Quick Check or Full Check to populate the system summary.</p>"
            "<p>System-only mode remains available without a repository.</p>"
        )
        layout.addWidget(self.requirements_summary, 1)
        return page

    def _diagnostics_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Health Center",
            "Check prerequisites and service health. Select a result to see details and what to do next.",
        )
        controls = QtWidgets.QHBoxLayout()
        controls.addWidget(QtWidgets.QLabel("Check profile"))
        controls.addWidget(self.profile_combo)
        self.recheck_button = QtWidgets.QPushButton("Recheck")
        self.recheck_button.clicked.connect(lambda: self._start_check(False))
        self.full_recheck_button = QtWidgets.QPushButton("Full Check")
        self.full_recheck_button.clicked.connect(lambda: self._start_check(True))
        controls.addWidget(self.recheck_button)
        controls.addWidget(self.full_recheck_button)
        controls.addStretch()
        layout.addLayout(controls)
        self.progress_label = QtWidgets.QLabel("No check is running.")
        self.progress_bar = QtWidgets.QProgressBar()
        self.progress_bar.setVisible(False)
        layout.addWidget(self.progress_label)
        layout.addWidget(self.progress_bar)
        self.result_tree = QtWidgets.QTreeWidget()
        self.result_tree.setHeaderLabels(["Status", "Category", "Check", "Summary"])
        self.result_tree.setAlternatingRowColors(True)
        self.result_tree.currentItemChanged.connect(self._show_result_details)
        layout.addWidget(self.result_tree, 2)
        detail_group = QtWidgets.QGroupBox("Technical details and suggested fix")
        detail_layout = QtWidgets.QVBoxLayout(detail_group)
        self.details = QtWidgets.QPlainTextEdit()
        self.details.setReadOnly(True)
        self.details.setMaximumBlockCount(1000)
        self.copy_command_button = QtWidgets.QPushButton("Copy Command")
        self.copy_command_button.setEnabled(False)
        self.copy_command_button.clicked.connect(self._copy_selected_action)
        detail_layout.addWidget(self.details)
        detail_layout.addWidget(self.copy_command_button, alignment=QtCore.Qt.AlignmentFlag.AlignLeft)
        layout.addWidget(detail_group, 1)
        return page

    def _services_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Service Control Center",
            "Inspect and control only declared services. Commands are repository-scoped and never build, pull, prune, or delete data implicitly.",
        )
        controls = QtWidgets.QHBoxLayout()
        self.refresh_services_button = QtWidgets.QPushButton("Refresh All")
        self.refresh_services_button.clicked.connect(self._refresh_services)
        self.service_filter = QtWidgets.QComboBox()
        categories = ["All", *sorted({item.category for item in SERVICE_REGISTRY})]
        self.service_filter.addItems(categories)
        self.service_filter.currentTextChanged.connect(self._filter_services)
        self.auto_refresh = QtWidgets.QCheckBox("Auto refresh every 30 seconds")
        self.auto_refresh.toggled.connect(self._toggle_auto_refresh)
        controls.addWidget(self.refresh_services_button)
        controls.addWidget(QtWidgets.QLabel("Category"))
        controls.addWidget(self.service_filter)
        controls.addWidget(self.auto_refresh)
        controls.addStretch()
        layout.addLayout(controls)

        group_row = QtWidgets.QHBoxLayout()
        self.group_combo = QtWidgets.QComboBox()
        group_row.addWidget(QtWidgets.QLabel("Service group"))
        group_row.addWidget(self.group_combo, 1)
        self.start_group_button = QtWidgets.QPushButton("Start group")
        self.start_group_button.clicked.connect(lambda: self._service_group_action("start"))
        self.stop_group_button = QtWidgets.QPushButton("Stop group")
        self.stop_group_button.clicked.connect(lambda: self._service_group_action("stop"))
        self._operation_buttons.extend((self.start_group_button, self.stop_group_button))
        group_row.addWidget(self.start_group_button)
        group_row.addWidget(self.stop_group_button)
        layout.addLayout(group_row)

        scroll = QtWidgets.QScrollArea()
        scroll.setWidgetResizable(True)
        container = QtWidgets.QWidget()
        self.service_cards_layout = QtWidgets.QVBoxLayout(container)
        self.service_cards_layout.setContentsMargins(0, 0, 0, 0)
        self.service_cards_layout.setSpacing(10)
        for definition in SERVICE_REGISTRY:
            self.service_cards_layout.addWidget(self._service_card(definition))
        self.service_cards_layout.addStretch()
        scroll.setWidget(container)
        layout.addWidget(scroll, 1)
        self.service_operation_output = QtWidgets.QPlainTextEdit()
        self.service_operation_output.setReadOnly(True)
        self.service_operation_output.setMaximumBlockCount(500)
        self.service_operation_output.setMaximumHeight(120)
        self.service_operation_output.setPlaceholderText("Sanitized command previews and operation results appear here.")
        details = QtWidgets.QToolButton()
        details.setText("Show operation details")
        details.setCheckable(True)
        self.service_operation_output.hide()
        details.toggled.connect(self.service_operation_output.setVisible)
        details.toggled.connect(lambda shown: details.setText('Hide operation details' if shown else 'Show operation details'))
        layout.addWidget(details, alignment=QtCore.Qt.AlignmentFlag.AlignLeft)
        layout.addWidget(self.service_operation_output)
        self.service_refresh_timer = QtCore.QTimer(self)
        self.service_refresh_timer.setInterval(30_000)
        self.service_refresh_timer.timeout.connect(self._refresh_services)
        return page

    def _service_card(self, definition: ServiceDefinition) -> QtWidgets.QWidget:
        card = QtWidgets.QFrame()
        card.setObjectName("serviceCard")
        card.setProperty("category", definition.category)
        card.setAccessibleName(f"{definition.display_name} service")
        layout = QtWidgets.QVBoxLayout(card)
        top = QtWidgets.QHBoxLayout()
        name = QtWidgets.QLabel(definition.display_name)
        name.setObjectName("serviceName")
        badge = QtWidgets.QLabel()
        badge.setAccessibleName(f"{definition.display_name} status")
        top.addWidget(name)
        top.addStretch()
        top.addWidget(badge)
        layout.addLayout(top)
        explanation = QtWidgets.QLabel()
        explanation.setWordWrap(True)
        layout.addWidget(explanation)
        metadata = QtWidgets.QLabel()
        metadata.setObjectName("pageSubtitle")
        metadata.setText(
            f"{definition.category}"
            + (f" • {definition.public_url}" if definition.public_url else "")
            + (f" • default ports {', '.join(str(port) for port in definition.expected_ports)}" if definition.expected_ports else "")
        )
        metadata.setTextInteractionFlags(QtCore.Qt.TextInteractionFlag.TextSelectableByMouse)
        layout.addWidget(metadata)
        checked = QtWidgets.QLabel("Last checked: never")
        checked.setObjectName("pageSubtitle")
        layout.addWidget(checked)
        actions = QtWidgets.QHBoxLayout()
        buttons: dict[str, QtWidgets.QPushButton] = {}
        for action in definition.supported_actions:
            label = {
                "start": "Start",
                "stop": "Stop",
                "restart": "Restart",
                "logs": "Logs",
                "pull": "Pull image",
                "build": "Build image",
            }[action]
            button = QtWidgets.QPushButton(label)
            button.clicked.connect(
                lambda _checked=False, service_id=definition.service_id, selected=action: self._service_action(
                    service_id, selected
                )
            )
            buttons[action] = button
            self._operation_buttons.append(button)
            actions.addWidget(button)
        details = QtWidgets.QPushButton("Details")
        details.clicked.connect(lambda _checked=False, service_id=definition.service_id: self._service_details(service_id))
        actions.addWidget(details)
        if definition.service_id in {"api", "frontend"}:
            open_url = QtWidgets.QPushButton("Open Studio" if definition.service_id == "frontend" else "Open API")
            open_url.setEnabled(False)
            buttons["open"] = open_url
            open_url.clicked.connect(
                lambda _checked=False, service_id=definition.service_id: self._open_service(service_id)
            )
            actions.addWidget(open_url)
        if definition.manual_guidance:
            copy_guidance = QtWidgets.QPushButton("Copy guidance")
            copy_guidance.clicked.connect(
                lambda _checked=False, text=definition.manual_guidance: QtWidgets.QApplication.clipboard().setText(text)
            )
            actions.addWidget(copy_guidance)
        actions.addStretch()
        layout.addLayout(actions)
        self.service_cards[definition.service_id] = {
            "widget": card,
            "badge": badge,
            "explanation": explanation,
            "checked": checked,
            "buttons": buttons,
            "snapshot": None,
        }
        return card

    def _open_service(self, service_id: str) -> None:
        snapshot = self.service_cards[service_id]["snapshot"]
        if snapshot and snapshot.open_url:
            repository = self._active_repository

            def open_when_ready(current: ServiceSnapshot) -> None:
                self._update_service_card(current)
                if current.open_url:
                    QtGui.QDesktopServices.openUrl(QtCore.QUrl(current.open_url))
                else:
                    self.statusBar().showMessage("The selected services are still getting ready.", 7000)

            self._start_task(
                "Checking launch readiness",
                lambda cancel: ServiceController(repository).inspect(service_id, cancel),
                open_when_ready,
            )

    def _configuration_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Configuration and manual attention",
            "Only variable names, presence, format validity, requirement level, and affected features are shown. Values are never displayed.",
        )
        controls = QtWidgets.QHBoxLayout()
        self.create_env_button = QtWidgets.QPushButton("Create infra/.env from template")
        self.create_env_button.clicked.connect(lambda: self._run_safe_action("config.create_env"))
        open_docs = QtWidgets.QPushButton("Open environment documentation location")
        open_docs.clicked.connect(self._open_environment_docs)
        controls.addWidget(self.create_env_button)
        controls.addWidget(open_docs)
        controls.addStretch()
        layout.addLayout(controls)
        self.configuration_tree = QtWidgets.QTreeWidget()
        self.configuration_tree.setHeaderLabels(["Variable", "Presence", "Format", "Requirement", "Feature"])
        self.configuration_tree.setRootIsDecorated(False)
        layout.addWidget(self.configuration_tree, 1)
        note = QtWidgets.QLabel(
            "The assistant never invents credentials and never overwrites an existing infra/.env."
        )
        note.setObjectName("infoCard")
        note.setWordWrap(True)
        layout.addWidget(note)
        return page

    def _report_page(self) -> QtWidgets.QWidget:
        page, layout = self._page(
            "Report",
            "Export sanitized JSON, Markdown, or text. Secrets, authorization values, and private media contents are excluded.",
        )
        controls = QtWidgets.QHBoxLayout()
        for label, report_format in (("Export JSON", "json"), ("Export Markdown", "markdown"), ("Export Text", "text")):
            button = QtWidgets.QPushButton(label)
            button.clicked.connect(lambda _checked=False, selected=report_format: self._export_report(selected))
            controls.addWidget(button)
        copy_summary = QtWidgets.QPushButton("Copy Summary")
        copy_summary.clicked.connect(self._copy_summary)
        controls.addWidget(copy_summary)
        controls.addStretch()
        layout.addLayout(controls)
        self.report_preview = QtWidgets.QPlainTextEdit()
        self.report_preview.setReadOnly(True)
        self.report_preview.setPlaceholderText("Run a check to preview the sanitized report.")
        layout.addWidget(self.report_preview, 1)
        return page

    def _refresh_repository_header(self) -> None:
        blocker = QtCore.QSignalBlocker(self.repository_selector)
        self.repository_selector.clear()
        if self._active_repository:
            self.repository_selector.addItem(self._active_repository.name, os.fspath(self._active_repository))
            self.repository_selector.setItemData(0, os.fspath(self._active_repository), QtCore.Qt.ItemDataRole.ToolTipRole)
        settings = load_repository_settings()
        for recent in settings.recent_repositories:
            text = os.fspath(recent)
            if self._active_repository and recent == self._active_repository:
                continue
            self.repository_selector.addItem(recent.name, text)
            self.repository_selector.setItemData(self.repository_selector.count() - 1, text, QtCore.Qt.ItemDataRole.ToolTipRole)
        self.repository_selector.addItem("System checks only", "__system_only__")
        del blocker
        if self._active_repository:
            mode = f"Repository mode • {self._active_repository}"
            self.header_mode.setText("Repository mode")
        else:
            mode = "System-only mode • Repository required for service actions"
            self.header_mode.setText("System-only mode")
        self.header_mode.setToolTip(mode)
        self.overview_mode.setText(mode)
        self.detected_button.setEnabled(
            self._context.state is RepositoryState.CANDIDATE_DETECTED
            and bool(self._context.validation and self._context.validation.valid)
        )
        self._refresh_groups()

    def _select_recent_repository(self, index: int) -> None:
        if self._busy():
            return
        value = self.repository_selector.itemData(index)
        if value == "__system_only__":
            self._enable_system_only()
            return
        if value:
            self.repository_edit.setText(str(value))
            self._activate_selected_repository()

    def _refresh_groups(self) -> None:
        if not hasattr(self, "group_combo"):
            return
        blocker = QtCore.QSignalBlocker(self.group_combo)
        self.group_combo.clear()
        if self._active_repository:
            for group in available_service_groups(self._active_repository):
                self.group_combo.addItem(
                    f"{group.display_name} — {group.resource_usage}",
                    group.group_id,
                )
                self.group_combo.setItemData(
                    self.group_combo.count() - 1,
                    f"Includes: {', '.join(group.service_ids)}\nRequirements: {group.requirements}",
                    QtCore.Qt.ItemDataRole.ToolTipRole,
                )
        del blocker
        enabled = self.group_combo.count() > 0 and not self._busy()
        self.start_group_button.setEnabled(enabled)
        self.stop_group_button.setEnabled(enabled)
        tooltip = "" if enabled else "Repository required"
        self.start_group_button.setToolTip(tooltip)
        self.stop_group_button.setToolTip(tooltip)

    def _browse_repository(self) -> None:
        if self._busy():
            return
        selected = QtWidgets.QFileDialog.getExistingDirectory(
            self,
            "Choose TalkingSlides repository",
            self.repository_edit.text() or os.fspath(Path.home()),
        )
        if selected:
            self.repository_edit.setText(selected)

    def _browse_clone_destination(self) -> None:
        parent = QtWidgets.QFileDialog.getExistingDirectory(
            self,
            "Choose clone destination parent",
            os.fspath(Path(self.clone_destination.text()).parent),
        )
        if parent:
            self.clone_destination.setText(os.fspath(Path(parent) / "TalkingSlides"))

    @QtCore.Slot()
    def _validate_repository(self) -> None:
        text = self.repository_edit.text().strip()
        dark = self._dark
        if not text:
            presentation = status_presentation(ServiceStatus.NOT_CONFIGURED, dark=dark)
            self.repository_state.setText(f"{status_text(ServiceStatus.NOT_CONFIGURED)} — No repository selected.")
            self.repository_state.setToolTip(presentation.description)
            self.repository_state.setStyleSheet(f"color: {presentation.light_color}")
            return
        validation = validate_repository(text)
        if validation.valid:
            presentation = status_presentation(ServiceStatus.HEALTHY, dark=dark)
            git_note = (
                " Public TalkingSlides origin." if has_public_origin(validation.path)
                else " Local checkout. Confirm this is the folder you intend to use."
            )
            self.repository_state.setText(f"{status_text(ServiceStatus.HEALTHY)} — Repository markers found.{git_note}")
            self.repository_state.setToolTip(presentation.description)
        else:
            presentation = status_presentation(ServiceStatus.BLOCKED, dark=dark)
            problem = validation.revision_issue or f"Missing: {', '.join(validation.missing_markers)}"
            self.repository_state.setText(
                f"{status_text(ServiceStatus.BLOCKED)} — {problem}"
            )
            self.repository_state.setToolTip("Select the repository root containing every listed project marker.")
        self.repository_state.setStyleSheet(f"color: {presentation.light_color}")

    def _use_detected_repository(self) -> None:
        if self._context.validation and self._context.validation.valid:
            self.repository_edit.setText(os.fspath(self._context.validation.path))
            self._activate_selected_repository()

    def _activate_selected_repository(self) -> None:
        if self._busy():
            return
        validation = validate_repository(self.repository_edit.text().strip())
        if not validation.valid:
            QtWidgets.QMessageBox.warning(
                self,
                "Invalid repository",
                validation.problem,
            )
            return
        try:
            save_repository_preference(validation.path)
        except OSError as exc:
            QtWidgets.QMessageBox.warning(self, "Preference not saved", sanitize_text(str(exc)))
        self._active_repository = validation.path
        self._system_only = False
        self._context = RepositoryContext(RepositoryState.VALID_SELECTED, validation, "Repository selected.")
        self.repository_edit.setText(os.fspath(validation.path))
        self._refresh_repository_header()
        self._refresh_configuration()
        self._initialize_service_cards()
        self._update_action_required()
        self.navigation.setCurrentRow(0)
        self.statusBar().showMessage(f"Active repository: {validation.path}", 7000)

    def _forget_selected_repository(self) -> None:
        if self._busy() or not self.repository_edit.text().strip():
            return
        candidate = Path(self.repository_edit.text().strip())
        try:
            forget_repository(candidate)
        except OSError as exc:
            QtWidgets.QMessageBox.warning(self, "Preference not updated", sanitize_text(str(exc)))
            return
        if self._active_repository and validate_repository(candidate).path == self._active_repository:
            self._active_repository = None
            self._system_only = False
        self.repository_edit.clear()
        self._refresh_repository_header()
        self._initialize_service_cards()
        self._refresh_configuration()
        self._update_action_required()
        self.statusBar().showMessage("Forgot the recent path. Repository files were not changed.", 7000)

    def _enable_system_only(self) -> None:
        if self._busy():
            return
        try:
            select_system_only()
        except OSError as exc:
            QtWidgets.QMessageBox.warning(self, "Preference not saved", sanitize_text(str(exc)))
        self._active_repository = None
        self._system_only = True
        self._context = RepositoryContext(RepositoryState.SYSTEM_ONLY, message="System-only diagnostics mode.")
        self._refresh_repository_header()
        self._refresh_configuration()
        self._initialize_service_cards()
        self._update_action_required()
        self.navigation.setCurrentRow(0)

    def _start_clone(self) -> None:
        if self._busy():
            return
        request = CloneRequest(
            Path(self.clone_destination.text().strip()),
            self.clone_url.text().strip(),
            self.clone_ref.text().strip(),
        )
        manager = CloneManager()
        error = manager.preflight(request)
        if error:
            QtWidgets.QMessageBox.warning(self, "Clone unavailable", error)
            return
        preview = (
            f"{sanitized_repository_url(request.repository_url)}\n"
            f"Branch: {request.ref or 'repository default'}\n\n"
            f"New checkout: {request.destination.absolute()}\n\n"
            "The assistant downloads and verifies the selected branch before placing it here."
        )
        answer = QtWidgets.QMessageBox.question(
            self,
            "Confirm repository clone",
            preview,
            QtWidgets.QMessageBox.StandardButton.Yes | QtWidgets.QMessageBox.StandardButton.No,
            QtWidgets.QMessageBox.StandardButton.No,
        )
        if answer != QtWidgets.QMessageBox.StandardButton.Yes:
            return
        self.clone_output.clear()
        self.clone_progress.setVisible(True)
        self.clone_button.setEnabled(False)
        self.clone_cancel.setEnabled(True)
        self._set_busy(True)
        self._clone_thread = QtCore.QThread(self)
        self._clone_worker = CloneWorker(request)
        self._clone_worker.moveToThread(self._clone_thread)
        self._clone_thread.started.connect(self._clone_worker.run)
        self._clone_worker.progress.connect(self._clone_progress_text)
        self._clone_worker.completed.connect(self._clone_completed)
        self._clone_worker.completed.connect(self._clone_thread.quit)
        self._clone_thread.finished.connect(self._clone_worker.deleteLater)
        self._clone_thread.finished.connect(self._clone_finished)
        self._clone_thread.finished.connect(self._clone_thread.deleteLater)
        self._clone_thread.start()

    def _clone_progress_text(self, text: str) -> None:
        self.clone_output.appendPlainText(sanitize_text(text).rstrip())

    def _cancel_clone(self) -> None:
        if self._clone_worker:
            self._clone_worker.cancel()
            self.clone_cancel.setEnabled(False)
            self.clone_output.appendPlainText("Cancellation requested…")

    @QtCore.Slot(object)
    def _clone_completed(self, result) -> None:
        self.clone_progress.setVisible(False)
        if result.ok and result.validation:
            self.clone_output.appendPlainText("Clone completed and repository validation passed.")
            self.repository_edit.setText(os.fspath(result.validation.path))
            try:
                save_repository_preference(result.validation.path)
            except OSError as exc:
                self.clone_output.appendPlainText(f"Preference could not be saved: {sanitize_text(str(exc))}")
            self._active_repository = result.validation.path
            self._system_only = False
            self._context = RepositoryContext(RepositoryState.VALID_SELECTED, result.validation, "Clone completed.")
            self._refresh_repository_header()
            self._refresh_configuration()
            self._initialize_service_cards()
            self._update_action_required()
            self.navigation.setCurrentRow(0)
            return
        self._context = RepositoryContext(RepositoryState.CLONE_FAILED, result.validation, result.error)
        self.clone_output.appendPlainText(sanitize_text(result.error))

    @QtCore.Slot()
    def _clone_finished(self) -> None:
        self._clone_worker = None
        self._clone_thread = None
        self.clone_button.setEnabled(True)
        self.clone_cancel.setEnabled(False)
        self._set_busy(False)
        if self._closing:
            self.close()

    def _selected_profile(self) -> Profile:
        return Profile(self.profile_combo.currentText())

    def _start_check(self, full: bool) -> None:
        if self._busy():
            return
        self.navigation.setCurrentRow(3)
        self.progress_bar.setVisible(True)
        self.progress_bar.setRange(0, 10)
        self.progress_bar.setValue(0)
        self.progress_label.setText("Starting diagnostics…")
        self.recheck_button.setEnabled(False)
        self.full_recheck_button.setEnabled(False)
        self._thread = QtCore.QThread(self)
        self._worker = CheckWorker(
            os.fspath(self._active_repository) if self._active_repository else "",
            self._selected_profile(),
            full,
            self._system_only or self._active_repository is None,
        )
        self._worker.moveToThread(self._thread)
        self._thread.started.connect(self._worker.run)
        self._worker.progress.connect(self._on_progress)
        self._worker.completed.connect(self._check_completed)
        self._worker.failed.connect(self._check_failed)
        self._worker.completed.connect(self._thread.quit)
        self._worker.failed.connect(self._thread.quit)
        self._thread.finished.connect(self._worker.deleteLater)
        self._thread.finished.connect(self._check_thread_finished)
        self._thread.finished.connect(self._thread.deleteLater)
        self._thread.start()
        self._set_busy(True)

    @QtCore.Slot()
    def _check_thread_finished(self) -> None:
        self._worker = None
        self._thread = None
        self._set_busy(False)
        if self._closing:
            self.close()

    @QtCore.Slot(str, int, int)
    def _on_progress(self, title: str, current: int, total: int) -> None:
        self.progress_bar.setRange(0, total)
        self.progress_bar.setValue(current - 1)
        self.progress_label.setText(f"Running: {title} ({current}/{total})")

    @QtCore.Slot(object)
    def _check_completed(self, run: CheckRun) -> None:
        self._last_run = run
        self.progress_bar.setValue(self.progress_bar.maximum())
        self.progress_label.setText(f"Completed in {run.duration_ms} ms — {run.status.value.upper()}")
        self.recheck_button.setEnabled(True)
        self.full_recheck_button.setEnabled(True)
        self._render_results(run)
        self.report_preview.setPlainText(render_text(run))
        requirements = [result for result in run.results if result.category in {"Requirements", "Windows", "Linux", "Docker", "Optional integrations"}]
        counts = (
            (CheckStatus.PASS, "passed"), (CheckStatus.WARNING, "warnings"),
            (CheckStatus.FAILURE, "need attention"), (CheckStatus.SKIPPED, "skipped"),
        )
        summary = " · ".join(f"{sum(item.status is status for item in requirements)} {label}" for status, label in counts)
        lines = [f"<h3>System check results</h3><p>{summary}</p>"]
        for result in requirements:
            title = html.escape(result.title)
            detail = html.escape(sanitize_text(result.summary))
            lines.append(f"<p><b>{title}</b> — {detail}</p>")
        self.requirements_summary.setHtml("".join(lines))
        self._update_action_required()

    @QtCore.Slot(str)
    def _check_failed(self, message: str) -> None:
        self.progress_bar.setVisible(False)
        self.progress_label.setText("Diagnostics could not complete.")
        self.recheck_button.setEnabled(True)
        self.full_recheck_button.setEnabled(True)
        self.details.setPlainText(sanitize_text(message))

    def _render_results(self, run: CheckRun) -> None:
        self.result_tree.clear()
        dark = self._dark
        for result in run.results:
            status = CHECK_STATUS_MAP[result.status]
            presentation = status_presentation(status, dark=dark)
            item = QtWidgets.QTreeWidgetItem(
                [status_text(status), result.category, result.title, sanitize_text(result.summary)]
            )
            item.setForeground(0, QtGui.QBrush(QtGui.QColor(presentation.light_color)))
            item.setToolTip(0, presentation.description)
            item.setData(0, QtCore.Qt.ItemDataRole.UserRole, result)
            self.result_tree.addTopLevelItem(item)
        self.result_tree.resizeColumnToContents(0)
        if self.result_tree.topLevelItemCount():
            self.result_tree.setCurrentItem(self.result_tree.topLevelItem(0))

    def _show_result_details(self, current: QtWidgets.QTreeWidgetItem | None, _previous=None) -> None:
        if not current:
            self.details.clear()
            self.copy_command_button.setEnabled(False)
            return
        result: CheckResult = current.data(0, QtCore.Qt.ItemDataRole.UserRole)
        lines = [sanitize_text(result.summary)]
        if result.technical_details:
            lines.extend(("", "Technical details:", sanitize_text(result.technical_details)))
        if result.remediation:
            lines.extend(("", "Suggested fix:", sanitize_text(result.remediation)))
        if result.documentation_reference:
            lines.extend(("", f"Documentation: {result.documentation_reference}"))
        if result.safe_action:
            lines.extend(("", "Safe action:", result.safe_action.description))
        lines.extend(("", f"Duration: {result.duration_ms} ms"))
        self.details.setPlainText("\n".join(lines))
        self.copy_command_button.setEnabled(bool(result.safe_action and result.safe_action.command))

    def _copy_selected_action(self) -> None:
        current = self.result_tree.currentItem()
        if not current:
            return
        result: CheckResult = current.data(0, QtCore.Qt.ItemDataRole.UserRole)
        if result.safe_action and result.safe_action.command:
            QtWidgets.QApplication.clipboard().setText(" ".join(result.safe_action.command))

    def _initialize_service_cards(self) -> None:
        if not self.service_cards:
            return
        for definition in SERVICE_REGISTRY:
            if definition.repository_required and not self._active_repository:
                snapshot = ServiceSnapshot(definition, ServiceStatus.BLOCKED, "Repository required")
            else:
                snapshot = ServiceSnapshot(
                    definition,
                    ServiceStatus.OPTIONAL if definition.optional else ServiceStatus.UNKNOWN,
                    "Refresh to check current status.",
                )
            self._update_service_card(snapshot)

    def _update_service_card(self, snapshot: ServiceSnapshot) -> None:
        card = self.service_cards[snapshot.definition.service_id]
        dark = self._dark
        presentation = status_presentation(snapshot.status, dark=dark)
        badge: QtWidgets.QLabel = card["badge"]  # type: ignore[assignment]
        badge.setText(status_text(snapshot.status))
        badge.setStyleSheet(f"color: {presentation.light_color}; font-weight: 700")
        badge.setToolTip(presentation.description)
        explanation: QtWidgets.QLabel = card["explanation"]  # type: ignore[assignment]
        explanation.setText(snapshot.explanation)
        checked: QtWidgets.QLabel = card["checked"]  # type: ignore[assignment]
        checked.setText(f"Last checked: {snapshot.last_checked}")
        card["snapshot"] = snapshot
        buttons: dict[str, QtWidgets.QPushButton] = card["buttons"]  # type: ignore[assignment]
        repository_blocked = snapshot.definition.repository_required and not self._active_repository
        for action, button in buttons.items():
            button.setToolTip("")
            enabled = not repository_blocked and not self._busy()
            if snapshot.definition.service_type is ServiceType.COMPOSE:
                if action == "open":
                    enabled = enabled and bool(snapshot.open_url)
                    button.setToolTip(snapshot.open_url)
                elif action == "start":
                    enabled = enabled and snapshot.status in {ServiceStatus.STOPPED, ServiceStatus.FAILED} and snapshot.exit_code == 0
                elif action in {"stop", "restart"}:
                    enabled = enabled and snapshot.status in {ServiceStatus.RUNNING, ServiceStatus.HEALTHY, ServiceStatus.STARTING, ServiceStatus.DEGRADED}
                elif action == "logs":
                    enabled = enabled and bool(snapshot.details) and snapshot.exit_code == 0
                else:
                    enabled = enabled and snapshot.exit_code == 0
            if snapshot.definition.service_id == "ollama" and action == "stop":
                enabled = enabled and snapshot.assistant_owned
                if not snapshot.assistant_owned:
                    button.setToolTip("Stop unavailable because this assistant does not own the Ollama process.")
            if snapshot.definition.service_id == "ollama" and action == "start":
                enabled = enabled and snapshot.status is ServiceStatus.STOPPED
                if snapshot.status is not ServiceStatus.STOPPED:
                    button.setToolTip("Start is available only when Ollama is installed but stopped.")
            button.setEnabled(enabled)
            if repository_blocked:
                button.setToolTip("Repository required")
            elif action == "pull":
                button.setToolTip("Separate explicit network/download action; never runs during Start.")
            elif action == "build":
                button.setToolTip("Separate explicit local build action; never runs during Start.")

    def _filter_services(self, category: str) -> None:
        for definition in SERVICE_REGISTRY:
            widget: QtWidgets.QWidget = self.service_cards[definition.service_id]["widget"]  # type: ignore[assignment]
            widget.setVisible(category == "All" or category == definition.category)

    def _toggle_auto_refresh(self, enabled: bool) -> None:
        if enabled:
            self.service_refresh_timer.start()
            self._refresh_services()
        else:
            self.service_refresh_timer.stop()

    def _refresh_services(self) -> None:
        if self._busy():
            return
        for definition in SERVICE_REGISTRY:
            self._update_service_card(ServiceSnapshot(definition, ServiceStatus.CHECKING, "Checking…"))
        repository = self._active_repository
        self._start_task(
            "Refreshing service status",
            lambda cancel: ServiceController(repository).inspect_all(cancel),
            self._services_refreshed,
        )

    def _services_refreshed(self, payload: object) -> None:
        snapshots = tuple(payload)  # type: ignore[arg-type]
        self._last_service_snapshots = snapshots
        by_id = {snapshot.definition.service_id: snapshot for snapshot in snapshots}
        for definition in SERVICE_REGISTRY:
            snapshot = by_id.get(definition.service_id)
            if snapshot:
                self._update_service_card(snapshot)
            elif definition.repository_required:
                explanation = "Refresh to check current status." if self._active_repository else "Repository required"
                self._update_service_card(ServiceSnapshot(definition, ServiceStatus.BLOCKED, explanation))
        self._update_action_required()

    def _service_action(self, service_id: str, action: str) -> None:
        if self._busy():
            return
        definition = ServiceController.definition(service_id)
        if definition.repository_required and not self._active_repository:
            QtWidgets.QMessageBox.warning(self, "Repository required", "Select a valid TalkingSlides repository.")
            return
        controller = ServiceController(self._active_repository)
        if action == "logs":
            self._start_task(
                f"Loading {definition.display_name} logs",
                lambda cancel: controller.logs(service_id, cancel_event=cancel),
                lambda result: self._show_logs(definition, result),
            )
            return
        try:
            preview = controller.preview(service_id, action)
        except ValueError:
            preview = (f"Use the safe {definition.service_type.value} adapter for {definition.display_name}.",)
        warning = ""
        if action == "pull":
            warning = "\n\nThis can download a large image and use network bandwidth."
        elif action == "build":
            warning = "\n\nThis can consume substantial CPU, disk, network, and time."
        elif service_id == "worker-avatar" and action in {"start", "restart"}:
            warning = "\n\nThis can consume real queued avatar work and substantial GPU resources."
        answer = QtWidgets.QMessageBox.question(
            self,
            f"Confirm {action}",
            f"Affected service: {definition.display_name}\n\n"
            + "\n".join(preview)
            + warning
            + "\n\nContinue?",
            QtWidgets.QMessageBox.StandardButton.Yes | QtWidgets.QMessageBox.StandardButton.No,
            QtWidgets.QMessageBox.StandardButton.No,
        )
        if answer != QtWidgets.QMessageBox.StandardButton.Yes:
            return
        busy_status = ServiceStatus.STOPPING if action == "stop" else ServiceStatus.STARTING
        self._update_service_card(ServiceSnapshot(definition, busy_status, f"{action.title()} in progress…"))
        self.service_operation_output.setPlainText("\n".join(preview))
        self._start_task(
            f"{action.title()} {definition.display_name}",
            lambda cancel: controller.execute(service_id, action, confirmed=True, cancel_event=cancel),
            self._service_operation_completed,
        )

    def _service_operation_completed(self, payload: object) -> None:
        result: ServiceOperationResult = payload  # type: ignore[assignment]
        lines = [f"{result.service_id}: {result.outcome or result.error}"]
        for command in result.command_results:
            lines.extend(
                (
                    f"Command: {command.display_command}",
                    f"Exit code: {command.exit_code}",
                )
            )
            if command.stdout:
                lines.append(command.stdout)
            if command.stderr:
                lines.append(command.stderr)
        self.service_operation_output.setPlainText(sanitize_text("\n".join(lines)))
        if not result.ok:
            QtWidgets.QMessageBox.warning(self, "Service operation", result.outcome or result.error)
        else:
            self.statusBar().showMessage(result.outcome, 7000)
        QtCore.QTimer.singleShot(150, self._refresh_services)

    def _show_logs(
        self,
        definition: ServiceDefinition,
        payload: object,
    ) -> None:
        result: ServiceOperationResult = payload  # type: ignore[assignment]
        text = result.error
        if result.command_results:
            command = result.command_results[-1]
            text = command.stdout or command.stderr or command.error
        dialog = ServiceLogDialog(definition.display_name, text, self)
        dialog.exec()

    def _service_details(self, service_id: str) -> None:
        definition = ServiceController.definition(service_id)
        card = self.service_cards[service_id]
        snapshot: ServiceSnapshot | None = card["snapshot"]  # type: ignore[assignment]
        lines = [
            f"Service ID: {definition.service_id}",
            f"Type: {definition.service_type.value}",
            f"Category: {definition.category}",
            f"Optional: {definition.optional}",
            f"Repository required: {definition.repository_required}",
            f"Compose service: {definition.compose_service or 'n/a'}",
            f"Compose profile: {definition.compose_profile or 'default'}",
            f"Ports: {', '.join(str(item) for item in definition.expected_ports) or 'n/a'}",
            f"Health: {definition.health_url or 'n/a'}",
            f"Actions: {', '.join(definition.supported_actions) or 'none'}",
            f"Configuration variables: {', '.join(definition.configuration_requirements) or 'none'}",
            f"Documentation: {definition.documentation_reference or 'n/a'}",
        ]
        if definition.technology:
            lines.insert(1, f"Technology: {definition.technology}")
        if snapshot:
            lines.extend(("", f"Current status: {status_text(snapshot.status)}", snapshot.explanation, snapshot.details))
        box = QtWidgets.QMessageBox(self)
        box.setWindowTitle(f"{definition.display_name} details")
        box.setText("\n".join(lines))
        box.setTextInteractionFlags(QtCore.Qt.TextInteractionFlag.TextSelectableByMouse)
        box.exec()

    def _service_group_action(self, action: str) -> None:
        if self._busy():
            return
        if not self._active_repository:
            QtWidgets.QMessageBox.warning(self, "Repository required", "Select a valid TalkingSlides repository.")
            return
        group_id = self.group_combo.currentData()
        if not group_id:
            return
        controller = ServiceController(self._active_repository)
        try:
            specs = controller.group_specs(group_id, action)
        except ValueError as exc:
            QtWidgets.QMessageBox.warning(self, "Group unavailable", str(exc))
            return
        previews = [
            CommandResult(
                spec.argv,
                os.fspath(spec.cwd) if spec.cwd else None,
                None,
                "",
                "",
                0,
            ).display_command
            for spec in specs
        ]
        group = next(item for item in available_service_groups(self._active_repository) if item.group_id == group_id)
        warning = f"\n\nResource use: {group.resource_usage}\nRequirements: {group.requirements}"
        if group.optional and action == "start":
            warning += "\nThis group includes optional resource-intensive services."
        answer = QtWidgets.QMessageBox.question(
            self,
            f"Confirm group {action}",
            f"Included services: {', '.join(group.service_ids)}\n\n"
            + "\n".join(previews)
            + warning,
            QtWidgets.QMessageBox.StandardButton.Yes | QtWidgets.QMessageBox.StandardButton.No,
            QtWidgets.QMessageBox.StandardButton.No,
        )
        if answer != QtWidgets.QMessageBox.StandardButton.Yes:
            return
        self._start_task(
            f"{action.title()} {group.display_name}",
            lambda cancel: controller.execute_group(group_id, action, confirmed=True, cancel_event=cancel),
            self._service_operation_completed,
        )

    def _start_task(
        self,
        label: str,
        function: Callable[[Event], object],
        callback: Callable[[object], None],
    ) -> None:
        if self._task_thread is not None:
            return
        self.statusBar().showMessage(label)
        self._set_busy(True)
        self._task_callback = callback
        self._task_thread = QtCore.QThread(self)
        self._task_worker = TaskWorker(function)
        self._task_worker.moveToThread(self._task_thread)
        self._task_thread.started.connect(self._task_worker.run)
        self._task_worker.completed.connect(self._task_completed)
        self._task_worker.failed.connect(self._task_failed)
        self._task_worker.completed.connect(self._task_thread.quit)
        self._task_worker.failed.connect(self._task_thread.quit)
        self._task_thread.finished.connect(self._task_worker.deleteLater)
        self._task_thread.finished.connect(self._task_finished)
        self._task_thread.finished.connect(self._task_thread.deleteLater)
        self._task_thread.start()

    @QtCore.Slot(object)
    def _task_completed(self, result: object) -> None:
        if self._task_callback and not self._closing:
            self._task_callback(result)

    @QtCore.Slot(str)
    def _task_failed(self, message: str) -> None:
        if self._closing:
            return
        QtWidgets.QMessageBox.critical(self, "Operation failed", sanitize_text(message))

    @QtCore.Slot()
    def _task_finished(self) -> None:
        self._task_worker = None
        self._task_thread = None
        self._task_callback = None
        self._set_busy(False)
        self.statusBar().clearMessage()
        if self._closing:
            self.close()

    def _busy(self) -> bool:
        return bool(
            (self._thread and self._thread.isRunning())
            or (self._task_thread and self._task_thread.isRunning())
            or (self._clone_thread and self._clone_thread.isRunning())
        )

    def _set_busy(self, busy: bool) -> None:
        if hasattr(self, "cancel_operation"):
            self.cancel_operation.setVisible(busy)
            self.cancel_operation.setEnabled(busy)
        if hasattr(self, "repository_selector"):
            self.repository_selector.setEnabled(not busy)
        if hasattr(self, "repository_edit"):
            self.repository_edit.setEnabled(not busy)
        for name in ("clone_url", "clone_ref", "clone_destination"):
            widget = getattr(self, name, None)
            if widget is not None:
                widget.setEnabled(not busy)
        if hasattr(self, "clone_button") and self._clone_thread is None:
            self.clone_button.setEnabled(not busy)
        if hasattr(self, "refresh_services_button"):
            self.refresh_services_button.setEnabled(not busy)
        for button in self._operation_buttons:
            button.setEnabled(not busy)
        if not busy and self.service_cards:
            for card in self.service_cards.values():
                snapshot = card.get("snapshot")
                if isinstance(snapshot, ServiceSnapshot):
                    self._update_service_card(snapshot)
        if hasattr(self, "group_combo"):
            group_enabled = not busy and bool(self._active_repository) and self.group_combo.count() > 0
            self.start_group_button.setEnabled(group_enabled)
            self.stop_group_button.setEnabled(group_enabled)

    def _refresh_configuration(self) -> None:
        if not hasattr(self, "configuration_tree"):
            return
        self.configuration_tree.clear()
        self.create_env_button.setEnabled(bool(self._active_repository) and not self._busy())
        self.create_env_button.setToolTip("" if self._active_repository else "Repository required")
        if not self._active_repository:
            item = QtWidgets.QTreeWidgetItem(["Repository required", "—", "—", "—", "Repository configuration"])
            self.configuration_tree.addTopLevelItem(item)
            return
        for status in inspect_configuration(self._active_repository):
            item = QtWidgets.QTreeWidgetItem(
                [
                    status.variable,
                    "Present" if status.present else "Missing",
                    "Valid" if status.valid else "Invalid",
                    "Required" if status.required else "Optional",
                    status.feature,
                ]
            )
            item.setToolTip(2, status.reason)
            self.configuration_tree.addTopLevelItem(item)
        self.configuration_tree.resizeColumnToContents(0)

    def _update_action_required(self) -> None:
        if not hasattr(self, "action_required_list"):
            return
        current = self.action_required_list.currentItem()
        selected_title = current.text(1) if current else None
        self.action_required_list.clear()
        items = action_required_items(
            self._active_repository,
            service_snapshots=self._last_service_snapshots,
        )
        for finding in items:
            item = QtWidgets.QTreeWidgetItem(
                [
                    finding.level.value.title(),
                    finding.title,
                    finding.affected_feature,
                ]
            )
            item.setToolTip(1, finding.reason)
            item.setData(1, QtCore.Qt.ItemDataRole.UserRole, finding.next_step)
            item.setToolTip(2, finding.documentation_reference)
            if finding.level is AttentionLevel.BLOCKING:
                status = ServiceStatus.BLOCKED
            elif finding.level in {AttentionLevel.REQUIRED, AttentionLevel.RECOMMENDED}:
                status = ServiceStatus.DEGRADED
            else:
                status = ServiceStatus.OPTIONAL
            priority = status_presentation(status, dark=self._dark)
            item.setForeground(0, QtGui.QBrush(QtGui.QColor(priority.light_color)))
            self.action_required_list.addTopLevelItem(item)
            if finding.title == selected_title:
                self.action_required_list.setCurrentItem(item)
        if self.action_required_list.currentItem() is None:
            self.action_required_list.setCurrentItem(self.action_required_list.topLevelItem(0))

    def _show_action_required_detail(self, current: QtWidgets.QTreeWidgetItem | None) -> None:
        next_step = current.data(1, QtCore.Qt.ItemDataRole.UserRole) if current else ""
        self.action_required_detail.setText(f"Next step — {next_step}" if next_step else "")
        self.action_required_detail.setVisible(bool(next_step))

    def _run_safe_action(self, action_id: str) -> None:
        if not self._active_repository:
            QtWidgets.QMessageBox.warning(self, "Repository required", "Select a valid TalkingSlides repository.")
            return
        try:
            preview = self._action_executor.preview(action_id, self._active_repository)
        except (ValueError, OSError) as exc:
            QtWidgets.QMessageBox.warning(self, "Action unavailable", sanitize_text(str(exc)))
            return
        answer = QtWidgets.QMessageBox.question(
            self,
            "Confirm safe action",
            preview,
            QtWidgets.QMessageBox.StandardButton.Yes | QtWidgets.QMessageBox.StandardButton.No,
            QtWidgets.QMessageBox.StandardButton.No,
        )
        if answer != QtWidgets.QMessageBox.StandardButton.Yes:
            return
        try:
            result = self._action_executor.execute(action_id, self._active_repository, confirmed=True)
        except (ValueError, OSError) as exc:
            QtWidgets.QMessageBox.critical(self, "Action failed", sanitize_text(str(exc)))
            return
        self.statusBar().showMessage(result.summary, 7000)
        self._refresh_configuration()
        self._update_action_required()

    def _open_environment_docs(self) -> None:
        if not self._active_repository:
            QtWidgets.QMessageBox.warning(self, "Repository required", "Select a valid TalkingSlides repository.")
            return
        path = self._active_repository / "docs" / "ENVIRONMENT_VARIABLES.md"
        QtGui.QDesktopServices.openUrl(QtCore.QUrl.fromLocalFile(os.fspath(path)))

    def _export_report(self, report_format: str) -> None:
        if not self._last_run:
            QtWidgets.QMessageBox.information(self, "No report", "Run Quick Check or Full Check first.")
            return
        extensions = {"json": "JSON (*.json)", "markdown": "Markdown (*.md)", "text": "Text (*.txt)"}
        target, _ = QtWidgets.QFileDialog.getSaveFileName(self, "Export sanitized report", "", extensions[report_format])
        if not target:
            return
        try:
            path = write_report(self._last_run, Path(target), report_format)
        except OSError as exc:
            QtWidgets.QMessageBox.critical(self, "Export failed", sanitize_text(str(exc)))
            return
        self.statusBar().showMessage(f"Saved sanitized report: {path}", 7000)

    def _copy_summary(self) -> None:
        if self._last_run:
            QtWidgets.QApplication.clipboard().setText(render_text(self._last_run))

    def _cancel_operation(self) -> None:
        for worker in (self._worker, self._task_worker, self._clone_worker):
            if worker:
                worker.cancel_event.set()
        self.cancel_operation.setEnabled(False)
        self.statusBar().showMessage("Cancellation requested. Refresh to verify service state.")

    def closeEvent(self, event: QtGui.QCloseEvent) -> None:
        if self._thread or self._task_thread or self._clone_thread:
            event.ignore()
            self._closing = True
            self.service_refresh_timer.stop()
            self._cancel_operation()
            return
        super().closeEvent(event)

    def _change_theme(self, theme: str) -> None:
        self._settings.setValue("appearance", theme.lower())
        self._dark = theme == "Dark" or (theme == "System" and QtWidgets.QApplication.palette().color(QtGui.QPalette.ColorRole.Window).lightness() < 128)
        self._set_styles()
        self._validate_repository()
        self._update_action_required()
        if self._last_run:
            self._render_results(self._last_run)
        for card in self.service_cards.values():
            if card["snapshot"]:
                self._update_service_card(card["snapshot"])

    def _set_styles(self) -> None:
        dark = self._dark
        surface = "#20242c" if dark else "#ffffff"
        navigation = "#151922" if dark else "#f5f2fb"
        text = "#f4f6fa" if dark else "#172033"
        muted = "#aab3c2" if dark else "#5e697a"
        border = "#454d5c" if dark else "#c7d0dd"
        self.setStyleSheet(
            f"""
            QWidget {{ color: {text}; font-size: 14px; }}
            QDialog, QMenu, QScrollArea, QScrollArea > QWidget > QWidget {{ background: {surface}; }}
            QLineEdit, QPlainTextEdit, QTextBrowser, QTreeWidget, QComboBox, QHeaderView::section {{ background: {surface}; }}
            QMainWindow, QStackedWidget {{ background: {surface}; }}
            QFrame#appHeader {{ background: {navigation}; border-bottom: 1px solid {border}; }}
            QLabel#headerTitle {{ font-size: 17px; font-weight: 700; }}
            QListWidget#navigation {{ background: {navigation}; border: 0; padding: 18px 8px; }}
            QListWidget#navigation::item {{ padding: 12px 14px; margin: 2px 0; border-radius: 7px; }}
            QListWidget#navigation::item:selected {{ background: #6845b8; color: white; }}
            QLabel#pageTitle {{ font-size: 26px; font-weight: 700; }}
            QLabel#pageSubtitle {{ color: {muted}; font-size: 13px; }}
            QLabel#hero {{ font-size: 38px; font-weight: 700; margin-top: 10px; }}
            QLabel#infoCard {{ background: {navigation}; border: 1px solid {border}; border-radius: 8px; padding: 12px; }}
            QFrame#serviceCard {{ border: 1px solid {border}; border-radius: 8px; padding: 8px; }}
            QLabel#serviceName {{ font-size: 17px; font-weight: 700; }}
            QPushButton, QToolButton {{ background: {surface}; min-height: 32px; padding: 3px 12px; border: 1px solid {border}; border-radius: 6px; }}
            QPushButton:hover, QToolButton:hover {{ border-color: #6845b8; }}
            QPushButton:focus, QToolButton:focus {{ border: 2px solid #6845b8; }}
            QPushButton:disabled {{ color: {muted}; }}
            QPushButton#primaryButton {{ background: #6845b8; color: white; border-color: #6845b8; }}
            QLineEdit, QPlainTextEdit, QTextBrowser, QTreeWidget, QComboBox {{
                border: 1px solid {border}; border-radius: 6px; padding: 5px;
            }}
            QGroupBox {{ border: 1px solid {border}; border-radius: 8px; margin-top: 12px; padding-top: 12px; }}
            QGroupBox::title {{ subcontrol-origin: margin; left: 12px; padding: 0 5px; }}
            """
        )


def launch_gui(repository: Path | None = None, *, smoke: bool = False) -> int:
    application = QtWidgets.QApplication.instance() or QtWidgets.QApplication([])
    application.setApplicationName(APP_NAME)
    application.setApplicationVersion(VERSION)
    application.setOrganizationName("TalkingSlides")
    window = SetupAssistantWindow(repository)
    window.show()
    if smoke:
        QtCore.QTimer.singleShot(350, application.quit)
    return application.exec()
