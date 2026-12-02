"""Production and the backend's own default keep essays inputs for the same 30 days.

The backend reads ESSAYS_INPUT_RETENTION_DAYS and falls back to 30
(``backend/src/services/essaysService.ts``). Production sets the variable in
``docker-compose.production.yml`` with the same default, so the window is
visible where operators look and cannot drift from the code's value without
this test failing. The window applies after every run; KEEP_INPUT.json
keeps an input past it.
"""
from pathlib import Path

import pytest


def test_compose_and_backend_agree_on_30_days():
    root = next((d for d in Path(__file__).resolve().parents if (d / ".git").exists()), None)
    if root is None:
        pytest.skip("not a repository checkout")
    assert "- ESSAYS_INPUT_RETENTION_DAYS=${ESSAYS_INPUT_RETENTION_DAYS:-30}" in (
        root / "docker-compose.production.yml"
    ).read_text()
    assert "process.env.ESSAYS_INPUT_RETENTION_DAYS ?? '30'" in (
        root / "backend/src/services/essaysService.ts"
    ).read_text()
