#!/usr/bin/env python3
"""Write the API schema to a file without starting a server: uv run python scripts/export_openapi.py out.json."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from main import app

if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(app.openapi()), encoding="utf-8")
