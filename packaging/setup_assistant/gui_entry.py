from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.setup_assistant.gui import launch_gui


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="TalkingSlides Setup Assistant")
    parser.add_argument("--repository", type=Path)
    parser.add_argument("--smoke", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    smoke = args.smoke
    if smoke and sys.platform.startswith("linux"):
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    raise SystemExit(launch_gui(args.repository, smoke=smoke))
