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

from nurse_scheduling.export_defaults import (
    NURSE_WARD_COMPACT,
    generate_default_leading_columns,
    generate_default_shift_display,
    generate_export_defaults,
)

# The frontend test web-frontend/src/hooks/exportDefaults.test.ts reads the same cases.
CASES = yaml.safe_load((Path(__file__).parent / "export_defaults_cases.yaml").read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "case",
    CASES,
    ids=lambda case: f"{case.get('template', 'standard')}:{','.join(case['shiftTypeIds']) or 'no shift types'}",
)
def test_generated_defaults_match_the_cases_that_the_frontend_shares(case):
    template = case.get("template", "standard")
    expected = dict(case["expected"])
    if "shiftDisplay" in expected:
        assert generate_default_shift_display(template, case["shiftTypeIds"], case["shiftGroupIds"]) == expected.pop(
            "shiftDisplay"
        )
    if "leadingColumns" in expected:
        assert generate_default_leading_columns(template, case["peopleGroupIds"]) == expected.pop("leadingColumns")
    assert (
        generate_export_defaults(
            case["shiftTypeIds"],
            case["shiftGroupIds"],
            set(case["dateGroups"]),
            template=template,
            role_values=case.get("roleValues", ()),
        )
        == expected
    )


def test_ward_template_fills_skip_blank_and_long_values_and_stop_after_the_palette():
    shift_type_ids = ["D", "D+", "X", "B", "L", *"PQRSTU"]
    values = {"OFF": ["O"], "D": ["D"], "D+": ["D"], "X": ["O"], "B": [""], "L": ["L" * 256]}
    values.update({shift_id: [shift_id] for shift_id in "PQRSTU"})
    defaults = generate_export_defaults(
        shift_type_ids, [], set(), display_values_by_id=values, template=NURSE_WARD_COMPACT
    )
    fills = [rule for rule in defaults["formatting"] if "displayValues" in rule]
    # D and D+ share one display value. X shows like a day off, and U is past the end of the palette.
    # Days off keep their own gray fill.
    assert [(rule["displayValues"], rule["backgroundColor"]) for rule in fills] == [
        (["D"], "#fef9c3"),
        (["P"], "#ffedd5"),
        (["Q"], "#e0e7ff"),
        (["R"], "#f3e8ff"),
        (["S"], "#fce7f3"),
        (["T"], "#e0f2fe"),
        (["O"], "#fafafa"),
    ]
    assert defaults["formatting"][: len(fills)] == fills
    assert not any(
        "displayValues" in rule for rule in generate_export_defaults(shift_type_ids, [], set())["formatting"]
    )


@pytest.mark.parametrize(
    ("role_values", "staff_roles"),
    [
        (["Nurse", "Senior", "Student"], ["Nurse", "Senior"]),
        # A blank value means that some people show no role, so a count limited to role values would leave them out.
        (["Senior", "Student", ""], None),
        # No value other than Student remains to count.
        (["Student"], None),
        (["Nurse", "Senior"], None),
    ],
)
def test_ward_template_leaves_out_students_only_when_everyone_else_shows_a_role(role_values, staff_roles):
    rows = generate_export_defaults(["D"], ["Day"], set(), template=NURSE_WARD_COMPACT, role_values=role_values)
    d_count = next(row for row in rows["extraRows"] if row.get("header") == "D Count")
    assert d_count.get("countColumnValues") == (
        None if staff_roles is None else {"header": "Role", "values": staff_roles}
    )
    assert ("description" in d_count) == (staff_roles is not None)
