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

from pathlib import Path

import pytest
import yaml

from nurse_scheduling.export_defaults import generate_export_defaults

# The frontend test web-frontend/src/hooks/exportDefaults.test.ts reads the same cases.
CASES = yaml.safe_load((Path(__file__).parent / "export_defaults_cases.yaml").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=lambda case: ",".join(case["shiftTypeIds"]) or "no shift types")
def test_generated_defaults_match_the_cases_that_the_frontend_shares(case):
    assert (
        generate_export_defaults(
            case["shiftTypeIds"],
            case["shiftGroupIds"],
            set(case["dateGroups"]),
            date_header_fills=case["dateHeaderFills"],
        )
        == case["expected"]
    )
