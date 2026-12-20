"""Tests for the opt-in real-world scheduling smoke-test helper."""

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

import yaml

from nurse_scheduling.solver_interface import SolverProgress
from tests.real import schedule_real_helper


def test_critical_request_alert_rules_keep_the_default_formatting():
    spec = yaml.safe_load(schedule_real_helper.add_critical_request_alert_rules(b"apiVersion: alpha\n"))
    assert spec["export"]["formatting"][0] == {"type": "defaults"}
    assert [rule["alert"] for rule in spec["export"]["formatting"][1:]] == [True, True]


def test_ortools_real_smoke_test_stops_after_progress_has_no_critical_alerts(monkeypatch):
    seen = {}
    monotonic_time = 100.0
    final_export_info = {"alerts": [{"weight": -5, "rule": "Unmet primary shift"}]}

    def fake_monotonic():
        return monotonic_time

    def fake_schedule(file_content, **kwargs):
        nonlocal monotonic_time
        seen.update(kwargs, file_content=file_content)
        kwargs["progress_callback"](SolverProgress("test", 0, 0.5))
        assert not kwargs["should_stop"]()

        critical = {"alerts": [{"weight": schedule_real_helper.CRITICAL_REQUEST_WEIGHT}]}
        kwargs["progress_callback"](SolverProgress("test", 1, 1.0, alertCount=1, cell_export_info=critical))
        assert not kwargs["should_stop"]()

        # Other alerts can remain once the critical requests have been met.
        kwargs["progress_callback"](SolverProgress("test", 2, 2.0, alertCount=1, cell_export_info=final_export_info))
        assert not kwargs["should_stop"]()
        monotonic_time += schedule_real_helper.ZERO_ALERTS_STABILITY_SECONDS
        assert kwargs["should_stop"]()
        return object(), {(0, 0, 0): 1}, 2, "FEASIBLE", final_export_info

    monkeypatch.setattr(schedule_real_helper.nurse_scheduling, "schedule", fake_schedule)
    monkeypatch.setattr(schedule_real_helper.time, "monotonic", fake_monotonic)
    monkeypatch.setattr(schedule_real_helper, "EXPECTED_SOLUTION_SIZE", 1)

    schedule_real_helper.run_real_schedule_smoke_test("ortools/cp-sat")

    assert seen["timeout"] == schedule_real_helper.SEARCH_TIMEOUT_SECONDS
    assert seen["prettify"] is True
    assert b"alert: true" in seen["file_content"]
