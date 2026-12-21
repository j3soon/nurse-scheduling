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
WARD_SHIFT_VALUES = tuple(value for _, value in WARD_SHIFT_GROUPS)
WARD_ROLE_GROUPS = (
    ("Senior Nurses", "Senior"),
    ("Admin People", "Admin"),
    ("Head Nurses", "Head Nurse"),
    ("Students", "Student"),
)
WARD_PRIMARY_SHIFT_GROUPS = (("Day People", "D"), ("Evening People", "E"), ("Night People", "N"))
WARD_ROLE_HEADER = "Role"
WARD_SENIOR_ROLES = ("Senior", "Admin", "Head Nurse")
# Ward counts include only these Role values. A ward can add roles that it does not count, such as
# Student, and countColumnValues can only include values. Do not exclude Student instead.
WARD_STAFF_ROLES = ("Nurse", *WARD_SENIOR_ROLES)

# Pinned light fills for standard ward shift display values so their colors stay
# fixed regardless of shift-type declaration order or palette position.
PINNED_SHIFT_FILL_COLORS: dict[str, str] = {
    "D": "#fef9c3",
    "E": "#ffedd5",
    "N": "#e0e7ff",
    "A": "#f3e8ff",
    "K": "#c7f4f2",
}
# Light fills for unpinned working shift display values, in shift-type order,
# cycling after the list ends. FREEDAY headers use green (#dcfce7) and History
# uses pale yellow (#fefce8), so the list avoids bright green and duplicates of
# the pinned colors.
SHIFT_FILL_COLORS = (
    "#fce7f3",
    "#e0f2fe",
    "#fecdd3",
    "#e7f5c4",
    "#fed7aa",
    "#f5d0fe",
    "#c6dffe",
    "#fdeb9e",
    "#ddd6fe",
    "#e8d5bd",
    "#bae8f8",
    "#fcc2ba",
    "#cfd9e5",
    "#dce6c3",
    "#e2cadb",
)
OFF_FILL_COLOR = "#fafafa"
# An unmet personal request shows the requested shift's fill with 25% white dots. Each fill is darker,
# so that it averages with the dots to the fill of the requested shift or day off.
PINNED_SHIFT_REQUEST_FILL_COLORS: dict[str, str] = {
    "D": "#fef7af",
    "E": "#ffe7c7",
    "N": "#d6dfff",
    "A": "#efe0ff",
    "K": "#b4f0ee",
}
SHIFT_REQUEST_FILL_COLORS = (
    "#fbdfef",
    "#d6eefe",
    "#febcc4",
    "#dff2b0",
    "#feca8e",
    "#f2c0fe",
    "#b3d4fe",
    "#fce47e",
    "#d2c8fe",
    "#e0c7a7",
    "#a3e0f6",
    "#fbaea3",
    "#bfccdc",
    "#d0deaf",
    "#d8b8cf",
)
OFF_REQUEST_FILL_COLOR = "#f8f8f8"
REQUEST_PATTERN_COLOR = "#ffffff"
PERSONAL_REQUEST_BORDER_COLOR = "#2563eb"
CRITICAL_REQUEST_BORDER_COLOR = "#dc2626"
CRITICAL_REQUEST_WEIGHT = 11_000_000_000
# Compact count styles share one description, so the legend shows them as one entry.
COUNT_ALERT_FONT_COLOR = "#dc2626"
COUNT_ALERT_DESCRIPTION = "Count below target"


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
        columns.append({"type": "people display", "header": WARD_ROLE_HEADER, "peopleDisplay": people_display})
    primary = [
        {"people": [group], "displayValue": value} for group, value in WARD_PRIMARY_SHIFT_GROUPS if group in groups
    ]
    if primary:
        columns.append({"type": "people display", "header": "Shift", "peopleDisplay": primary})
    return [*columns, {"type": "history", "displayFormat": "compact"}]


def _shift_fill_colors(fill_labels: list[str]) -> list[tuple[str, str, str]]:
    """Assign pinned or cycling solid and unmet-request fills to working display values."""
    palette_index = 0
    assigned: list[tuple[str, str, str]] = []
    for label in fill_labels:
        if label in PINNED_SHIFT_FILL_COLORS:
            assigned.append((label, PINNED_SHIFT_FILL_COLORS[label], PINNED_SHIFT_REQUEST_FILL_COLORS[label]))
        else:
            slot = palette_index % len(SHIFT_FILL_COLORS)
            assigned.append((label, SHIFT_FILL_COLORS[slot], SHIFT_REQUEST_FILL_COLORS[slot]))
            palette_index += 1
    return assigned


def generate_export_defaults(
    shift_type_ids: list[int | str],
    shift_group_ids: list[str],
    date_groups: set[str],
    *,
    display_values_by_id: dict[str, list[str]] | None = None,
    template: str = STANDARD,
    role_values: Iterable[str] | None = None,
) -> dict:
    """Build workbook defaults from the current Schedule Spec entities.

    `role_values` lists the configured values of the People Display column with the header Role.
    Use None when there is no unique Role column.
    """
    if display_values_by_id is None:
        off_rule = generate_default_shift_display(template, shift_type_ids, shift_group_ids)[-1]
        display_values_by_id = {"OFF": [off_rule["displayValue"]]}
    values = display_values_by_id
    off_values = values["OFF"]
    item_labels = list(dict.fromkeys(values.get(str(shift_id), [str(shift_id)])[0] for shift_id in shift_type_ids))
    selector = {"people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["ALL", "OFF"]}
    request = {"type": "shiftRequest", "requestShape": ["person-item-to-date-item"]}
    formatting: list[dict] = []
    assigned_fills: list[tuple[str, str, str]] = []
    if template == NURSE_WARD_COMPACT:
        # Days off use gray, and blank cells keep no fill. Style rules match at most 255 characters.
        fill_labels = [label for label in item_labels if label and label not in off_values and len(label) <= 255]
        assigned_fills = _shift_fill_colors(fill_labels)
        fills = [(label, color) for label, color, _ in assigned_fills]
        if off_values[0] and len(off_values[0]) <= 255:
            fills.append((off_values[0], OFF_FILL_COLOR))
        formatting = [
            {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "displayValues": [label], "backgroundColor": color}
            for label, color in fills
        ]
    unmet_request = [{**request, "status": "unmet"}]
    if template == NURSE_WARD_COMPACT:
        # A dotted fill shows the requested shift when a personal request is unmet.
        formatting.append(
            # This rule comes before the request rules, so that its format does not separate their
            # formats. LibreOffice needs them merged.
            {
                "type": "cell",
                "description": "Unmet primary shift",
                "underline": True,
                **selector,
                "alert": True,
                "when": [
                    {
                        "type": "shiftRequest",
                        "labels": ["primary shift"],
                        "status": "unmet",
                        "weightRange": [-float("inf"), -1],
                    },
                    {**request, "weightRange": [1, float("inf")], "matchShift": "assigned", "presence": "absent"},
                ],
            }
        )
        requested_fills = [
            (
                label,
                request_color,
                [shift_id for shift_id in shift_type_ids if values.get(str(shift_id), [str(shift_id)])[0] == label],
            )
            for label, _, request_color in assigned_fills
        ]
        requested_fills.append((off_values[0] or "OFF", OFF_REQUEST_FILL_COLOR, ["OFF"]))
        formatting += [
            {
                "type": "cell",
                "description": f"Unmet request for {label}",
                "backgroundColor": color,
                "patternColor": REQUEST_PATTERN_COLOR,
                "people": ["ALL"],
                "dates": ["ALL"],
                "shiftTypes": ids,
                "when": unmet_request,
            }
            for label, color, ids in requested_fills
        ]
    # The request rules share one condition, so LibreOffice merges their formats. The critical
    # border comes last and replaces the blue one.
    formatting.append(
        {
            "type": "cell",
            "description": "Unmet personal request",
            "bold": True,
            "borderColor": PERSONAL_REQUEST_BORDER_COLOR,
            **selector,
            "when": unmet_request,
        }
    )
    formatting += [
        {
            "type": "cell",
            "description": "Unmet critical personal request",
            "borderColor": CRITICAL_REQUEST_BORDER_COLOR,
            **({"alert": True} if template == NURSE_WARD_COMPACT else {}),
            **selector,
            "when": [{**request, "status": "unmet", "weightRange": bounds}],
        }
        for bounds in ([-float("inf"), -CRITICAL_REQUEST_WEIGHT], [CRITICAL_REQUEST_WEIGHT, float("inf")])
    ]
    formatting += [
        {"type": "history header", "backgroundColor": "#fefce8"},
        {"type": "history", "people": ["ALL"], "backgroundColor": "#fefce8"},
    ]
    if template == NURSE_WARD_COMPACT:
        # Shift fills cover the roster, so only the FREEDAY headers are filled.
        if "FREEDAY" in date_groups:
            formatting.append({"type": "date header", "dates": ["FREEDAY"], "backgroundColor": "#dcfce7"})
        # Without weekend fills, gray borders after Friday and Sunday frame the weekend.
        formatting.append({"type": "column", "dates": ["FRIDAY", "SUNDAY"], "rightBorderColor": "#9ca3af"})
    else:
        # Shade weekends. FREEDAY and WORKDAY, when present, override the weekend rule,
        # so a holiday looks like a day off and a make-up workday looks like a weekday.
        formatting.append({"type": "column", "dates": ["SATURDAY", "SUNDAY"], "backgroundColor": "#dbeafe"})
        if "FREEDAY" in date_groups:
            formatting.append({"type": "column", "dates": ["FREEDAY"], "backgroundColor": "#dcfce7"})
        if "WORKDAY" in date_groups:
            formatting.append({"type": "column", "dates": ["WORKDAY"], "backgroundColor": "none"})
        formatting.append({"type": "column", "dates": ["SATURDAY"], "rightBorderColor": "#9ca3af"})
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
    # The compact template counts only the values that its cells show.
    if template != NURSE_WARD_COMPACT:
        columns.extend(
            [
                {
                    "type": "count",
                    "header": "OFF (Weekday)",
                    "countDisplayValues": off_values,
                    "countDates": ["WEEKDAY"],
                },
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
    match_staff_roles = template == NURSE_WARD_COMPACT and role_values is not None
    count_targets = [(label or "Blank", [label]) for label in item_labels]
    if template != NURSE_WARD_COMPACT:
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
        if match_staff_roles and label in WARD_SHIFT_VALUES:
            row["description"] = f"Counts {_join_words(WARD_STAFF_ROLES)}."
            row["countColumnValues"] = {"header": WARD_ROLE_HEADER, "values": list(WARD_STAFF_ROLES)}
        if index == len(item_labels) - 1:
            column["rightBorderColor"] = "#000000"
            row["bottomBorderColor"] = "#000000"
        columns.append(column)
        rows.append(row)
    shown_roles = set(role_values or ())
    senior_roles = [role for role in WARD_SENIOR_ROLES if role in shown_roles]
    if template == NURSE_WARD_COMPACT and senior_roles:
        rows.append({"type": "empty"})
        rows.extend(
            {
                "type": "count",
                "header": f"Senior {label or 'Blank'}",
                "description": f"Counts {_join_words(senior_roles)}.",
                "countDisplayValues": [label],
                "countPeople": ["ALL"],
                "countColumnValues": {"header": WARD_ROLE_HEADER, "values": senior_roles},
            }
            for label in item_labels
        )
    return {"formatting": formatting, "extraColumns": columns, "extraRows": rows}


def _join_words(words: list[str] | tuple[str, ...]) -> str:
    if len(words) < 3:
        return " and ".join(words)
    return f"{', '.join(words[:-1])}, and {words[-1]}"
