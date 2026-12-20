"""Replay a real assignment and verify its exact objective score."""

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

import pytest

import nurse_scheduling

from .assignment_fixture import read_assignment_fixture
from .schedule_real_helper import (
    EXPECTED_SOLUTION_SIZE,
    REAL_TESTCASE,
    add_critical_request_alert_rules,
    critical_request_alerts,
)

ASSIGNMENT_FIXTURES = sorted(REAL_TESTCASE.parent.glob(f"{REAL_TESTCASE.stem}.assignment-*.csv"))
if not ASSIGNMENT_FIXTURES:
    raise FileNotFoundError(f"No assignment CSV fixtures found for {REAL_TESTCASE.name}")
REPLAY_TIMEOUT_SECONDS = 60


@pytest.mark.parametrize(
    "assignment_fixture",
    ASSIGNMENT_FIXTURES,
    ids=lambda path: path.stem.rpartition("assignment-")[2],
)
def test_real_schedule_assignment_has_expected_score(assignment_fixture):
    file_content = REAL_TESTCASE.read_bytes()
    forced_solution, expected_score = read_assignment_fixture(assignment_fixture, file_content)

    result = nurse_scheduling.schedule(
        add_critical_request_alert_rules(file_content),
        forced_solution=forced_solution,
        solver="ortools/cp-sat",
        prettify=True,
        timeout=REPLAY_TIMEOUT_SECONDS,
    )

    assert result.solver_status == "OPTIMAL"
    assert result.dataframe is not None
    assert len(result.solution) == EXPECTED_SOLUTION_SIZE
    assert result.solution == forced_solution
    assert result.score == expected_score
    assert critical_request_alerts(result.cell_export_info) == []
    primary_alerts = [
        alert for alert in result.cell_export_info["alerts"] if alert.get("rule") == "Unmet primary shift"
    ]
    assert primary_alerts
    assert not any(alert["person"] == "P1" and alert["date"] == "2025-11-08" for alert in primary_alerts)
    count_alerts = [alert for alert in result.cell_export_info["alerts"] if "header" in alert]
    assert count_alerts
    assert all(alert["type"] == "shiftCount" for alert in count_alerts)
    assert {(alert["header"], alert["target"]) for alert in count_alerts} == {("OFF (Total)", 9), ("OFF (FREEDAY)", 3)}
    assert all(alert["actual"] < alert["target"] for alert in count_alerts)
    # D Count compares with 13 + 3 staff on a FREEDAY and 14 + 3 on a WORKDAY. E Count and N Count use 13 + 3.
    count_targets = {
        style.count_comparison for style in result.cell_export_info["conditional_styles"] if style.count_comparison
    }
    assert count_targets == {("<", 3), ("<", 9), ("<", 16), ("<", 17)}
