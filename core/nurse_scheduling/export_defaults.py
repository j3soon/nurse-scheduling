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


def generate_export_defaults(
    shift_type_ids: list[int | str],
    shift_group_ids: list[str],
    date_groups: set[str],
    *,
    date_header_fills: bool = False,
    display_values_by_id: dict[str, list[str]] | None = None,
) -> dict:
    """Build workbook defaults from the current Schedule Spec entities.

    With assignment colors, weekend and holiday fills mark only the date headers,
    so they do not hide or compete with the assignment colors.
    """
    date_fill_type = "date header" if date_header_fills else "column"
    selector = {"people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["ALL", "OFF"]}
    preference = {
        "types": ["shift request"],
        "requestShape": ["person-item-to-date-item"],
        "weightRange": [-float("inf"), float("inf")],
    }
    formatting = [
        {
            "type": "cell",
            "note": {"text": "Requested shift: {shiftType}"},
            **selector,
            "when": {"preference": preference},
        },
        {
            "type": "cell",
            "fontColor": "#c00000",
            "note": {"text": "Weight of unmet single-style request: {totalAbsWeight}"},
            **selector,
            "when": {"preference": {**preference, "satisfied": False}},
        },
        {"type": "history header", "backgroundColor": "#fefce8"},
        {"type": "history", "people": ["ALL"], "backgroundColor": "#fefce8"},
        {"type": date_fill_type, "dates": ["SATURDAY", "SUNDAY"], "backgroundColor": "#dbeafe"},
        {"type": "column", "dates": ["SATURDAY"], "rightBorderColor": "#9ca3af"},
    ]
    if "FREEDAY" in date_groups:
        formatting.append({"type": date_fill_type, "dates": ["FREEDAY"], "backgroundColor": "#dcfce7"})
    values = display_values_by_id or {"OFF": [""]}
    off_values = values["OFF"]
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
    item_labels = list(dict.fromkeys(values.get(str(shift_id), [str(shift_id)])[0] for shift_id in shift_type_ids))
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
