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

# This file is mostly AI generated.

from pathlib import Path

import pytest
import yaml
from pydantic import ValidationError

from nurse_scheduling.ai.validation import frontend_schedule_spec_issues
from nurse_scheduling.loader import load_schedule_spec

# web-frontend/src/hooks/exportImportCases.test.ts reads the same cases for the browser importer.
CASES = yaml.safe_load((Path(__file__).parent / "export_import_cases.yaml").read_text(encoding="utf-8"))


def _schedule_spec(case: dict) -> bytes:
    export = {**CASES["baseExport"], **case["export"]}
    return yaml.safe_dump({**CASES["baseScheduleSpec"], "export": export}).encode()


@pytest.mark.parametrize("case", [case for case in CASES["cases"] if case["accepted"]], ids=lambda case: case["name"])
def test_ai_assistant_validator_accepts_the_case(case):
    assert frontend_schedule_spec_issues(_schedule_spec(case).decode(), 10**6) == ()


@pytest.mark.parametrize(
    "case", [case for case in CASES["cases"] if not case["accepted"]], ids=lambda case: case["name"]
)
def test_backend_rejects_the_case(case):
    with pytest.raises((ValidationError, ValueError)):
        load_schedule_spec(_schedule_spec(case))
