# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path
import sys

ROOT = Path(SPECPATH).parents[1]
ASSET = ROOT / "tools" / "setup_assistant" / "assets" / "talkingslides-setup.svg"
CLI_NAME = "talkingslides-setup-cli" if sys.platform.startswith("win") else "talkingslides-setup"
VERSION_HOOK = os.environ.get("SETUP_ASSISTANT_VERSION_HOOK")
ONEDIR = os.environ.get("SETUP_ASSISTANT_ONEDIR") == "1"

analysis = Analysis(
    [str(ROOT / "packaging" / "setup_assistant" / "cli_entry.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=[(str(ASSET), "tools/setup_assistant/assets")],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[VERSION_HOOK] if VERSION_HOOK else [],
    excludes=["PySide6", "tools.setup_assistant.gui"],
    noarchive=False,
)
if sys.platform == "win32":
    # The supported Windows hosts supply the Universal CRT and API-set stubs.
    analysis.binaries = [
        (dest, source, kind)
        for dest, source, kind in analysis.binaries
        if Path(dest).name.lower() != "ucrtbase.dll"
        and not Path(dest).name.lower().startswith(("api-ms-win-", "ext-ms-win-"))
    ]
pyz = PYZ(analysis.pure)
executable = EXE(
    pyz,
    analysis.scripts,
    [] if ONEDIR else analysis.binaries,
    [] if ONEDIR else analysis.datas,
    [],
    name=CLI_NAME,
    exclude_binaries=ONEDIR,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
if ONEDIR:
    bundle = COLLECT(executable, analysis.binaries, analysis.datas, upx=False, name=CLI_NAME)
