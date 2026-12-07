# -*- mode: python ; coding: utf-8 -*-
import os
import sys
from pathlib import Path

ROOT = Path(SPECPATH).parents[1]
ASSET = ROOT / "tools" / "setup_assistant" / "assets" / "talkingslides-setup.svg"
VERSION_HOOK = os.environ.get("SETUP_ASSISTANT_VERSION_HOOK")
ONEDIR = os.environ.get("SETUP_ASSISTANT_ONEDIR") == "1"

analysis = Analysis(
    [str(ROOT / "packaging" / "setup_assistant" / "gui_entry.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=[(str(ASSET), "tools/setup_assistant/assets")],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[VERSION_HOOK] if VERSION_HOOK else [],
    excludes=[],
    noarchive=False,
)
if sys.platform == "win32":
    import PySide6

    qt_root = Path(PySide6.__file__).parent
    crt = ("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll")
    plugins = {"qwindows.dll", "qoffscreen.dll", "qsvg.dll", "qsvgicon.dll"}
    optional_modules = {"qt6pdf.dll", "qt6quick.dll", "qt6opengl.dll", "qt6virtualkeyboard.dll"}
    kept = []
    for dest, source, kind in analysis.binaries:
        name = Path(dest).name.lower()
        if name in crt or name == "ucrtbase.dll" or name.startswith(("api-ms-win-", "ext-ms-win-", "icu")):
            continue
        if ("plugins" in Path(dest).parts and name not in plugins) or (
            name in optional_modules or name.startswith("qt6qml") or name == "opengl32sw.dll"
        ):
            continue
        kept.append((dest, source, kind))
    # The interpreter loads its root CRT first. Use one coherent Qt wheel CRT
    # family for both Python and Qt instead of the older copies beside python.exe.
    kept.extend((name, str(qt_root / name), "BINARY") for name in crt)
    analysis.binaries = kept

pyz = PYZ(analysis.pure)
executable = EXE(
    pyz,
    analysis.scripts,
    [] if ONEDIR else analysis.binaries,
    [] if ONEDIR else analysis.datas,
    [],
    name="TalkingSlides-Setup",
    exclude_binaries=ONEDIR,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
if ONEDIR:
    bundle = COLLECT(executable, analysis.binaries, analysis.datas, upx=False, name="TalkingSlides-Setup")
