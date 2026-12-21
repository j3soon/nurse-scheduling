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
    PINNED_SHIFT_FILL_COLORS,
    PINNED_SHIFT_REQUEST_FILL_COLORS,
    SHIFT_FILL_COLORS,
    SHIFT_REQUEST_FILL_COLORS,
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
            role_values=case.get("roleValues"),
        )
        == expected
    )


def test_ward_template_fills_pin_standard_shifts_and_cycle_general_palette():
    custom_ids = [f"S{index}" for index in range(1, len(SHIFT_FILL_COLORS) + 2)]
    shift_type_ids = ["P", "D", "D+", "X", "B", "L", *custom_ids, "E", "N", "A", "K"]
    values = {"OFF": ["O"], "P": ["P"], "D": ["D"], "D+": ["D"], "X": ["O"], "B": [""], "L": ["L" * 256]}
    values.update({shift_id: [shift_id] for shift_id in [*custom_ids, "E", "N", "A", "K"]})
    defaults = generate_export_defaults(
        shift_type_ids, [], set(), display_values_by_id=values, template=NURSE_WARD_COMPACT
    )
    fills = [rule for rule in defaults["formatting"] if "displayValues" in rule]
    unmet = {
        rule["description"]: rule["backgroundColor"]
        for rule in defaults["formatting"]
        if str(rule.get("description", "")).startswith("Unmet request for ")
    }
    # Pinned shifts keep their fixed fills regardless of position and do not consume general palette slots.
    # Unpinned values cycle through the 15-color general palette instead of stopping.
    expected_custom = [
        ([label], SHIFT_FILL_COLORS[index % len(SHIFT_FILL_COLORS)]) for index, label in enumerate(["P", *custom_ids])
    ]
    assert [(rule["displayValues"], rule["backgroundColor"]) for rule in fills] == [
        expected_custom[0],
        (["D"], PINNED_SHIFT_FILL_COLORS["D"]),
        *expected_custom[1:],
        (["E"], PINNED_SHIFT_FILL_COLORS["E"]),
        (["N"], PINNED_SHIFT_FILL_COLORS["N"]),
        (["A"], PINNED_SHIFT_FILL_COLORS["A"]),
        (["K"], PINNED_SHIFT_FILL_COLORS["K"]),
        (["O"], "#fafafa"),
    ]
    assert unmet["Unmet request for K"] == PINNED_SHIFT_REQUEST_FILL_COLORS["K"]
    assert unmet[f"Unmet request for {custom_ids[-1]}"] == SHIFT_REQUEST_FILL_COLORS[1]
    assert defaults["formatting"][: len(fills)] == fills
    assert not any(
        "displayValues" in rule for rule in generate_export_defaults(shift_type_ids, [], set())["formatting"]
    )


@pytest.mark.parametrize(
    "role_values",
    [["Nurse", "Senior", "Agency"], ["Senior", "Student"], ["Student"], [], None],
)
def test_ward_template_uses_fixed_staff_roles_when_the_role_column_exists(role_values):
    rows = generate_export_defaults(["D"], ["Day"], set(), template=NURSE_WARD_COMPACT, role_values=role_values)
    d_count = next(row for row in rows["extraRows"] if row.get("header") == "D Count")
    assert d_count.get("countColumnValues") == (
        None if role_values is None else {"header": "Role", "values": ["Nurse", "Senior", "Admin", "Head Nurse"]}
    )
