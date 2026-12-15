"""Tests for public solver interface helper payloads."""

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

from nurse_scheduling.solver_interface import (
    SchedulePhaseProgress,
    SolverProgress,
    assert_int_score,
    serialize_solver_progress,
    validate_square_constant,
)


def test_solver_progress_to_dict_uses_wire_payload_shape():
    payload = SolverProgress(source="solver", currentBestScore=12, elapsedSeconds=1.5, solutionIndex=2)

    assert payload.to_dict() == {
        "source": "solver",
        "currentBestScore": 12,
        "elapsedSeconds": 1.5,
        "solutionIndex": 2,
        "alertCount": None,
    }


def test_solver_progress_reports_the_alert_count():
    payload = SolverProgress(source="solver", currentBestScore=12, elapsedSeconds=1.5, alertCount=3)

    assert serialize_solver_progress(payload)["alertCount"] == 3


def test_schedule_phase_progress_to_dict_uses_wire_payload_shape():
    payload = SchedulePhaseProgress(
        source="scheduler",
        code="create-model",
        message="Creating model",
        elapsedSeconds=0.25,
    )

    assert payload.to_dict() == {
        "source": "scheduler",
        "code": "create-model",
        "message": "Creating model",
        "elapsedSeconds": 0.25,
    }


def test_assert_int_score_accepts_near_integral_values():
    assert assert_int_score("4.0000001", label="objective", integer_tolerance=1e-5) == 4


def test_assert_int_score_rejects_fractional_values():
    with pytest.raises(AssertionError, match="objective should be an integer"):
        assert_int_score(4.25, label="objective")


def test_validate_square_constant_preserves_large_integer_exactness():
    value = 2**53 + 1

    assert validate_square_constant(value, (value, value)) == value


def test_validate_square_constant_accepts_integral_float():
    assert validate_square_constant(3.0, (0, 4)) == 3


def test_validate_square_constant_rejects_oversized_out_of_range_integer():
    with pytest.raises(ValueError, match="outside declared range"):
        validate_square_constant(10**1000, (0, 10))
