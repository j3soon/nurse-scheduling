"""Focused scheduler tests for error/status branches."""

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

import os
import sys
import textwrap
from pathlib import Path

import pytest

# Add the project root to the Python path so imports work when running directly.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from nurse_scheduling import scheduler
from nurse_scheduling.solver_interface import SchedulePhaseProgress, SolverProgress, SolverStatus

TEST_DIR = Path(__file__).parent / "testcases" / "basics"
VALID_YAML_PATH = TEST_DIR / "01_1nurse_1shift_1day.yaml"


def _load_valid_yaml_bytes() -> bytes:
    return VALID_YAML_PATH.read_bytes()


def test_scheduler_rejects_unsupported_api_version():
    content = _load_valid_yaml_bytes().replace(b"apiVersion: alpha", b"apiVersion: beta")

    with pytest.raises(ValueError, match="Unsupported API version"):
        scheduler.schedule(content)


def test_scheduler_rejects_unsupported_solver_selector():
    content = _load_valid_yaml_bytes()

    with pytest.raises(ValueError, match="Unsupported solver configuration"):
        scheduler.schedule(content, solver="invalid/backend")


def test_scheduler_rejects_normalized_selector_without_backend(monkeypatch):
    content = _load_valid_yaml_bytes()
    unsupported = scheduler.SolverSelector(
        backend="unsupported",
        api=None,
        engine="unsupported",
        normalized="unsupported",
    )
    monkeypatch.setattr(scheduler, "normalize_solver_selector", lambda _solver: unsupported)

    with pytest.raises(ValueError, match="Unsupported solver configuration"):
        scheduler.schedule(content, solver="unsupported")


@pytest.mark.parametrize(
    ("raw_selector", "normalized", "api", "engine"),
    [
        ("ortools/cp-sat", "ortools/cp-sat", "cp-sat", "cp-sat"),
        ("ortools/mpsolver/cbc", "ortools/mpsolver/cbc", "mpsolver", "cbc"),
        ("ortools/mpsolver/scip", "ortools/mpsolver/scip", "mpsolver", "scip"),
        ("ortools/mpsolver/cp-sat", "ortools/mpsolver/cp-sat", "mpsolver", "cp-sat"),
        ("ortools/mpsolver/bop", "ortools/mpsolver/bop", "mpsolver", "bop"),
        ("ortools/mathopt/gscip", "ortools/mathopt/gscip", "mathopt", "gscip"),
        ("ortools/mathopt/cp-sat", "ortools/mathopt/cp-sat", "mathopt", "cp-sat"),
        ("ortools/mathopt/highs", "ortools/mathopt/highs", "mathopt", "highs"),
        ("pulp/cbc", "pulp/cbc", None, "cbc"),
        ("pulp/cuopt", "pulp/cuopt", None, "cuopt"),
        ("pulp/glpk", "pulp/glpk", None, "glpk"),
        ("pulp/highs", "pulp/highs", None, "highs"),
        ("pulp/scip", "pulp/scip", None, "scip"),
    ],
)
def test_normalize_solver_selector(raw_selector, normalized, api, engine):
    selector = scheduler.normalize_solver_selector(raw_selector)

    assert selector.normalized == normalized
    assert selector.api == api
    assert selector.engine == engine


@pytest.mark.parametrize(
    "raw_selector",
    [
        "ortools/cbc",
        "ortools/scip",
        "ortools/sat",
        "ortools/bop",
        "ortools/mpsolver/glop",
        "ortools/mathopt/glop",
        "ortools/mathopt/gurobi",
        "ortools/native/cp-sat",
    ],
)
def test_normalize_solver_selector_rejects_unsupported_hierarchies(raw_selector):
    with pytest.raises(ValueError):
        scheduler.normalize_solver_selector(raw_selector)


def test_scheduler_rejects_invalid_avoid_solution_value():
    content = _load_valid_yaml_bytes()
    avoid_solution = {(0, 0, 0): 2}

    with pytest.raises(ValueError, match="Invalid value: 2"):
        scheduler.schedule(content, avoid_solution=avoid_solution)


def test_scheduler_forces_complete_solution():
    content = _load_valid_yaml_bytes()

    result = scheduler.schedule(content, forced_solution={(0, 0, 0): 1})

    assert result.solution == {(0, 0, 0): 1}
    assert result.score == 0
    assert result.solver_status == "OPTIMAL"


@pytest.mark.parametrize(
    ("forced_solution", "expected_message"),
    [
        ({}, "1 missing and 0 unexpected"),
        ({(0, 0, 0): 1, (1, 0, 0): 0}, "0 missing and 1 unexpected"),
        ({(0, 0, 0): 2}, "Invalid forced solution value: 2"),
    ],
)
def test_scheduler_rejects_invalid_forced_solution(forced_solution, expected_message):
    content = _load_valid_yaml_bytes()

    with pytest.raises(ValueError, match=expected_message):
        scheduler.schedule(content, forced_solution=forced_solution)


@pytest.mark.parametrize(
    ("stale_reference_yaml", "expected_message"),
    [
        (b"person: stale_nurse\n    date: 2025-01-01\n    shiftType: D", "Unknown person ID: stale_nurse"),
        (b"person: n1\n    date: 2025-01-02\n    shiftType: D", "out of the range of start date and end date"),
        (b"person: n1\n    date: 2025-01-01\n    shiftType: stale_shift", "Unknown shift type ID: stale_shift"),
    ],
)
def test_scheduler_rejects_stale_preference_references_before_solving(stale_reference_yaml, expected_message):
    content = (
        b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift request
    """
        + stale_reference_yaml
        + b"""
    weight: 1
"""
    )

    with pytest.raises(ValueError, match=expected_message):
        scheduler.schedule(content)


def test_scheduler_feasible_status_and_date_group_member_parsing(monkeypatch):
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-02
  groups:
    - id: first_day
      members: ["2025-01-01"]
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
"""

    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve", lambda *args, **kwargs: SolverStatus.FEASIBLE
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name", lambda *args, **kwargs: "FEASIBLE"
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_statistics", lambda *args, **kwargs: {}
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_objective_value", lambda *args, **kwargs: 0
    )

    def fake_get_value(_self, var):
        name = var.Name() if hasattr(var, "Name") else ""
        return 1 if name.startswith("off_") else 0

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_value", fake_get_value)

    df, solution, score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert isinstance(solution, dict)
    assert score == 0
    assert status_name == "FEASIBLE"


def test_scheduler_shift_type_requirement_nested_group_counts_across_shift_types():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [[D, E]]
    requiredNumPeople: 1
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] + solution[(0, 1, 0)] == 1


def test_scheduler_shift_type_requirement_coefficient_scales_effective_people():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    shiftTypeCoefficients:
      - [D, 2]
    requiredNumPeople: 2
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] == 1


def test_scheduler_shift_type_requirement_coefficient_scales_aggregate_group():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [[D, E]]
    shiftTypeCoefficients:
      - [D, 2]
    requiredNumPeople: 2
  - type: shift request
    person: n1
    date: 2025-01-01
    shiftType: E
    weight: 100
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] == 1
    assert solution[(0, 1, 0)] == 0


def test_scheduler_shift_type_requirement_coefficient_can_reference_selected_group_member():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
  groups:
    - id: Work
      members: [D, E]
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: Work
    shiftTypeCoefficients:
      - [D, 2]
    requiredNumPeople: 2
  - type: shift request
    person: n1
    date: 2025-01-01
    shiftType: E
    weight: 100
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] == 1
    assert solution[(0, 1, 0)] == 0


def test_scheduler_shift_type_requirement_flat_list_keeps_independent_counts():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [D, E]
    requiredNumPeople: 1
"""

    df, solution, score, status_name, cell_export_info = scheduler.schedule(content)

    assert (df, solution, score, cell_export_info) == (None, None, None, None)
    assert status_name == "INFEASIBLE"


def test_scheduler_shift_type_requirement_nested_group_id_counts_across_members():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
  groups:
    - id: DayOrEvening
      members: [D, E]
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [[DayOrEvening]]
    requiredNumPeople: 1
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] + solution[(0, 1, 0)] == 1


def test_scheduler_shift_type_requirement_scalar_group_counts_across_members():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
  groups:
    - id: DayOrEvening
      members: [D, E]
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: DayOrEvening
    requiredNumPeople: 1
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] + solution[(0, 1, 0)] == 1


def test_scheduler_shift_type_requirement_flat_group_list_counts_across_members():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
  groups:
    - id: DayOrEvening
      members: [D, E]
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [DayOrEvening]
    requiredNumPeople: 1
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] + solution[(0, 1, 0)] == 1


def test_scheduler_shift_type_requirement_qualified_people_applies_to_aggregate_group():
    content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
    - id: n2
shiftTypes:
  items:
    - id: D
    - id: E
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [[D, E]]
    requiredNumPeople: 1
    qualifiedPeople: n1
  - type: shift request
    person: n2
    date: 2025-01-01
    shiftType: [D, E]
    weight: 100
"""

    df, solution, _score, status_name, _cell_export_info = scheduler.schedule(content)

    assert df is not None
    assert status_name in {"FEASIBLE", "OPTIMAL"}
    assert solution[(0, 0, 0)] + solution[(0, 1, 0)] == 1
    assert solution[(0, 0, 1)] == 0
    assert solution[(0, 1, 1)] == 0


def test_scheduler_model_build_stats_callback_reports_build_steps(monkeypatch):
    content = _load_valid_yaml_bytes()
    events = []

    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve", lambda *args, **kwargs: SolverStatus.FEASIBLE
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name", lambda *args, **kwargs: "FEASIBLE"
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_statistics", lambda *args, **kwargs: {}
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_objective_value", lambda *args, **kwargs: 0
    )

    def fake_get_value(_self, var):
        name = var.Name() if hasattr(var, "Name") else ""
        return 1 if name.startswith("off_") else 0

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_value", fake_get_value)

    _df, _solution, _score, status_name, _cell_export_info = scheduler.schedule(
        content,
        model_build_stats_callback=events.append,
    )

    assert status_name == "FEASIBLE"
    assert [event.step for event in events[:2]] == [
        "create_shift_variables",
        "create_off_variables",
    ]
    assert [event.step for event in events[2:]] == ["add_preference", "add_preference"]
    assert [event.preferenceType for event in events[2:]] == [
        "at most one shift per day",
        "shift type requirement",
    ]
    assert events[0].variablesAdded == 1
    assert events[1].variablesAdded == 1
    assert events[1].constraintsAdded == 1
    assert events[2].constraintsAdded == 0
    assert events[-1].totalVariables >= events[-1].variablesAdded
    assert isinstance(events[-1].to_dict(), dict)


def test_scheduler_bounds_preferred_staffing_shortfall_by_the_hard_minimum(monkeypatch):
    def inspect_model(self, **kwargs):
        shortfall = self.variables["pref_1_d_0_g_0_diff"]
        assert (shortfall.lowBound, shortfall.upBound) == (0, 1)
        return SolverStatus.UNKNOWN

    monkeypatch.setattr("nurse_scheduling.solver_pulp_cbc.PuLPSolver.solve", inspect_model)
    content = _load_valid_yaml_bytes().replace(
        b"requiredNumPeople: 1", b"requiredNumPeople: 1\n    preferredNumPeople: 2\n    weight: -1"
    )
    scheduler.schedule(content, solver="pulp/cbc")


def test_scheduler_passes_progress_callback_without_creating_solution_callback(monkeypatch):
    content = _load_valid_yaml_bytes()
    seen = {}

    def fake_solve(
        _self,
        timeout=None,
        deterministic=False,
        solution_callback=None,
        progress_callback=None,
        should_stop=None,
    ):
        seen["solution_callback"] = solution_callback
        seen["progress_callback"] = progress_callback
        seen["should_stop"] = should_stop
        return SolverStatus.FEASIBLE

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve", fake_solve)
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name", lambda *args, **kwargs: "FEASIBLE"
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_statistics", lambda *args, **kwargs: {}
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_objective_value", lambda *args, **kwargs: 0
    )

    def fake_get_value(_self, var):
        name = var.Name() if hasattr(var, "Name") else ""
        return 1 if name.startswith("off_") else 0

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_value", fake_get_value)

    scheduler.schedule(content, progress_callback=lambda _payload: None)

    assert seen["solution_callback"] is None
    assert seen["progress_callback"] is not None


def test_scheduler_emits_phase_progress_events():
    events = []

    _df, _solution, score, status_name, _cell_export_info = scheduler.schedule(
        _load_valid_yaml_bytes(),
        progress_callback=events.append,
    )

    assert score == 0
    assert status_name == "OPTIMAL"
    phase_codes = [event.code for event in events if isinstance(event, SchedulePhaseProgress)]
    assert phase_codes == [
        "loading_scenario",
        "parsing_data",
        "initializing_solver",
        "creating_shift_variables",
        "creating_off_variables",
        "adding_preferences",
        "solving",
        "exporting",
    ]


def test_scheduler_ortools_progress_includes_solution_index():
    events = []

    _df, _solution, _score, status_name, _cell_export_info = scheduler.schedule(
        (TEST_DIR / "01_1nurse_1shift_1day_all_prefs.yaml").read_bytes(),
        progress_callback=events.append,
    )

    assert status_name == "OPTIMAL"
    solver_events = [event for event in events if isinstance(event, SolverProgress)]
    assert solver_events
    assert all(event.source == "ortools/cp-sat:solution-callback" for event in solver_events)
    assert all(event.df is None for event in solver_events)
    assert all(event.cell_export_info is None for event in solver_events)
    assert all(isinstance(event.solutionIndex, int) for event in solver_events)


@pytest.mark.parametrize(
    ("solver", "solver_class", "line", "source", "score"),
    [
        (
            "pulp/cuopt",
            "solver_pulp_cuopt.PuLPCuOptSolver",
            "S                             +4.478446e+12     +4.478447e+12      0.00%    104.00",
            "subproblem",
            4_478_446_000_000,
        ),
        (
            "pulp/cbc",
            "solver_pulp_cbc.PuLPSolver",
            "Cbc0012I Integer solution of -21 found by feasibility pump after 0 iterations and 0 nodes (0.00 seconds)",
            "integer-solution",
            21,
        ),
    ],
    ids=["cuopt", "cbc"],
)
def test_scheduler_prettify_forwards_pulp_log_score_before_assignment(
    monkeypatch, solver, solver_class, line, source, score
):
    events = []

    def fake_solve(self, *, progress_callback, **kwargs):
        payload = self._parse_solver_log_progress(line, start_time=0)
        assert payload is not None
        progress_callback(payload)
        return SolverStatus.UNKNOWN

    monkeypatch.setattr(f"nurse_scheduling.{solver_class}.solve", fake_solve)
    result = scheduler.schedule(
        _load_valid_yaml_bytes(),
        solver=solver,
        prettify=True,
        progress_callback=events.append,
    )

    assert result.solver_status == "UNKNOWN"
    [event] = [event for event in events if isinstance(event, SolverProgress)]
    assert event.source == f"{solver}:solver-log:{source}"
    assert event.currentBestScore == score
    assert event.df is None
    assert event.cell_export_info is None


def test_tagged_prettified_progress_reports_one_note_per_unmet_request_cell():
    events = []
    content = b"""
apiVersion: alpha
appVersion: v0.2.0
dates:
  range: {startDate: 2026-12-01, endDate: 2026-12-01}
people:
  items: [{id: P1}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: D, requiredNumPeople: 1}
  - {type: shift request, person: P1, date: "01", shiftType: OFF, weight: 5}
  - {type: shift request, person: P1, date: "01", shiftType: D, weight: -10}
export:
  formatting:
    - type: cell
      appendText: ' [X]'
      note: {text: 'Weight of unmet single-style request: {totalAbsWeight}'}
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL, OFF]
      when:
        preference: {types: [shift request], requestShape: [person-item-to-date-item], satisfied: false}
"""
    scheduler.schedule(content, prettify=True, progress_callback=events.append)
    progress = [event.to_dict() for event in events if isinstance(event, SolverProgress)]
    assert progress
    assert all(event.get("commentCount") == 1 for event in progress)


@pytest.mark.parametrize("prettify", [True, False], ids=["styled", "plain"])
def test_scheduler_ortools_progress_includes_export_info_and_alerts(prettify):
    events = []
    yaml_content = textwrap.dedent(
        """
        apiVersion: alpha
        dates:
          range:
            startDate: 2023-08-18
            endDate: 2023-08-18
        people:
          items:
            - id: n1
        shiftTypes:
          items:
            - id: D
        preferences:
          - type: at most one shift per day
          - type: shift type requirement
            shiftType: D
            requiredNumPeople: 1
          - type: shift request
            person: n1
            date: "2023-08-18"
            shiftType: D
            weight: -10
        export:
          formatting:
            - type: cell
              people: [ALL]
              dates: [ALL]
              shiftTypes: [ALL, OFF]
              when:
                - type: shiftRequest
                  weightRange: [-.inf, .inf]
              bold: true
            - type: cell
              people: [ALL]
              dates: [ALL]
              shiftTypes: [ALL, OFF]
              when:
                - type: shiftRequest
                  status: unmet
              alert: true
        """
    ).encode()

    _df, _solution, _score, status_name, cell_export_info = scheduler.schedule(
        yaml_content,
        prettify=prettify,
        progress_callback=events.append,
    )

    assert status_name == "OPTIMAL"
    # The required D shift leaves the request to avoid D unmet.
    assert len(cell_export_info["alerts"]) == 1
    solver_events = [event for event in events if isinstance(event, SolverProgress)]
    assert solver_events
    assert all(event.alertCount == 1 for event in solver_events)
    if not prettify:
        assert all(event.df is None for event in solver_events)
        return
    assert all(event.df is not None for event in solver_events)
    assert all(event.cell_export_info is not None for event in solver_events)
    assert all("comments" not in event.cell_export_info for event in solver_events)
    assert all(len(event.cell_export_info["request_review"]) == 1 for event in solver_events)


def test_scheduler_unknown_status_returns_typed_no_result(monkeypatch):
    content = _load_valid_yaml_bytes()

    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve",
        lambda *args, **kwargs: SolverStatus.UNKNOWN,
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name",
        lambda *args, **kwargs: SolverStatus.UNKNOWN.value,
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_statistics",
        lambda *args, **kwargs: {"branches": 0, "conflicts": 0, "wall_time": 0.0},
    )

    result = scheduler.schedule(content)

    assert result == scheduler.ScheduleResult(None, None, None, "UNKNOWN", None)


def test_scheduler_rejects_unexpected_status(monkeypatch):
    content = _load_valid_yaml_bytes()

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve", lambda *args, **kwargs: "MYSTERY")
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name", lambda *args, **kwargs: "MYSTERY"
    )

    with pytest.raises(ValueError, match="Unexpected solver status: MYSTERY"):
        scheduler.schedule(content)


@pytest.mark.parametrize("status", [SolverStatus.INFEASIBLE, SolverStatus.MODEL_INVALID])
def test_scheduler_returns_none_tuple_for_non_solution_status(monkeypatch, status):
    content = _load_valid_yaml_bytes()

    monkeypatch.setattr("nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.solve", lambda *args, **kwargs: status)
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_status_name", lambda *args, **kwargs: status.value
    )
    monkeypatch.setattr(
        "nurse_scheduling.solver_ortools_cp_sat.ORToolsSolver.get_statistics",
        lambda *args, **kwargs: {"branches": 0, "conflicts": 0, "wall_time": 0.0},
    )

    df, solution, score, status_name, cell_export_info = scheduler.schedule(content)

    assert df is None
    assert solution is None
    assert score is None
    assert status_name == status.value
    assert cell_export_info is None


@pytest.mark.parametrize(
    ("description", "person_id", "person_ref"),
    [
        # `Person.id` and a preference's `person` both accept `int | str`, so a
        # definition and a reference to it need not agree on YAML quoting.
        ("numeric definition, quoted reference", "0", "'0'"),
        ("quoted definition, numeric reference", "'0'", "0"),
        ("numeric definition and reference", "0", "0"),
        ("quoted definition and reference", "'0'", "'0'"),
    ],
)
def test_scheduler_matches_person_ids_regardless_of_yaml_quoting(description, person_id, person_ref):
    content = textwrap.dedent(f"""\
        apiVersion: alpha
        dates:
          range:
            startDate: 2023-08-18
            endDate: 2023-08-18
        people:
          items:
            - id: {person_id}
          groups:
            - id: Team
              members: [{person_ref}]
        shiftTypes:
          items:
            - id: D
        preferences:
          - type: at most one shift per day
          - type: shift type requirement
            shiftType: D
            requiredNumPeople: 1
            qualifiedPeople: {person_ref}
          - type: shift request
            person: {person_ref}
            date: 18
            shiftType: D
            weight: 1
    """).encode("utf-8")

    result = scheduler.schedule(content)

    assert result.solver_status == "OPTIMAL", description


def test_scheduler_matches_numeric_shift_type_ids_referenced_as_strings():
    # `ShiftType.id` accepts `int | str` while preferences reference shift types
    # as strings only, so a numeric definition is always referenced quoted.
    content = textwrap.dedent("""\
        apiVersion: alpha
        dates:
          range:
            startDate: 2023-08-18
            endDate: 2023-08-18
        people:
          items:
            - id: Person 1
        shiftTypes:
          items:
            - id: 1
          groups:
            - id: Day
              members: ['1']
        preferences:
          - type: at most one shift per day
          - type: shift type requirement
            shiftType: '1'
            requiredNumPeople: 1
    """).encode("utf-8")

    result = scheduler.schedule(content)

    assert result.solver_status == "OPTIMAL"
