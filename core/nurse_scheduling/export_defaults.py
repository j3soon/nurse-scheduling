"""Generate workbook defaults from the current Schedule Spec.

web-frontend/src/hooks/exportDefaults.ts copies this generator to expand a Defaults entry in the editor.
Update both copies and core/tests/export_defaults_cases.yaml together.
"""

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

from collections.abc import Iterable

STANDARD = "standard"
NURSE_WARD_COMPACT = "nurse-ward-compact"

# The nurse ward template reads these groups when the Schedule Spec has them.
WARD_SHIFT_GROUPS = (("Day", "D"), ("Evening", "E"), ("Night", "N"))
WARD_ROLE_GROUPS = (
    ("Senior Nurses", "Senior"),
    ("Admin People", "Admin"),
    ("Head Nurses", "Head Nurse"),
    ("Students", "Student"),
)
WARD_PRIMARY_SHIFT_GROUPS = (("Day People", "D"), ("Evening People", "E"), ("Night People", "N"))

# Light fills for working shift display values, in shift type order. FREEDAY
# headers use green and History uses pale yellow, so the list avoids green.
SHIFT_FILL_COLORS = ("#fef9c3", "#ffedd5", "#e0e7ff", "#f3e8ff", "#fce7f3", "#e0f2fe")


def default_off_display_value(shift_ids: Iterable[int | str]) -> str:
    """Show days off as O, or as OFF when a shift type or group ID already reads as O."""
    return "OFF" if any(str(shift_id).upper() == "O" for shift_id in shift_ids) else "O"


def generate_default_shift_display(
    template: str, shift_type_ids: list[int | str], shift_group_ids: list[str]
) -> list[dict]:
    """Build the shift display rules that the Defaults entry stands for."""
    if template != NURSE_WARD_COMPACT:
        return [{"shiftTypes": ["OFF"], "displayValue": ""}]
    groups = {str(group) for group in shift_group_ids}
    rules = [{"shiftTypes": [group], "displayValue": value} for group, value in WARD_SHIFT_GROUPS if group in groups]
    off_value = default_off_display_value([*shift_type_ids, *shift_group_ids])
    return [*rules, {"shiftTypes": ["OFF"], "displayValue": off_value}]


def generate_default_leading_columns(template: str, people_group_ids: list[int | str]) -> list[dict]:
    """Build the person columns before the dates that the Defaults entry stands for."""
    if template != NURSE_WARD_COMPACT:
        return [{"type": "person id"}, {"type": "freeze"}, {"type": "history"}]
    groups = {str(group) for group in people_group_ids}
    columns: list[dict] = [{"type": "person id"}, {"type": "freeze"}]
    roles = [{"people": [group], "displayValue": value} for group, value in WARD_ROLE_GROUPS if group in groups]
    if roles:
        # Later rules override earlier ones, so everyone else stays a nurse.
        people_display = [{"people": ["ALL"], "displayValue": "Nurse"}, *roles]
        columns.append({"type": "people display", "header": "Role", "peopleDisplay": people_display})
    primary = [
        {"people": [group], "displayValue": value} for group, value in WARD_PRIMARY_SHIFT_GROUPS if group in groups
    ]
    if primary:
        columns.append({"type": "people display", "header": "Shift", "peopleDisplay": primary})
    return [*columns, {"type": "history", "displayFormat": "compact"}]


def generate_export_defaults(
    shift_type_ids: list[int | str],
    shift_group_ids: list[str],
    date_groups: set[str],
    *,
    display_values_by_id: dict[str, list[str]] | None = None,
    template: str = STANDARD,
) -> dict:
    """Build workbook defaults from the current Schedule Spec entities."""
    if display_values_by_id is None:
        off_rule = generate_default_shift_display(template, shift_type_ids, shift_group_ids)[-1]
        display_values_by_id = {"OFF": [off_rule["displayValue"]]}
    values = display_values_by_id
    off_values = values["OFF"]
    item_labels = list(dict.fromkeys(values.get(str(shift_id), [str(shift_id)])[0] for shift_id in shift_type_ids))
    selector = {"people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["ALL", "OFF"]}
    request = {"requestShape": ["person-item-to-date-item"]}
    formatting: list[dict] = []
    if template == NURSE_WARD_COMPACT:
        # Days off and blank cells keep no fill. Style rules match at most 255 characters.
        fill_labels = [label for label in item_labels if label and label not in off_values and len(label) <= 255]
        formatting = [
            {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "displayValues": [label], "backgroundColor": color}
            for label, color in zip(fill_labels, SHIFT_FILL_COLORS, strict=False)
        ]
    formatting += [
        {
            "type": "cell",
            "bold": True,
            **selector,
            "when": {"shiftRequest": request},
        },
        {
            "type": "cell",
            "fontColor": "#c00000",
            **selector,
            "when": {"shiftRequest": {**request, "status": "unmet"}},
        },
    ]
    if template == NURSE_WARD_COMPACT:
        formatting.append(
            {
                "type": "cell",
                "description": "Unmet primary shift",
                "underline": True,
                **selector,
                "when": {"shiftRequest": {"labels": ["primary shift"], "status": "unmet"}},
            }
        )
    formatting += [
        {"type": "history header", "backgroundColor": "#fefce8"},
        {"type": "history", "people": ["ALL"], "backgroundColor": "#fefce8"},
    ]
    if template == NURSE_WARD_COMPACT:
        # Shift fills cover the roster, so only the FREEDAY headers are filled.
        if "FREEDAY" in date_groups:
            formatting.append({"type": "date header", "dates": ["FREEDAY"], "backgroundColor": "#dcfce7"})
    else:
        # Shade weekends. FREEDAY and WORKDAY, when present, override the weekend rule,
        # so a holiday looks like a day off and a make-up workday looks like a weekday.
        formatting.append({"type": "column", "dates": ["SATURDAY", "SUNDAY"], "backgroundColor": "#dbeafe"})
        if "FREEDAY" in date_groups:
            formatting.append({"type": "column", "dates": ["FREEDAY"], "backgroundColor": "#dcfce7"})
        if "WORKDAY" in date_groups:
            formatting.append({"type": "column", "dates": ["WORKDAY"], "backgroundColor": "none"})
    formatting.append({"type": "column", "dates": ["FRIDAY", "SUNDAY"], "rightBorderColor": "#9ca3af"})
    columns = [
        {
            "type": "count",
            "header": "OFF (Total)",
            "countDisplayValues": off_values,
            "countDates": ["ALL"],
            "rightBorderColor": "#000000",
        }
    ]
    holiday_columns = [
        {"type": "count", "header": f"OFF ({group})", "countDisplayValues": off_values, "countDates": [group]}
        for group in ("WORKDAY", "FREEDAY")
        if group in date_groups
    ]
    if holiday_columns:
        holiday_columns[-1]["rightBorderColor"] = "#000000"
    columns.extend(holiday_columns)
    columns.extend(
        [
            {"type": "count", "header": "OFF (Weekday)", "countDisplayValues": off_values, "countDates": ["WEEKDAY"]},
            {
                "type": "count",
                "header": "OFF (Weekend)",
                "countDisplayValues": off_values,
                "countDates": ["WEEKEND"],
                "rightBorderColor": "#000000",
            },
        ]
    )
    rows = []
    count_targets = [(label or "Blank", [label]) for label in item_labels]
    count_targets.extend((group, values.get(group, [group])) for group in shift_group_ids)
    for index, (label, selected) in enumerate(count_targets):
        if not selected:
            continue
        column = {
            "type": "count",
            "header": f"{label} Count",
            "countDisplayValues": selected,
            "countDates": ["ALL"],
        }
        row = {
            "type": "count",
            "header": f"{label} Count",
            "countDisplayValues": selected,
            "countPeople": ["ALL"],
        }
        if index == len(item_labels) - 1:
            column["rightBorderColor"] = "#000000"
            row["bottomBorderColor"] = "#000000"
        columns.append(column)
        rows.append(row)
    return {"formatting": formatting, "extraColumns": columns, "extraRows": rows}
