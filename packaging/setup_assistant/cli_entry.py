import sys
from pathlib import Path

if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.setup_assistant.cli import main


if __name__ == "__main__":
    # Redirected Windows output can use a legacy console code page.
    # Escape unsupported characters so a completed command can still report its result.
    sys.stdout.reconfigure(errors="backslashreplace")
    sys.stderr.reconfigure(errors="backslashreplace")
    raise SystemExit(main())
