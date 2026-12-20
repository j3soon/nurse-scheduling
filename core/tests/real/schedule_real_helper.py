"""Shared helpers for opt-in real-world scheduling smoke tests."""

# This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
#
# Copyright (C) 2023-2026 Johnson Sun
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as
# published by the Free Software Foundation, either version 3 of the
# License, or (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# This test is mostly AI generated.

import time
from io import BytesIO
from pathlib import Path

from ruamel.yaml import YAML

import nurse_scheduling
from nurse_scheduling.solver_interface import SolverProgress

REAL_TESTCASE = Path(__file__).parents[1] / "testcases" / "real" / "large-ward-with-87-people-2025-11.yaml"
SMOKE_TEST_TIMEOUT_SECONDS = 300
SEARCH_TIMEOUT_SECONDS = 1200
ZERO_ALERTS_STABILITY_SECONDS = 60
EXPECTED_SOLUTION_SIZE = 30 * 11 * 87
CRITICAL_REQUEST_WEIGHT = 11_000_000_000
CRITICAL_REQUEST_ALERT_RULES = [
    {
        "type": "cell",
        "description": "Critical request",
        "people": ["ALL"],
        "dates": ["ALL"],
        "shiftTypes": ["ALL", "OFF"],
        "when": [{"type": "shiftRequest", "status": "unmet", "weightRange": weight_range}],
        "alert": True,
    }
    for weight_range in ([float("-inf"), -CRITICAL_REQUEST_WEIGHT], [CRITICAL_REQUEST_WEIGHT, float("inf")])
]


def add_critical_request_alert_rules(file_content: bytes) -> bytes:
    """Alert on every unmet request of critical weight, and keep the other formatting."""
    yaml = YAML(typ="safe")
    scenario = yaml.load(file_content)
    formatting = scenario.setdefault("export", {}).setdefault("formatting", [{"type": "defaults"}])
    formatting.extend(CRITICAL_REQUEST_ALERT_RULES)
    output = BytesIO()
    yaml.dump(scenario, output)
    return output.getvalue()


def critical_request_alerts(cell_export_info):
    return [alert for alert in cell_export_info["alerts"] if abs(alert.get("weight", 0)) >= CRITICAL_REQUEST_WEIGHT]


def run_real_schedule_smoke_test(solver: str):
    file_content = add_critical_request_alert_rules(REAL_TESTCASE.read_bytes())
    zero_alerts_since = None

    def track_alerts(payload):
        nonlocal zero_alerts_since
        if isinstance(payload, SolverProgress) and payload.cell_export_info is not None:
            if critical_request_alerts(payload.cell_export_info):
                zero_alerts_since = None
            elif zero_alerts_since is None:
                zero_alerts_since = time.monotonic()

    def has_stable_zero_alerts():
        # Handle the CP-SAT incumbent race where critical violations briefly
        # become 0, but the next solution has non-zero violations. Waiting a
        # while lets the zero-alert state become more stable before stopping.
        return zero_alerts_since is not None and time.monotonic() - zero_alerts_since >= ZERO_ALERTS_STABILITY_SECONDS

    supports_progress_stop = solver == "ortools/cp-sat"

    df, solution, score, status, cell_export_info = nurse_scheduling.schedule(
        file_content,
        prettify=True,
        solver=solver,
        timeout=SEARCH_TIMEOUT_SECONDS if supports_progress_stop else SMOKE_TEST_TIMEOUT_SECONDS,
        progress_callback=track_alerts if supports_progress_stop else None,
        should_stop=has_stable_zero_alerts if supports_progress_stop else None,
    )

    alerts = critical_request_alerts(cell_export_info)

    assert status in {"FEASIBLE", "OPTIMAL"}
    assert df is not None
    assert solution is not None
    assert len(solution) == EXPECTED_SOLUTION_SIZE
    assert isinstance(score, int)
    assert alerts == [], f"Found {len(alerts)} unmet critical requests: {alerts[:10]}"
