"""Schedule export helpers for CSV/XLSX and rendered outputs."""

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

import json
import math
import operator
from collections import Counter
from collections.abc import Mapping, Sequence
from copy import copy
from dataclasses import dataclass, replace
from datetime import date
from functools import cache
from io import BytesIO, StringIO
from itertools import batched, groupby
from math import ceil
from typing import Any
from unicodedata import east_asian_width
from xml.dom.minidom import parseString
from zipfile import ZipFile

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.descriptors.nested import NestedBool, NestedSet
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill
from openpyxl.styles.borders import Side
from openpyxl.utils import get_column_letter, quote_sheetname
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.workbook.properties import CalcProperties
from openpyxl.worksheet.filters import FilterColumn
from openpyxl.worksheet.formula import ArrayFormula
from openpyxl.worksheet.worksheet import Worksheet
from openpyxl.xml.constants import SHEET_MAIN_NS

from . import compat, constants, libreoffice, models
from .context import Context
from .errors import InputValidationError
from .preference_types import staffing_expression
from .version import get_app_version

# Person IDs stay visible while the dates scroll. History follows when a person has history.
_PLAIN_COLUMNS = tuple(
    models.CompiledExportLeadingColumn(column)
    for column in (*models.DEFAULT_LEADING_COLUMNS, models.ExportDatesColumn(type="dates"))
)


def _date_labels(dates: Sequence[date]) -> list[int | str]:
    if dates[0].year != dates[-1].year:
        return [f"{day.year}/{day.month}/{day.day}" for day in dates]
    if dates[0].month != dates[-1].month:
        return [f"{day.month}/{day.day}" for day in dates]
    return [day.day for day in dates]


REQUEST_REVIEW_SHEET = "Request Review"
COUNT_REVIEW_SHEETS = {"row": "Row Count Review", "column": "Column Count Review"}
REQUEST_REVIEW_HEADERS = [
    "Cell",
    "Person",
    "Date",
    "Description",
    "Request",
    "Requested",
    "Display Values",
    "Roster Value",
    "Status",
    "Hardness",
    "Weight",
]
COUNT_REVIEW_DETAIL_HEADERS = [
    "Description",
    "Count",
    "Request",
    "Requested",
    "Actual at export",
    "Current count",
    "Status",
    "Hardness",
    "Weight",
    "Alert at export",
]
_REVIEW_WEIGHT_WIDTH = 20
_SIDE_BORDER_FIELDS = ("rightBorderColor", "bottomBorderColor")


@dataclass(frozen=True)
class ScheduleSheetLayout:
    people_count: int
    date_count: int
    # 1-based column of the first date.
    first_date_col: int
    # Leading columns that stay visible while scrolling the dates.
    frozen_cols: int = 1
    # 0-based columns that hold the person IDs.
    person_id_cols: tuple[int, ...] = (0,)
    # Extend the print area past dates for roster information or count row labels.
    last_info_col: int = 0
    # Zero-based rows in the Schedule worksheet.
    header_row: int = 0
    people_row: int = 2
    result_row: int | None = None
    inline_legend: range = range(0)
    legend_row: int | None = None
    # Rows above the Freeze entry. Without one, no rows are frozen.
    frozen_rows: int = 0
    empty_columns: tuple[int, ...] = ()
    min_person_id_width: int = 0

    @property
    def label_col(self) -> int:
        """Return the first column that is not reserved as a spacer (zero-based)."""
        return next(col for col in range(len(self.empty_columns) + 1) if col not in self.empty_columns)

    @property
    def footer_value_col(self) -> int:
        # Keep the result next to its label, skipping empty columns.
        col = max(self.label_col + 1, self.first_date_col - 1)
        while col in self.empty_columns:
            col += 1
        return col + 1


@dataclass(frozen=True)
class ConditionalCellStyle:
    """An Excel conditional format that compares the cell text, so it follows edits.

    Without requests, it styles cells whose text equals a display value. With
    requests, it styles cells whose shift requests have the given status.
    """

    # 1-based (min_row, min_col, max_row, max_col) rectangles.
    ranges: tuple[tuple[int, int, int, int], ...]
    display_values: tuple[str, ...] = ()
    # The requests on each cell: the requested display values and whether the request wants them.
    requests: tuple[tuple[tuple[str, ...], bool], ...] = ()
    status: str | None = None
    count_comparison: tuple[str, int] | None = None
    # Inclusive bounds where competing conditional border sides are inactive.
    count_border_bounds: tuple[int | None, int | None] = (None, None)
    count_border_outside_bounds: bool = False
    background_color: str | None = None
    font_color: str | None = None
    bold: bool | None = None
    underline: bool | None = None
    border_color: str | None = None
    pattern_color: str | None = None
    right_border_color: str | None = None
    bottom_border_color: str | None = None


class ConditionalFont(Font):
    """Keep explicit font clears in a differential style, where omission inherits the font."""

    __elements__ = Font.__elements__
    __nested__ = Font.__nested__
    b = NestedBool(allow_none=True)
    u = NestedSet(values=("single", "double", "singleAccounting", "doubleAccounting", "none", None))


# A 25% gray pattern draws dots in the pattern color over the background color.
REQUEST_PATTERN = "lightGray"
_MAX_EXCEL_FORMULA_LENGTH = 8192
_MAX_EXCEL_OR_ARGUMENTS = 255


def _request_fill(background_color: str | None, pattern_color: str | None) -> PatternFill | None:
    """Return a solid fill, or a dot pattern over the background color, or no fill."""
    background = f"FF{background_color[1:].upper()}" if background_color else None
    if pattern_color:
        # Without a background color, Excel keeps the fill of a lower-priority format under the dots.
        return PatternFill(patternType=REQUEST_PATTERN, fgColor=f"FF{pattern_color[1:].upper()}", bgColor=background)
    if background:
        return PatternFill(fill_type="solid", start_color=background, end_color=background)
    return None


def _style_border(
    outline: str | None, right_color: str | None, bottom_color: str | None, current: Border | None = None
) -> Border | None:
    if not (outline or right_color or bottom_color):
        return None
    if outline:
        side = Side(style="thick", color=f"FF{outline[1:].upper()}")
        border = Border(left=side, right=side, top=side, bottom=side)
    else:
        border = copy(current) if current is not None else Border()
    for side, color in (("right", right_color), ("bottom", bottom_color)):
        if color:
            weight = getattr(getattr(border, side), "style", None) or "medium"
            setattr(border, side, Side(style=weight, color=f"FF{color[1:].upper()}"))
    return border


def _or_formula(conditions: Sequence[str]) -> str:
    if not conditions:
        return "FALSE"
    if len(conditions) == 1:
        return conditions[0]
    if len(conditions) > _MAX_EXCEL_OR_ARGUMENTS:
        conditions = [_or_formula(group) for group in batched(conditions, _MAX_EXCEL_OR_ARGUMENTS)]
        return _or_formula(conditions)
    return f"OR({','.join(conditions)})"


def _text_matches_formula(anchor: str, values: Sequence[str]) -> str:
    # EXACT compares text case-sensitively. A value typed as a number still matches its text.
    return _or_formula([f"EXACT({anchor},{_text_literal(value)})" for value in values])


def _conditional_formula(style: ConditionalCellStyle, anchor: str) -> str:
    if style.count_comparison is not None:
        operator, target = style.count_comparison
        comparison = f"{anchor}{operator}{target}"
        lower, upper = style.count_border_bounds
        if style.count_border_outside_bounds:
            guards = [f"{anchor}{op}{bound}" for op, bound in (("<", lower), (">", upper)) if bound is not None]
            return f"AND({comparison},{_or_formula(guards)})"
        guards = [f"{anchor}{op}{bound}" for op, bound in ((">=", lower), ("<=", upper)) if bound is not None]
        return f"AND({','.join([comparison, *guards])})" if guards else comparison
    if not style.requests:
        return _text_matches_formula(anchor, style.display_values)
    unmet = []
    for values, wanted in style.requests:
        matches = _text_matches_formula(anchor, values)
        unmet.append(f"NOT({matches})" if wanted else matches)
    any_unmet = _or_formula(unmet)
    return any_unmet if style.status == "unmet" else f"NOT({any_unmet})"


def _requested_display_values(
    ctx: Context, shift_display: Mapping[int, str], shift_types: Sequence[int]
) -> tuple[str, ...]:
    """Return the cell texts that show any of the requested shift types."""
    ids = {s: str(shift_type.id) for s, shift_type in enumerate(ctx.scenario.shiftTypes.items)}
    ids[constants.OFF_sid] = constants.OFF
    return tuple(sorted({shift_display.get(s, ids[s]) for s in shift_types}))


def _request_status(text: str, values: Sequence[str], wanted: bool) -> str:
    return "Met" if (text in values) == wanted else "Unmet"


def _request_legend_label(rule) -> str:
    if rule.description:
        return rule.description
    status = rule.request_condition.status
    return {"met": "Met shift request", "unmet": "Unmet shift request"}.get(status, "Shift request")


FORMATTING_STYLE_FIELDS = (
    "backgroundColor",
    "patternColor",
    "fontColor",
    "borderColor",
    "bottomBorderColor",
    "rightBorderColor",
    "bold",
    "underline",
)


def _combined_legend_style(rules) -> dict[str, Any]:
    """Combine rule styles in order. A later fill, font color, or border replaces only that property."""
    style: dict[str, Any] = dict.fromkeys(
        ("backgroundColor", "patternColor", "fontColor", "borderColor", "bottomBorderColor", "rightBorderColor")
    )
    style["bold"] = False
    for rule in rules:
        pattern_color = getattr(rule, "patternColor", None)
        if rule.backgroundColor is not None:
            style.update(backgroundColor=rule.backgroundColor, patternColor=pattern_color)
        elif pattern_color is not None:
            style["patternColor"] = pattern_color
        if rule.borderColor:
            style.update(bottomBorderColor=None, rightBorderColor=None)
        for name in ("fontColor", "borderColor", "bottomBorderColor", "rightBorderColor"):
            style[name] = getattr(rule, name) or style[name]
        if rule.bold is not None:
            style["bold"] = rule.bold
    return style


def _cell_rectangles(cells: set[tuple[int, int]]) -> tuple[tuple[int, int, int, int], ...]:
    """Cover cells with rectangles by merging equal column runs on consecutive rows."""
    columns_by_row: dict[int, list[int]] = {}
    for row, col in cells:
        columns_by_row.setdefault(row, []).append(col)
    rectangles = []
    open_runs: dict[tuple[int, int], list[int]] = {}
    for row in sorted(columns_by_row):
        runs = []
        for col in sorted(columns_by_row[row]):
            if runs and runs[-1][1] == col - 1:
                runs[-1][1] = col
            else:
                runs.append([col, col])
        next_runs = {}
        for start, end in runs:
            run = open_runs.pop((start, end), None)
            if run is not None and run[1] == row - 1:
                run[1] = row
            else:
                if run is not None:
                    rectangles.append((run[0], start, run[1], end))
                run = [row, row]
            next_runs[(start, end)] = run
        rectangles.extend((first, start, last, end) for (start, end), (first, last) in open_runs.items())
        open_runs = next_runs
    rectangles.extend((first, start, last, end) for (start, end), (first, last) in open_runs.items())
    return tuple(sorted(rectangles))


def _build_custom_export_style_info(
    ctx: Context,
    n_rows: int,
    n_cols: int,
    layout: ScheduleSheetLayout,
    first_date_col: int,
    person_id_cols: tuple[int, ...],
    history_cols: tuple[int, ...],
    shift_display: Mapping[int, str],
    request_matches: Mapping[int, list[tuple]],
    display_values: bool = False,
    count_index: Mapping[tuple[str, str], int] | None = None,
):
    """Build fixed styles and conditional styles in priority order."""
    people_row = layout.people_row
    style_map = {}
    # The last rule index that set each fixed (cell, property) style.
    property_order = {}
    rule_index = 0

    def set_style(row_idx: int, col_idx: int, rule: models.BaseExportFormattingRule):
        if row_idx < 0 or row_idx >= n_rows or col_idx < 0 or col_idx >= n_cols:
            return
        key = (row_idx + 1, col_idx + 1)  # Store in 1-based Excel coordinates
        styles = style_map.setdefault(key, {})
        if getattr(rule, "borderColor", None):
            for field in _SIDE_BORDER_FIELDS:
                styles.pop(field, None)
        for name in FORMATTING_STYLE_FIELDS:
            value = getattr(rule, name, None)
            if value is not None:
                property_order[(key, name)] = rule_index
                styles[name] = value

    def displayed(shift_types: Sequence[int]) -> tuple[str, ...]:
        return _requested_display_values(ctx, shift_display, shift_types)

    # (rule index, rule, base conditional styles with the cells that each one covers)
    conditional_rules: list[tuple[int, Any, dict[ConditionalCellStyle, set[tuple[int, int]]]]] = []
    for rule_index, compiled_rule in enumerate(ctx.compiled_schedule_spec.export.formatting):
        rule = compiled_rule.rule
        target_people = set(compiled_rule.people)
        target_dates = set(compiled_rule.dates)
        target_shift_types = set(compiled_rule.shift_types)

        if isinstance(rule, models.ExportCountTargetFormattingRule) and rule.matchHeader is not None:
            if count_index is not None and rule.when:
                axis_index = count_index[(rule.type, rule.matchHeader)]
                comparison = "<" if rule.when[0].compare == "below" else ">"
                # A summing style compares each cell with the sum of its targets.
                cell_targets: dict[tuple[int, int], int] = {}
                for check in compiled_rule.count_checks:
                    if rule.type == "row":
                        cell = (axis_index + 1, first_date_col + check.index + 1)
                    else:
                        cell = (people_row + check.index + 1, axis_index + 1)
                    cell_targets[cell] = cell_targets.get(cell, 0) + check.target
                groups = {}
                for cell, target in cell_targets.items():
                    condition = ConditionalCellStyle((), count_comparison=(comparison, target))
                    groups.setdefault(condition, set()).add(cell)
                conditional_rules.append((rule_index, rule, groups))
        elif rule.type == "cell" and rule.displayValues:
            if display_values:
                cells = {
                    (people_row + p + 1, first_date_col + d + 1)
                    for p in target_people
                    for d in target_dates
                    if people_row + p < n_rows and first_date_col + d < n_cols
                }
                condition = ConditionalCellStyle((), display_values=tuple(rule.displayValues))
                conditional_rules.append((rule_index, rule, {condition: cells}))
        elif rule.type == "row":
            for p in target_people:
                row_idx = people_row + p
                for col_idx in range(n_cols):
                    set_style(row_idx, col_idx, rule)

        elif rule.type == "people header":
            for p in target_people:
                row_idx = people_row + p
                for col_idx in person_id_cols:
                    set_style(row_idx, col_idx, rule)

        elif rule.type == "column":
            status_row = layout.result_row + 1 if layout.result_row is not None else None
            for d in target_dates:
                col_idx = first_date_col + d
                for row_idx in range(n_rows):
                    if row_idx in layout.inline_legend or row_idx in (layout.result_row, status_row):
                        continue
                    set_style(row_idx, col_idx, rule)

        elif rule.type == "date header":
            for d in target_dates:
                col_idx = first_date_col + d
                for row_idx in range(layout.header_row, layout.header_row + 2):
                    set_style(row_idx, col_idx, rule)

        elif rule.type == "history header":
            for col_idx in history_cols:
                for row_idx in range(layout.header_row, layout.header_row + 2):
                    set_style(row_idx, col_idx, rule)

        elif rule.type == "cell":
            if rule.when:
                assert rule.request_condition is not None
                status = rule.request_condition.status
                if len(rule.when) > 1:
                    groups = _mismatch_styles(
                        ctx, rule, request_matches[rule_index], shift_display, people_row, first_date_col
                    )
                    conditional_rules.append((rule_index, rule, groups))
                    continue
                requests_by_cell: dict[tuple[int, int], list[tuple[tuple[str, ...], bool]]] = {}
                for d, p, pref, requested_shift_types, _ in request_matches[rule_index]:
                    row_idx = people_row + p
                    col_idx = first_date_col + d
                    if status is not None:
                        if row_idx < n_rows and col_idx < n_cols:
                            requests_by_cell.setdefault((row_idx + 1, col_idx + 1), []).append(
                                (displayed(requested_shift_types), pref.weight > 0)
                            )
                        continue
                    set_style(row_idx, col_idx, rule)
                # Cells with the same requests share one conditional format.
                groups: dict[ConditionalCellStyle, set[tuple[int, int]]] = {}
                for cell, requests in requests_by_cell.items():
                    condition = ConditionalCellStyle((), requests=tuple(sorted(set(requests))), status=status)
                    groups.setdefault(condition, set()).add(cell)
                if groups:
                    conditional_rules.append((rule_index, rule, groups))
            else:
                solver = ctx.solver
                assert solver is not None
                actual_target_shift_types = {
                    s for s in target_shift_types if s == constants.OFF_sid or 0 <= s < ctx.n_shift_types
                }
                for d in target_dates:
                    for p in target_people:
                        assigned_shift_types = [
                            s for s in range(ctx.n_shift_types) if solver.get_value(ctx.shifts[(d, s, p)]) == 1
                        ]
                        if solver.get_value(ctx.offs[(d, p)]) == 1:
                            assigned_shift_types.append(constants.OFF_sid)
                        if not any(s in actual_target_shift_types for s in assigned_shift_types):
                            continue
                        row_idx = people_row + p
                        col_idx = first_date_col + d
                        set_style(row_idx, col_idx, rule)

        elif rule.type == "history":
            for p in target_people:
                row_idx = people_row + p
                for col_idx in history_cols:
                    set_style(row_idx, col_idx, rule)

    def unless_later(cells, rule_index, property_name):
        # Only a later fixed rule for the same property takes priority.
        return {cell for cell in cells if property_order.get((cell, property_name), -1) < rule_index}

    conditional_styles = []
    for rule_index, rule, groups in reversed(conditional_rules):
        for condition, cells in groups.items():
            pattern_color = getattr(rule, "patternColor", None)
            if rule.backgroundColor or pattern_color:
                style = replace(condition, background_color=rule.backgroundColor, pattern_color=pattern_color)
                conditional_styles.append((style, unless_later(cells, rule_index, "backgroundColor")))
            if rule.fontColor:
                style = replace(condition, font_color=rule.fontColor)
                conditional_styles.append((style, unless_later(cells, rule_index, "fontColor")))
            if rule.bold is not None:
                style = replace(condition, bold=rule.bold)
                conditional_styles.append((style, unless_later(cells, rule_index, "bold")))
            if rule.underline is not None:
                style = replace(condition, underline=rule.underline)
                conditional_styles.append((style, unless_later(cells, rule_index, "underline")))
            if rule.borderColor or rule.rightBorderColor or rule.bottomBorderColor:
                # Calc applies the full conditional border. Include the colors of later fixed side rules.
                cells_by_sides: dict[tuple[str | None, str | None], set[tuple[int, int]]] = {}
                for cell in unless_later(cells, rule_index, "borderColor"):
                    right_color, bottom_color = (
                        (style_map[cell].get(field) if rule.borderColor else None)
                        if property_order.get((cell, field), -1) > rule_index
                        else getattr(rule, field)
                        for field in _SIDE_BORDER_FIELDS
                    )
                    cells_by_sides.setdefault((right_color, bottom_color), set()).add(cell)
                for (right_color, bottom_color), border_cells in cells_by_sides.items():
                    if not (rule.borderColor or right_color or bottom_color):
                        continue
                    style = replace(
                        condition,
                        border_color=rule.borderColor,
                        right_border_color=right_color,
                        bottom_border_color=bottom_color,
                    )
                    conditional_styles.append((style, border_cells))
    # Excel combines separate formats on its own. LibreOffice needs them merged.
    merged = libreoffice.merge_conditional_styles(conditional_styles)
    right_cells = set().union(*(cells for style, cells in merged if style.border_color or style.right_border_color))
    bottom_cells = set().union(*(cells for style, cells in merged if style.border_color or style.bottom_border_color))
    count_side_conditions: dict[tuple[tuple[int, int], str], set[tuple[str, int]]] = {}
    for style, cells in merged:
        if style.count_comparison is None:
            continue
        for field, color in zip(
            _SIDE_BORDER_FIELDS, (style.right_border_color, style.bottom_border_color), strict=True
        ):
            if style.border_color or color:
                for cell in cells:
                    if style_map.get(cell, {}).get(field):
                        count_side_conditions.setdefault((cell, field), set()).add(style.count_comparison)
    positioned = []
    for style, cells in merged:
        if style.border_color or not (style.right_border_color or style.bottom_border_color):
            positioned.append(replace(style, ranges=_cell_rectangles(cells)))
            continue
        # Calc replaces the border. Keep a fixed side when no conditional rule sets that side.
        cells_by_variant: dict[tuple[str | None, str | None, int | None, int | None, bool], set[tuple[int, int]]] = {}
        for cell in cells:
            fixed = style_map.get(cell, {})
            right = style.right_border_color or (fixed.get("rightBorderColor") if cell not in right_cells else None)
            bottom = style.bottom_border_color or (fixed.get("bottomBorderColor") if cell not in bottom_cells else None)
            missing_side = "rightBorderColor" if right is None else "bottomBorderColor"
            competing = count_side_conditions.get((cell, missing_side))
            if style.count_comparison is None or (right is not None and bottom is not None) or not competing:
                cells_by_variant.setdefault((right, bottom, None, None, False), set()).add(cell)
                continue
            # Calc can reorder overlapping ranges. Make the two versions of this rule disjoint.
            lower = max((target for comparison, target in competing if comparison == "<"), default=None)
            upper = min((target for comparison, target in competing if comparison == ">"), default=None)
            cells_by_variant.setdefault(
                (right or fixed.get("rightBorderColor"), bottom or fixed.get("bottomBorderColor"), lower, upper, False),
                set(),
            ).add(cell)
            cells_by_variant.setdefault((right, bottom, lower, upper, True), set()).add(cell)
        positioned.extend(
            replace(
                style,
                right_border_color=right,
                bottom_border_color=bottom,
                count_border_bounds=(lower, upper),
                count_border_outside_bounds=outside,
                ranges=_cell_rectangles(border_cells),
            )
            for (right, bottom, lower, upper, outside), border_cells in cells_by_variant.items()
        )
    return style_map, positioned


def _shift_request_condition_matches(request_condition, pref, *, request_shape: str) -> bool:
    if request_condition.labels is not None and not set(request_condition.labels) & set(pref.labels or ()):
        return False
    if request_condition.weightRange is not None:
        min_weight, max_weight = request_condition.weightRange
        if pref.weight < min_weight or pref.weight > max_weight:
            return False
    return (
        request_condition.requestShape is None
        or constants.ALL in request_condition.requestShape
        or request_shape in request_condition.requestShape
    )


def _iter_matching_cell_preferences(
    ctx: Context,
    *,
    target_people: set[int],
    target_dates: set[int],
    target_shift_types: set[int],
    condition: models.ExportShiftRequestCondition,
):
    for pref, compiled_pref in zip(ctx.scenario.preferences, ctx.compiled_schedule_spec.preferences, strict=True):
        if not isinstance(compiled_pref, models.CompiledShiftRequest):
            continue
        assert isinstance(pref, models.ShiftRequestPreference)
        if pref.weight == 0:
            continue

        if not any(s in target_shift_types for s in compiled_pref.shift_types):
            continue

        seen_cells: set[tuple[int, int]] = set()
        for date_target in compiled_pref.date_targets:
            for d in date_target.dates:
                if d not in target_dates:
                    continue
                for p in compiled_pref.people:
                    if p not in target_people or (d, p) in seen_cells:
                        continue
                    if _shift_request_condition_matches(condition, pref, request_shape=date_target.request_shape):
                        seen_cells.add((d, p))
                        yield d, p, pref, compiled_pref.shift_types, compiled_pref.requested_shift_type


def _assigned_shifts(ctx: Context, d: int, p: int) -> set[int]:
    solver = ctx.solver
    assert solver is not None
    return {s for s in range(ctx.n_shift_types) if solver.get_value(ctx.shifts[(d, s, p)]) == 1} or {constants.OFF_sid}


def _request_exceptions(ctx: Context, rule: models.ExportCellFormattingRule) -> dict[tuple[int, int], set[int]]:
    exceptions: dict[tuple[int, int], set[int]] = {}
    for condition in rule.when or ():
        if condition.presence != "absent":
            continue
        for d, p, pref, shifts, _ in _iter_matching_cell_preferences(
            ctx,
            target_people=set(range(len(ctx.scenario.people.items))),
            target_dates=set(range(len(ctx.compiled_schedule_spec.dates))),
            target_shift_types={*range(ctx.n_shift_types), constants.OFF_sid},
            condition=condition,
        ):
            # The exception already requires a shift covered by this request to be assigned.
            if condition.status is None or (condition.status == "met") == (pref.weight > 0):
                exceptions.setdefault((d, p), set()).update(shifts)
    return exceptions


def _mismatch_styles(ctx, rule, matches, display, people_row, first_date_col):
    """Map live display values to the exact avoid requests that still apply."""
    exceptions = _request_exceptions(ctx, rule)
    affected: dict[tuple[int, int], set[int]] = {}
    for d, p, _, shift_types, _ in matches:
        affected.setdefault((d, p), set()).update(set(shift_types) - exceptions.get((d, p), set()))
    labels = {idx: display.get(idx, str(item.id)) for idx, item in enumerate(ctx.scenario.shiftTypes.items)}
    labels[constants.OFF_sid] = display.get(constants.OFF_sid, constants.OFF)
    ids_by_label: dict[str, set[int]] = {}
    for idx, label in labels.items():
        ids_by_label.setdefault(label, set()).add(idx)

    groups: dict[ConditionalCellStyle, set[tuple[int, int]]] = {}
    for (d, p), avoid in affected.items():
        if not avoid:
            continue
        assigned = _assigned_shifts(ctx, d, p)
        original_text = ", ".join(labels[s] for s in sorted(assigned))
        show = {label for label, candidates in ids_by_label.items() if candidates & avoid}
        # An aliased label still at its export value uses the exact original assignment.
        if assigned & avoid:
            show.add(original_text)
        elif original_text in ids_by_label:
            show.discard(original_text)
        if show:
            condition = ConditionalCellStyle((), display_values=tuple(sorted(show)))
            groups.setdefault(condition, set()).add((people_row + p + 1, first_date_col + d + 1))
    return groups


def _find_request_alerts(ctx: Context) -> dict[tuple[int, int, int], dict[str, Any]] | None:
    """List the unmet requests that alert rules match in the current solver assignments.

    Return None when the Export Layout has no alert rules.

    The workbook checks request status against display values, so it follows edits. Alerts
    track the solve, so they use the exact assignments.
    """
    solver = ctx.solver
    assert solver is not None
    rules = [
        compiled_rule
        for compiled_rule in ctx.compiled_schedule_spec.export.formatting
        if compiled_rule.rule.type == "cell" and compiled_rule.rule.alert
    ]
    if not rules:
        return None
    alerts = {}
    for compiled_rule in rules:
        rule = compiled_rule.rule
        assert isinstance(rule, models.ExportCellFormattingRule) and rule.request_condition is not None
        exceptions = _request_exceptions(ctx, rule)
        for d, p, pref, requested_shift_types, requested_shift_type in _iter_matching_cell_preferences(
            ctx,
            target_people=set(compiled_rule.people),
            target_dates=set(compiled_rule.dates),
            target_shift_types=set(compiled_rule.shift_types),
            condition=rule.request_condition,
        ):
            if (d, p, id(pref)) in alerts:
                continue
            assigned = _assigned_shifts(ctx, d, p)
            matching = assigned.intersection(requested_shift_types)
            if pref.weight < 0:
                matching -= exceptions.get((d, p), set())
            if bool(matching) != (pref.weight > 0):
                alerts[(d, p, id(pref))] = {
                    "person": str(ctx.scenario.people.items[p].id),
                    "date": ctx.compiled_schedule_spec.dates[d].isoformat(),
                    "requested": requested_shift_type,
                    "weight": pref.weight,
                    "rule": rule.description or "",
                }
    return dict(sorted(alerts.items(), key=lambda item: (item[0][1], item[0][0])))


def _find_count_alerts(ctx: Context, review: list[dict[str, Any]] | None = None) -> list[dict[str, Any]] | None:
    solver = ctx.solver
    assert solver is not None
    alerts = {}
    alert_styles = []
    single_target_styles: dict[tuple[int, int, int, str], list[tuple[str, str]]] = {}
    # A review row describes its preference, so it can link to a count that a style in either direction selects.
    review_counts: dict[tuple[int, int, int], list[tuple[str, str]]] = {}
    review_sums: dict[tuple[int, int, int], list[tuple[str, str]]] = {}
    for compiled_rule in ctx.compiled_schedule_spec.export.formatting:
        rule = compiled_rule.rule
        if not isinstance(rule, models.ExportCountTargetFormattingRule) or not rule.when or rule.matchHeader is None:
            continue
        condition = rule.when[0]
        if rule.alert:
            alert_styles.append((compiled_rule, rule, condition))
        if condition.reduction is None:
            for check in compiled_rule.count_checks:
                key = (check.preference_index, check.index, check.target)
                single_target_styles.setdefault((*key, condition.compare), []).append((rule.type, rule.matchHeader))
                review_counts.setdefault(key, []).append((rule.type, rule.matchHeader))
        elif review is not None:
            targets_per_cell = Counter(check.index for check in compiled_rule.count_checks)
            for check in compiled_rule.count_checks:
                if targets_per_cell[check.index] == 1:
                    key = (check.preference_index, check.index, check.target)
                    review_sums.setdefault(key, []).append((rule.type, rule.matchHeader))
    # A target that several styles select counts once. A style that sums targets reports it last,
    # so the review lists a target under the count that compares with it alone, when one exists.
    reviewed: dict[tuple[int, int, int], dict[str, Any]] = {}
    for compiled_rule, rule, condition in sorted(alert_styles, key=lambda style: style[2].reduction is not None):
        for check in compiled_rule.count_checks:
            key = (check.preference_index, check.index)
            target_key = (*key, check.target, condition.compare)
            if review is None and key in alerts:
                continue
            preference = ctx.compiled_schedule_spec.preferences[check.preference_index]
            if isinstance(preference, models.CompiledShiftCount):
                actual = sum(
                    coefficient
                    * solver.get_value(
                        ctx.offs[(d, check.index)] if s == constants.OFF_sid else ctx.shifts[(d, s, check.index)]
                    )
                    for d in preference.dates
                    for s, coefficient in preference.coefficients
                )
                person = str(ctx.scenario.people.items[check.index].id)
                day = ""
            else:
                assert isinstance(preference, models.CompiledShiftTypeRequirements)
                actual = staffing_expression(
                    lambda d, s, p: solver.get_value(ctx.shifts[(d, s, p)]),
                    len(ctx.scenario.people.items),
                    preference,
                    check.index,
                    check.staffing_group,
                )
                person = ""
                day = ctx.compiled_schedule_spec.dates[check.index].isoformat()
            below = condition.compare == "below"
            missed = actual < check.target if below else actual > check.target
            alert = missed and key not in alerts
            if review is None and not alert:
                continue
            single_targets = single_target_styles.get(target_key, [])
            axis, header = single_targets[0] if single_targets else (rule.type, rule.matchHeader)
            entry = {
                "type": condition.type,
                "axis": axis,
                "header": header,
                "index": check.index,
                "person": person,
                "date": day,
                "actual": int(actual),
                "target": check.target,
            }
            if alert:
                alerts[key] = entry
            # The review row describes the preference, so styles that compare in either direction share it.
            review_key = (*key, check.target)
            if (reviewed_entry := reviewed.get(review_key)) is not None:
                reviewed_entry["alert"] = reviewed_entry["alert"] or alert
                continue
            if review is not None:
                pref = ctx.scenario.preferences[check.preference_index]
                if isinstance(pref, models.ShiftCountPreference):
                    assert isinstance(preference, models.CompiledShiftCount)
                    wanted, weight = pref.weight > 0, pref.weight
                    hardness = "Hard" if math.isinf(weight) else "Soft"
                    symbol, holds = _SHIFT_COUNT_EXPRESSIONS[preference.expressions[0]]
                    requested = symbol.replace("T", str(check.target))
                    met_when = holds if wanted else _NEGATED_COMPARISONS[holds]
                else:
                    assert isinstance(pref, models.ShiftTypeRequirementsPreference)
                    # The solver keeps staffing between the required and preferred counts. It penalizes each
                    # person below the preferred count, so the staffing weight is negative but asks for staff.
                    required = pref.requiredNumPeople
                    upper = required if pref.preferredNumPeople is None else pref.preferredNumPeople
                    wanted = True
                    if check.target > required:
                        hardness, weight, met_when = "Soft", pref.weight, ">="
                    else:
                        hardness, weight, met_when = "Hard", None, "=" if check.target >= upper else ">="
                    requested = f"{_COMPARISON_SYMBOLS[met_when]} {check.target}"
                row = {
                    **entry,
                    "check": check,
                    "single_targets": [*review_counts.get(review_key, ()), *review_sums.get(review_key, ())],
                    "description": pref.description or "",
                    "wanted": wanted,
                    "requested": requested,
                    "met_when": met_when,
                    "hardness": hardness,
                    "weight": weight,
                    "alert": alert,
                }
                review.append(row)
                reviewed[review_key] = row
    return list(alerts.values()) if alert_styles else None


# Each shift count expression shows as written, with the comparison under which it holds.
# A squared deviation holds, and costs its weight, when the count differs from the target.
_SHIFT_COUNT_EXPRESSIONS = {
    "x >= T": ("≥ T", ">="),
    "x <= T": ("≤ T", "<="),
    "x > T": ("> T", ">"),
    "x < T": ("< T", "<"),
    "x = T": ("= T", "="),
    "|x - T|^2": ("|x - T|²", "<>"),
}
_NEGATED_COMPARISONS = {">=": "<", "<=": ">", ">": "<=", "<": ">=", "=": "<>", "<>": "="}
_COMPARISON_SYMBOLS = {">=": "≥", "<=": "≤", ">": ">", "<": "<", "=": "=", "<>": "≠"}
_COMPARISONS = {
    ">=": operator.ge,
    "<=": operator.le,
    ">": operator.gt,
    "<": operator.lt,
    "=": operator.eq,
    "<>": operator.ne,
}


def _combined_alerts(request_alerts, count_alerts) -> list[dict[str, Any]] | None:
    if request_alerts is None and count_alerts is None:
        return None
    return [*(request_alerts.values() if request_alerts is not None else ()), *(count_alerts or ())]


def find_alerts(ctx: Context) -> list[dict[str, Any]] | None:
    return _combined_alerts(_find_request_alerts(ctx), _find_count_alerts(ctx))


def _text_literal(value: str) -> str:
    # Excel caps each text constant at 255 characters. A long label
    # can use concatenated literals within the overall formula limit.
    parts = [value]
    if len(value.encode("utf-16-le")) > 510:
        parts = [value[i : i + 127] for i in range(0, len(value), 127)]
    return "&".join('"' + part.replace('"', '""') + '"' for part in parts)


def _check_formula_length(formula: str, location: str) -> str:
    # Count UTF-16 units in the complete expression, including Excel's leading equals sign.
    if 1 + len(formula.encode("utf-16-le")) // 2 > _MAX_EXCEL_FORMULA_LENGTH:
        raise InputValidationError(
            f"{location} exceeds the Excel formula length limit. Use shorter display values or match fewer values."
        )
    return formula


def _display_count_formula(
    cells: set[tuple[int, int]],
    counts: tuple[tuple[str, int], ...],
    match: tuple[int, tuple[str, ...]] | None = None,
) -> str | None:
    """Count display values in cells. With `match`, count only rows whose cell in column `match[0]` shows a value."""
    terms = []
    formula_length = 1  # Leading equals sign.
    for top, left, bottom, right in _cell_rectangles(cells):
        address = f"{get_column_letter(left)}{top}:{get_column_letter(right)}{bottom}"
        condition = ""
        if match is not None:
            # Each count row formula reads one date column, so the matched cells have the same rows.
            assert left == right
            match_address = f"{get_column_letter(match[0])}{top}:{get_column_letter(match[0])}{bottom}"
            exact = [f"EXACT({match_address},{_text_literal(value)})" for value in match[1]]
            # The values differ, so at most one EXACT is true in each row.
            condition = "," + ("+".join(exact) if len(exact) > 1 else f"--{exact[0]}")
        for value, weight in counts:
            if value == "":
                term = f'SUMPRODUCT(--({address}=""){condition})' if condition else f"COUNTBLANK({address})"
            else:
                literal = _text_literal(value)
                term = f"SUMPRODUCT(--ISTEXT({address}),--IFERROR(EXACT({address},{literal}),FALSE){condition})"
            if weight != 1:
                term = f"{weight}*{term}"
            formula_length += len(term.encode("utf-16-le")) // 2 + bool(terms)
            if formula_length > _MAX_EXCEL_FORMULA_LENGTH:
                return None
            terms.append(term)
    return "=" + ("+".join(terms) or "0")


def _fill_display_counts(
    df: pd.DataFrame,
    header: str,
    counts: tuple[tuple[str, int], ...],
    sources: dict[tuple[int, int], set[tuple[int, int]]],
    formulas: dict[tuple[int, int], str | ArrayFormula],
    match: tuple[int, tuple[str, ...]] | None = None,
) -> None:
    weights = dict(counts)
    match_text = any(weights)
    for (row, col), targets in sources.items():
        formula = _display_count_formula(targets, counts, match)
        if formula is None:
            raise InputValidationError(
                f"Live count {header!r} exceeds the Excel formula length limit. Reduce its targets or split it."
            )
        if (match_text or match) and targets:
            # Excel can implicitly intersect the ranges passed to EXACT in an
            # ordinary formula. Evaluate the full ranges with a single result cell.
            formulas[(row, col)] = ArrayFormula(ref=f"{get_column_letter(col)}{row}", text=formula)
        else:
            formulas[(row, col)] = formula
        df.iat[row - 1, col - 1] = sum(
            weights.get(_sanitize_excel_text(df.iat[r - 1, c - 1])[:32767], 0)
            for r, c in targets
            if match is None or _sanitize_excel_text(df.iat[r - 1, match[0] - 1]) in match[1]
        )


def _locate_count_review_cells(ctx, df, entries, layout, count_columns, count_rows, info_columns, person_id_cols):
    if not entries:
        return
    counts = {
        **{("column", count.rule.header): (index, count) for index, count in count_columns},
        **{("row", count.rule.header): (index, count) for index, count in count_rows},
    }
    display = ctx.compiled_schedule_spec.export.shift_display
    labels = {
        **{
            s: _sanitize_excel_text(display.get(s, str(shift.id)))[:32767]
            for s, shift in enumerate(ctx.scenario.shiftTypes.items)
        },
        constants.OFF_sid: _sanitize_excel_text(display.get(constants.OFF_sid, constants.OFF))[:32767],
    }
    role_values = {
        column.rule.header: tuple(map(_sanitize_excel_text, column.values))
        for _, column in info_columns
        if column.rule.type == "people display"
    }

    @cache
    def matches_preference(axis, header, preference_index, staffing_group):
        _, count = counts[(axis, header)]
        preference = ctx.compiled_schedule_spec.preferences[preference_index]
        if isinstance(preference, models.CompiledShiftCount):
            if set(count.dates) != set(preference.dates):
                return False
            weights = dict(preference.coefficients)
        else:
            assert isinstance(preference, models.CompiledShiftTypeRequirements)
            people = set(count.people)
            if match := count.rule.countColumnValues:
                values = role_values[match.header]
                people = {p for p in people if values[p] in match.values}
            qualified = preference.qualified_people
            if people != set(range(ctx.n_people) if qualified is None else qualified):
                return False
            weights = {s: weight for s, weight in preference.coefficients if s in staffing_group}
        # A shared display label can hide shifts that have different weights in the preference.
        display_weights = dict(count.display_counts)
        return all(display_weights.get(label, 0) == weights.get(s, 0) for s, label in labels.items())

    def cell_at(axis, header, index):
        axis_index, _ = counts[(axis, header)]
        if axis == "row":
            return axis_index + 1, layout.first_date_col + index
        return layout.people_row + index + 1, axis_index + 1

    for entry in entries:
        check = entry.pop("check")
        entry["cell"] = cell_at(entry["axis"], entry["header"], check.index)
        entry["live"] = False
        for axis, header in entry.pop("single_targets"):
            if matches_preference(axis, header, check.preference_index, check.staffing_group):
                row, col = cell_at(axis, header, check.index)
                if df.iat[row - 1, col - 1] == entry["actual"]:
                    entry.update(cell=(row, col), header=header, live=True)
                    break
        entry["person_col"] = person_id_cols[0] + 1 if entry["axis"] == "column" and person_id_cols else None


def position_export_columns(columns, date_count: int, history_days: int):
    """Resolve the date block, freeze marker and visible column spans to workbook positions."""
    placed = []
    next_col = first_date_col = frozen_cols = 0
    for column in columns:
        rule = column.rule
        if rule.type == "history" and not history_days:
            continue
        if rule.type == "freeze":
            frozen_cols = next_col
        elif rule.type == "dates":
            first_date_col = next_col
            next_col += date_count
        else:
            per_day = isinstance(rule, models.ExportHistoryColumn) and rule.displayFormat == "per-day"
            width = history_days if per_day else 1
            end = next_col + width
            placed.append((range(next_col, end), column))
            next_col = end
    return placed, first_date_col, frozen_cols, next_col


def get_people_versus_date_dataframe(ctx: Context, prettify: bool = False):
    scenario = ctx.scenario
    dates = ctx.compiled_schedule_spec.dates
    people = scenario.people.items
    shift_types = scenario.shiftTypes.items
    export = ctx.compiled_schedule_spec.export

    alerts = _find_request_alerts(ctx)
    count_review = []
    count_alerts = _find_count_alerts(ctx, count_review if prettify else None)
    all_alerts = _combined_alerts(alerts, count_alerts)
    row_rules = export.rows if prettify else models.PLAIN_EXPORT_ROWS
    request_matches = {}
    for index, entry in enumerate(export.formatting):
        if isinstance(entry.rule, models.ExportCellFormattingRule) and (condition := entry.rule.request_condition):
            request_matches[index] = list(
                _iter_matching_cell_preferences(
                    ctx,
                    target_people=set(entry.people),
                    target_dates=set(entry.dates),
                    target_shift_types=set(entry.shift_types),
                    condition=condition,
                )
            )
    legend = []
    if any(isinstance(entry, models.ExportRowBlock) and entry.type == "legends" for entry in row_rules):
        request_rules = []
        for index, matches in request_matches.items():
            rule = export.formatting[index].rule
            assert isinstance(rule, models.ExportCellFormattingRule) and rule.request_condition is not None
            request_rules.append((rule, rule.request_condition, {(d, p) for d, p, *_ in matches}))
        for rule, condition, cells in request_rules:
            # A rule that only counts alerts changes no cell, so the legend has nothing to show for it.
            if cells and any(getattr(rule, name, None) is not None for name in FORMATTING_STYLE_FIELDS):
                # An unweighted sample shows the general marking even if some cells also match a weight tier.
                styles = [
                    other
                    for other, other_condition, other_cells in request_rules
                    if other_condition.status in (None, condition.status)
                    and (other_condition.status is None or other_condition.weightRange == condition.weightRange)
                    and cells <= other_cells
                ]
                sample = {
                    "label": _request_legend_label(rule),
                    **_combined_legend_style(styles),
                    # Each sample identifies the rule that adds its underline.
                    "underline": bool(rule.underline),
                }
                if sample not in legend:
                    legend.append(sample)

        for compiled_rule in export.formatting:
            rule = compiled_rule.rule
            if not isinstance(rule, models.ExportCountTargetFormattingRule) or not compiled_rule.count_checks:
                continue
            if not rule.when or not any(getattr(rule, name, None) is not None for name in FORMATTING_STYLE_FIELDS):
                continue
            sample = {
                "label": rule.description or f"{rule.matchHeader} {rule.when[0].compare} target",
                **_combined_legend_style([rule]),
                "underline": bool(rule.underline),
            }
            if sample not in legend:
                legend.append(sample)

    header_row = people_row = 0
    result_row = legend_row = alert_total_row = None
    frozen_rows = 0
    inline_legend = range(0)
    count_rows = []
    row_count = 0
    for index, entry in enumerate(row_rules):
        if isinstance(entry, models.CompiledExportExtraRow):
            count_rows.append((row_count, entry))
            row_count += 1
        elif entry.type == "header":
            header_row = row_count
            row_count += 2
        elif entry.type == "people":
            people_row = row_count
            row_count += len(people)
        elif entry.type == "optimization results":
            result_row = row_count
            row_count += 2
        elif entry.type == "alert total":
            if all_alerts is not None:
                alert_total_row = row_count
                row_count += 1
        elif entry.type == "empty":
            row_count += 1
        elif entry.type == "freeze":
            frozen_rows = row_count
        elif index == len(row_rules) - 1:
            legend_row = row_count if legend else None
            # The spacer directly before trailing legends sits outside the print area.
            previous_row = row_rules[index - 1] if index else None
            if isinstance(previous_row, models.ExportRowBlock) and previous_row.type == "empty":
                row_count -= 1
        elif legend:
            legend_row = row_count
            inline_legend = range(row_count, row_count + len(legend))
            row_count = inline_legend.stop

    columns = export.columns if prettify else _PLAIN_COLUMNS
    history_days = max((len(person.history or ()) for person in people), default=0) if prettify else 0
    placed, first_date_col, frozen_cols, column_count = position_export_columns(columns, len(dates), history_days)
    count_columns = [
        (span.start, column) for span, column in placed if isinstance(column, models.CompiledExportExtraColumn)
    ]
    empty_columns = tuple(span.start for span, column in placed if column.rule.type == "empty")
    info_columns = [
        (span, column)
        for span, column in placed
        if isinstance(column, models.CompiledExportLeadingColumn) and column.rule.type != "empty"
    ]
    person_id_cols = tuple(span.start for span, column in info_columns if column.rule.type == "person id")
    history_cols = tuple(col for span, column in info_columns if column.rule.type == "history" for col in span)
    # A count row needs a label outside the date columns, even when Dates starts in column A.
    count_label_col = 0
    while count_label_col in empty_columns or first_date_col <= count_label_col < first_date_col + len(dates):
        count_label_col += 1
    last_info_col = max((span.stop for span, _ in info_columns), default=0)
    if count_rows:
        last_info_col = max(last_info_col, count_label_col + 1)
    layout = ScheduleSheetLayout(
        len(people),
        len(dates),
        first_date_col + 1,
        frozen_cols=frozen_cols,
        person_id_cols=person_id_cols,
        last_info_col=last_info_col,
        header_row=header_row,
        people_row=people_row,
        result_row=result_row,
        inline_legend=inline_legend,
        legend_row=legend_row,
        frozen_rows=frozen_rows,
        empty_columns=empty_columns,
        min_person_id_width=compat.minimum_restored_name_width(scenario.appVersion),
    )
    people_end = people_row + len(people)

    formulas: dict[tuple[int, int], str | ArrayFormula] = {}

    df = pd.DataFrame(
        "",
        index=range(row_count),
        columns=range(max(layout.footer_value_col, column_count, last_info_col)),
        # We could cast every write to str, but object dtype is much simpler for mixed cells.
        dtype=object,
    )

    # The weekday labels in a prettified workbook do not depend on the server locale.
    weekdays = None
    if prettify:
        date_rule = next(column.rule for column in columns if isinstance(column.rule, models.ExportDatesColumn))
        weekdays = (
            ("一", "二", "三", "四", "五", "六", "日")
            if date_rule.weekdayLabels == "zh-TW"
            else ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
        )
    for d, (day, label) in enumerate(zip(dates, _date_labels(dates), strict=True)):
        col_idx = first_date_col + d
        df.iloc[header_row, col_idx] = label
        df.iloc[header_row + 1, col_idx] = weekdays[day.weekday()] if weekdays is not None else day.strftime("%a")

    # Fill person information columns. The first header row holds each column name.
    # History reads like the roster, so it uses the same display values as the date cells.
    # A blank day off shows OFF, because a blank History cell can also mean no history.
    display = export.shift_display if prettify else export.default_shift_display
    history_labels = {str(item.id): display.get(s, str(item.id)) for s, item in enumerate(shift_types)}
    history_labels[constants.OFF] = display.get(constants.OFF_sid) or constants.OFF
    for span, column in info_columns:
        rule = column.rule
        assert isinstance(
            rule, models.ExportPersonIdColumn | models.ExportPeopleDisplayColumn | models.ExportHistoryColumn
        )
        df.iloc[header_row, span.start] = rule.header
        if rule.type == "history" and rule.displayFormat == "per-day":
            for offset, col in enumerate(span):
                df.iloc[header_row + 1, col] = f"H-{len(span) - offset}"
            for p, person in enumerate(people):
                history = person.history or []
                start = span.stop - len(history)
                for offset, shift in enumerate(history):
                    df.iloc[people_row + p, start + offset] = history_labels[str(shift)]
            continue
        for p, person in enumerate(people):
            if rule.type == "person id":
                value = person.id
            elif rule.type == "history":
                history = [history_labels[str(shift)] for shift in person.history or []]
                value = (
                    # A blank display value becomes a space, so the count still has a visible target.
                    "".join(f"{sum(1 for _ in run)}{label or ' '}" for label, run in groupby(history))
                    if rule.displayFormat == "compact"
                    else ",".join(history)
                )
            else:
                value = column.values[p]
            df.iloc[people_row + p, span.start] = value

    # Request Review rows: each individual request.
    review_requests: dict[tuple[int, int, int], tuple] = {}
    alert_only_requests = set()
    if prettify:
        individual = models.ExportShiftRequestCondition(type="shiftRequest", requestShape=["person-item-to-date-item"])
        for d, p, pref, requested_shift_types, requested_shift_type in _iter_matching_cell_preferences(
            ctx,
            target_people=set(range(len(people))),
            target_dates=set(range(len(dates))),
            target_shift_types={*range(ctx.n_shift_types), constants.OFF_sid},
            condition=individual,
        ):
            review_requests.setdefault((d, p, id(pref)), (pref, requested_shift_types, requested_shift_type))
        if alerts:
            for matches in request_matches.values():
                for d, p, pref, requested_shift_types, requested_shift_type in matches:
                    key = (d, p, id(pref))
                    if key in alerts and key not in review_requests:
                        review_requests[key] = (pref, requested_shift_types, requested_shift_type)
                        alert_only_requests.add(key)

    # Set cell values based on solver results
    solver = ctx.solver
    assert solver is not None

    # Keep the exact shift IDs of every prettified workbook, because display rules and edits can hide them.
    original_assignments = [[] for _ in people] if prettify else None
    for d in range(len(dates)):
        for p in range(len(people)):
            col_idx = first_date_col + d
            assert df.iloc[people_row + p, col_idx] == ""
            assignments = [s for s in range(ctx.n_shift_types) if solver.get_value(ctx.shifts[(d, s, p)]) == 1]
            original_ids = [str(shift_types[s].id) for s in assignments]
            cell_value = ", ".join(
                display.get(s, shift_id) for s, shift_id in zip(assignments, original_ids, strict=True)
            )
            if not assignments:
                cell_value = display.get(constants.OFF_sid, constants.OFF)
            if original_assignments is not None:
                original_assignments[p].append(original_ids or [constants.OFF])
            df.iloc[people_row + p, col_idx] = cell_value

    request_review = []
    for (d, p, pref_id), (pref, requested_shift_types, requested_shift_type) in sorted(
        review_requests.items(), key=lambda item: (item[0][1], item[0][0])
    ):
        cell = (people_row + p + 1, first_date_col + d + 1)
        request_review.append(
            {
                "cell": cell,
                "person_col": person_id_cols[0] + 1 if person_id_cols else None,
                "person_id": str(people[p].id),
                "date": dates[d].isoformat(),
                "description": pref.description or "",
                "wanted": pref.weight > 0,
                "requested": requested_shift_type,
                "display_values": _requested_display_values(ctx, display, requested_shift_types),
                "weight": pref.weight,
                **({"alert": (d, p, pref_id) in alerts} if alerts is not None else {}),
                **({"alert_only": True} if (d, p, pref_id) in alert_only_requests else {}),
            }
        )

    objective_value = solver.get_objective_value()
    if result_row is not None:
        df.iloc[result_row, layout.label_col] = "Score"
        df.iloc[result_row, layout.footer_value_col - 1] = objective_value
        df.iloc[result_row + 1, layout.label_col] = "Status"
        df.iloc[result_row + 1, layout.footer_value_col - 1] = ctx.solver_status

    if alert_total_row is not None and all_alerts is not None:
        df.iloc[alert_total_row, layout.label_col] = "Alerts at export"
        df.iloc[alert_total_row, layout.footer_value_col - 1] = len(all_alerts)

    # Sanity check with offs variables
    if not prettify:
        for d, p in ctx.offs:
            col_idx = first_date_col + d
            if solver.get_value(ctx.offs[(d, p)]) == 1:
                assert df.iloc[people_row + p, col_idx] == ""
            else:
                assert df.iloc[people_row + p, col_idx] != ""

    if prettify:
        for col_idx, compiled_rule in count_columns:
            df.iloc[header_row + 1, col_idx] = compiled_rule.rule.header
            sources = {
                (row, col_idx + 1): {(row, first_date_col + d + 1) for d in compiled_rule.dates}
                for row in range(people_row + 1, people_end + 1)
            }
            _fill_display_counts(df, compiled_rule.rule.header, compiled_rule.display_counts, sources, formulas)

        # Validation makes these headers unique when a count row matches one.
        display_cols = {
            column.rule.header: span.start + 1 for span, column in info_columns if column.rule.type == "people display"
        }
        for row_idx, compiled_rule in count_rows:
            rule = compiled_rule.rule
            df.iloc[row_idx, count_label_col] = rule.header
            sources = {
                (row_idx + 1, col): {(people_row + p + 1, col) for p in compiled_rule.people}
                for col in range(first_date_col + 1, first_date_col + len(dates) + 1)
            }
            match = None
            if rule.countColumnValues is not None:
                match = (display_cols[rule.countColumnValues.header], tuple(rule.countColumnValues.values))
            _fill_display_counts(df, rule.header, compiled_rule.display_counts, sources, formulas, match)

    count_index = {}
    if prettify:
        count_index = {
            **{("column", compiled.rule.header): index for index, compiled in count_columns},
            **{("row", compiled.rule.header): index for index, compiled in count_rows},
        }
        _locate_count_review_cells(
            ctx, df, count_review, layout, count_columns, count_rows, info_columns, person_id_cols
        )

    # Apply default styling and borders if prettify is enabled
    if prettify:
        # Create a styler object to apply conditional formatting
        def apply_styling(df):
            # Create a style DataFrame with the same shape as the original
            style_df = pd.DataFrame("", index=df.index, columns=df.columns)

            # Apply center alignment to all cells
            for row_idx in range(len(df)):
                for col_idx in range(len(df.columns)):
                    style_df.iloc[row_idx, col_idx] = "text-align: center"

            horizontal_borders = {header_row + 1, people_end - 1}
            if result_row is not None:
                horizontal_borders.add(result_row + 1)
            count_positions = {row for row, _ in count_rows}
            horizontal_borders.update(row for row in count_positions if row + 1 not in count_positions)

            # Separate the dates and person information from adjacent columns.
            date_col_end = first_date_col + len(dates) - 1
            vertical_border_cols = {
                *range(first_date_col),
                *(col for span, _ in info_columns for col in span),
                date_col_end,
                column_count - 1,
            }

            # Apply borders to all cells, then add specific border styles
            for row_idx in range(len(df)):
                for col_idx in range(len(df.columns)):
                    base_style = style_df.iloc[row_idx, col_idx]
                    borders = []

                    if row_idx in layout.inline_legend:
                        continue
                    if row_idx in horizontal_borders:
                        borders.append("border-bottom: 2px solid #374151")

                    # Add vertical borders
                    if col_idx in vertical_border_cols:
                        borders.append("border-right: 2px solid #374151")

                    # Combine base style with borders
                    if borders:
                        border_style = "; ".join(borders)
                        if base_style:
                            style_df.iloc[row_idx, col_idx] = f"{base_style}; {border_style}"
                        else:
                            style_df.iloc[row_idx, col_idx] = border_style

            return style_df

        # Apply the styling and return the styled DataFrame
        styled_df = df.style.apply(lambda x: apply_styling(df), axis=None)
        style_info, conditional_styles = _build_custom_export_style_info(
            ctx,
            len(df.index),
            len(df.columns),
            layout,
            first_date_col,
            person_id_cols,
            history_cols,
            display,
            request_matches,
            display_values=True,
            count_index=count_index,
        )
        for col_idx, compiled_rule in count_columns:
            rule = compiled_rule.rule
            if rule.rightBorderColor:
                for row_idx in range(len(df.index)):
                    style_info.setdefault((row_idx + 1, col_idx + 1), {})["rightBorderColor"] = rule.rightBorderColor
        for row_idx, compiled_rule in count_rows:
            rule = compiled_rule.rule
            if rule.bottomBorderColor:
                for col_idx in range(len(df.columns)):
                    style_info.setdefault((row_idx + 1, col_idx + 1), {})["bottomBorderColor"] = rule.bottomBorderColor
        info = {"styles": style_info, "layout": layout}
        if formulas:
            info["display_count_formulas"] = formulas
        if conditional_styles:
            info["conditional_styles"] = conditional_styles
        if count_review:
            info["count_review"] = count_review
        if legend:
            info["legend"] = legend
        if request_review:
            info["request_review"] = request_review
        if all_alerts is not None:
            info["alerts"] = all_alerts
        if original_assignments is not None:
            info["original_assignments"] = (
                [str(person.id) for person in people],
                dates,
                original_assignments,
                objective_value,
                ctx.solver_status,
            )
        return styled_df, compat.adapt_tagged_workbook_info(info, df, scenario.appVersion)

    # Plain output shows the original shift IDs, so display value colors do not apply.
    style_info, conditional_styles = _build_custom_export_style_info(
        ctx,
        len(df.index),
        len(df.columns),
        layout,
        first_date_col,
        person_id_cols,
        history_cols,
        display,
        request_matches,
    )
    info = {"styles": style_info, "layout": layout}
    if conditional_styles:
        info["conditional_styles"] = conditional_styles
    if all_alerts is not None:
        info["alerts"] = all_alerts
    return df, info


def _wide_character_placeholder(text: str) -> str:
    return "".join("XX" if ch in "MWmw" or east_asian_width(ch) in {"F", "W"} else ch for ch in text)


def _content_column_width(cells, *, padding: float = 2) -> float:
    lines = (line for cell in cells if cell.value is not None for line in str(cell.value).splitlines())
    return min(255, padding + max((len(_wide_character_placeholder(line)) for line in lines), default=0))


def _set_schedule_print_layout(ws, layout: ScheduleSheetLayout) -> int:
    first_date_col = layout.first_date_col
    last_date_col = first_date_col + layout.date_count - 1
    last_print_col = max(last_date_col, layout.footer_value_col, layout.last_info_col)
    ws.print_area = f"A1:{get_column_letter(last_print_col)}{ws.max_row}"
    ws.print_title_rows = f"{layout.header_row + 1}:{layout.header_row + 2}"
    # Rows can separate the headers from the assignments, so name the first assignment row.
    # Person ID restoration reads this name.
    ws.defined_names.add(
        DefinedName(
            constants.ROSTER_PEOPLE_NAME,
            attr_text=f"{quote_sheetname(ws.title)}!$A${layout.people_row + 1}",
            hidden=True,
        )
    )
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    compat.keep_page_setup_readable_by_exceljs(ws)
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0

    footer_rows = () if layout.result_row is None else (layout.result_row + 1, layout.result_row + 2)
    date_cells = (
        cell
        for row in ws.iter_rows(min_col=first_date_col, max_col=last_date_col)
        for cell in row
        if cell.row not in footer_rows
    )
    # Keep the usual width for day and weekday labels. Longer values widen the whole block.
    date_width = max(4.5, _content_column_width(date_cells, padding=0.5))
    if footer_rows and layout.date_count == 1 and layout.footer_value_col == first_date_col:
        footer_cells = [ws.cell(row, first_date_col) for row in footer_rows]
        date_width = max(date_width, _content_column_width(footer_cells))
    # The legend is written later so its labels never set a column width.
    for col, cells in enumerate(ws.iter_cols(), start=1):
        letter = get_column_letter(col)
        if first_date_col <= col <= last_date_col:
            width = date_width
        else:
            width = _content_column_width(cells)
            if col - 1 in layout.person_id_cols:
                width = max(layout.min_person_id_width, width)
        ws.column_dimensions[letter].width = width

    # Keep long numbers and status text visible without widening the date grid.
    if layout.footer_value_col <= last_date_col:
        for row in footer_rows:
            value = ws.cell(row, layout.footer_value_col).value
            value_width = len(_wide_character_placeholder(str(value)))
            if value_width > date_width:
                end_col = min(last_date_col, layout.footer_value_col + ceil((value_width + 2) / date_width) - 1)
                ws.merge_cells(start_row=row, start_column=layout.footer_value_col, end_row=row, end_column=end_col)

    # Fit longer entries on one line at the worksheet's existing row height.
    for row in ws.iter_rows(max_col=last_print_col):
        for cell in row:
            if cell.value is not None:
                alignment = copy(cell.alignment)
                alignment.wrap_text = None
                alignment.shrink_to_fit = True
                alignment.indent = 0
                cell.alignment = alignment

    return last_print_col


def _set_schedule_print_frame(ws, last_date_col: int, style_info):
    # XLSX margins use inches. Leave a 5 mm offset on each side for printing.
    margin = 5 / 25.4
    ws.page_margins.left = ws.page_margins.right = margin
    ws.page_margins.top = ws.page_margins.bottom = margin

    black = Side(style="medium", color="FF000000")

    def set_edge(cell, edge):
        styles = style_info.get((cell.row, cell.column), {})
        if styles.get("borderColor") or styles.get(f"{edge}BorderColor"):
            return
        border = copy(cell.border)
        setattr(border, edge, black)
        cell.border = border

    last_row = ws.max_row
    for col in range(1, last_date_col + 1):
        set_edge(ws.cell(1, col), "top")
        set_edge(ws.cell(last_row, col), "bottom")
    for row in range(1, last_row + 1):
        set_edge(ws.cell(row, 1), "left")
        set_edge(ws.cell(row, last_date_col), "right")


def _sanitize_excel_text(value):
    """Strip XML-illegal ASCII control characters so openpyxl export cannot crash."""
    if isinstance(value, str) and ILLEGAL_CHARACTERS_RE.search(value):
        return ILLEGAL_CHARACTERS_RE.sub("", value)
    return value


def _save_workbook(workbook: Workbook, output_buffer, caches: dict[Worksheet, dict[str, int | str]]) -> None:
    """Save the workbook with the export-time result of each formula."""
    source_buffer = BytesIO()
    workbook.save(source_buffer)
    if not caches:
        output_buffer.write(source_buffer.getvalue())
        return
    output = BytesIO()
    with ZipFile(source_buffer) as source, ZipFile(output, "w") as target:
        documents = {}
        # openpyxl writes the formula and an empty value element. Supply the export-time
        # results, preserving each worksheet's namespaces and formula metadata.
        for sheet, cached in caches.items():
            part = sheet.path.lstrip("/")
            document = documents[part] = parseString(source.read(part))
            pending = cached.copy()
            for cell in document.getElementsByTagNameNS(SHEET_MAIN_NS, "c"):
                address = cell.getAttribute("r")
                if address not in pending:
                    continue
                values = cell.getElementsByTagNameNS(SHEET_MAIN_NS, "v")
                if not values or not cell.getElementsByTagNameNS(SHEET_MAIN_NS, "f"):
                    raise ValueError(f"Missing formula or value element at {address}")
                result = pending.pop(address)
                if isinstance(result, str):
                    cell.setAttribute("t", "str")
                value = values[0]
                while value.firstChild is not None:
                    value.removeChild(value.firstChild)
                value.appendChild(document.createTextNode(str(result)))
            if pending:
                raise ValueError(f"Missing formula cells in worksheet {sheet.title}: {', '.join(pending)}")
        for info in source.infolist():
            document = documents.get(info.filename)
            target.writestr(info, document.toxml(encoding="utf-8") if document else source.read(info))
        for document in documents.values():
            document.unlink()
    output_buffer.write(output.getvalue())


def export_to_excel(df, output_buffer, cell_export_info=None):
    """
    Export DataFrame to Excel. Freeze the layout's header rows and leading columns, or B3 without a layout.
    Apply configured cell styles. Keep all user text literal in every sheet.

    Args:
        output_buffer: BytesIO buffer to write to
        cell_export_info: Dictionary containing styles and layout from dataframe export
    """

    # Write to a temporary BytesIO buffer first. `df` may be a DataFrame or a Styler.
    if hasattr(df, "data") and isinstance(df.data, pd.DataFrame):
        safe_df = copy(df)
        safe_df.data = df.data.map(_sanitize_excel_text)
    else:
        safe_df = df.map(_sanitize_excel_text)
    temp_buffer = BytesIO()
    safe_df.to_excel(temp_buffer, sheet_name=constants.SCHEDULE_SHEET, index=False, header=False, engine="openpyxl")
    temp_buffer.seek(0)

    # Load the workbook to apply additional formatting
    wb = load_workbook(temp_buffer)
    ws = wb.active

    style_info = {}
    last_date_col = None
    original_assignments = None
    layout = None
    if cell_export_info is not None:
        supported_keys = {
            "styles",
            "layout",
            "original_assignments",
            "conditional_styles",
            "display_count_formulas",
            "legend",
            "request_review",
            "count_review",
            "tagged_request_notes",
            # Alerts describe the solve. The workbook marks requests with styles instead.
            "alerts",
        }
        if not isinstance(cell_export_info, dict) or not supported_keys.issuperset(cell_export_info):
            raise ValueError(
                "cell_export_info must be a dictionary with optional 'styles', 'layout', "
                "'original_assignments', 'conditional_styles', 'display_count_formulas', 'legend', "
                "'request_review', 'count_review', 'tagged_request_notes' and 'alerts' keys"
            )
        style_info = cell_export_info.get("styles") or {}
        original_assignments = cell_export_info.get("original_assignments")
        layout = cell_export_info.get("layout")
        if layout is not None:
            last_date_col = _set_schedule_print_layout(ws, layout)
    # Set the panes once. openpyxl adds selections on each assignment, and Excel allows four.
    # Without a layout, freeze the two header rows and the person ID column.
    ws.freeze_panes = ws.cell(layout.frozen_rows + 1, layout.frozen_cols + 1).coordinate if layout is not None else "B3"
    compat.write_tagged_notes_sheet(wb, ws, (cell_export_info or {}).get("tagged_request_notes"))

    # Request Review reads live roster values and any visible Person ID column.
    request_review = (cell_export_info or {}).get("request_review") or []
    review_formulas: dict[str, tuple[str | ArrayFormula, int | str]] = {}
    review_ws = None
    if request_review:
        review_ws = wb.create_sheet(REQUEST_REVIEW_SHEET)
        show_alerts = "alert" in request_review[0]
        headers = [*REQUEST_REVIEW_HEADERS, *(["Alert at export"] if show_alerts else [])]
        review_ws.append(headers)
        review_ws.freeze_panes = "B2"
        widths = (10, 14, 12, 24, 8, 14, 14, 14, 10, 8, _REVIEW_WEIGHT_WIDTH, *((18,) if show_alerts else ()))
        for index, width in enumerate(widths, 1):
            letter = get_column_letter(index)
            review_ws.column_dimensions[letter].width = width

        schedule_sheet_name = ws.title.replace("'", "''")
        comparison_sheet = None
        comparison_ranges: dict[tuple[str, ...], str] = {}
        for entry in request_review:
            row_idx, col_idx = entry["cell"]
            roster_cell = ws.cell(row=row_idx, column=col_idx)
            person_col = entry["person_col"]
            if person_col is None:
                # Original Assignments can be sorted independently of the roster.
                person_ref = None
                person_name = entry["person_id"]
            else:
                person_cell = ws.cell(row=row_idx, column=person_col)
                person_ref = f"'{schedule_sheet_name}'!{person_cell.coordinate}"
                person_name = "" if person_cell.value is None else str(person_cell.value)
            roster_ref = f"'{schedule_sheet_name}'!{roster_cell.coordinate}"
            text = "" if roster_cell.value is None else str(roster_cell.value)
            values = entry["display_values"]
            matches = _text_matches_formula(roster_ref, values)
            unmet = f"NOT({matches})" if entry["wanted"] else matches
            weight = entry["weight"]
            review_ws.append(
                [
                    roster_cell.coordinate,
                    person_name if person_ref is None else None,
                    _sanitize_excel_text(entry["date"]),
                    _sanitize_excel_text(entry["description"]),
                    "Want" if entry["wanted"] else "Avoid",
                    _sanitize_excel_text(entry["requested"]),
                    _sanitize_excel_text(", ".join(value if value else "(blank)" for value in values)),
                    None,
                    None,
                    "Hard" if math.isinf(weight) else "Soft",
                    ("Infinity" if weight > 0 else "-Infinity") if math.isinf(weight) else weight,
                    *(["Yes" if entry["alert"] else "No"] if show_alerts else []),
                ]
            )
            review_row = review_ws.max_row
            review_ws.cell(review_row, 11).number_format = "0"
            link = review_ws.cell(row=review_row, column=1)
            link.hyperlink = f"#{roster_ref}"
            link.style = "Hyperlink"
            if person_ref is not None:
                review_formulas[f"B{review_row}"] = (f'{person_ref}&""', person_name)
            review_formulas[f"H{review_row}"] = (f'{roster_ref}&""', text)
            address = f"I{review_row}"
            status = f'IF({unmet},"Unmet","Met")'
            try:
                formula: str | ArrayFormula = _check_formula_length(status, f"Request Review {address}")
            except InputValidationError:
                if not entry.get("alert_only"):
                    raise
                # Keep the additional alert row live even when its values cannot fit in a formula.
                if comparison_sheet is None:
                    comparison_sheet = wb.create_sheet("Request Display Values")
                    comparison_sheet.sheet_state = "hidden"
                    comparison_sheet.append(["Requested display values"])
                key = tuple(values)
                if key not in comparison_ranges:
                    start = comparison_sheet.max_row + 1
                    for value in values:
                        comparison_sheet.append([value])
                    comparison_ranges[key] = (
                        f"{quote_sheetname(comparison_sheet.title)}!$A${start}:$A${comparison_sheet.max_row}"
                    )
                matches = f'SUMPRODUCT(--EXACT({roster_ref}&"",{comparison_ranges[key]}&""))>0'
                unmet = f"NOT({matches})" if entry["wanted"] else matches
                formula = ArrayFormula(ref=address, text=f'=IF({unmet},"Unmet","Met")')
            review_formulas[address] = (formula, _request_status(text, values, entry["wanted"]))
        review_ws.auto_filter.ref = review_ws.dimensions

    count_review = (cell_export_info or {}).get("count_review") or []
    review_formula_sheets = [(review_ws, review_formulas)]
    for axis, sheet_name in COUNT_REVIEW_SHEETS.items():
        entries = [entry for entry in count_review if entry["axis"] == axis]
        if not entries:
            continue
        count_ws = wb.create_sheet(sheet_name)
        count_review_formulas: dict[str, tuple[str | ArrayFormula, int | str]] = {}
        count_ws.append(["Cell", "Date" if axis == "row" else "Person", *COUNT_REVIEW_DETAIL_HEADERS])
        count_ws.freeze_panes = "B2"
        widths = (10, 14, 24, 26, 10, 12, 18, 16, 19, 10, _REVIEW_WEIGHT_WIDTH, 18)
        for index, width in enumerate(widths, 1):
            count_ws.column_dimensions[get_column_letter(index)].width = width
        for entry in entries:
            roster_cell = ws.cell(*entry["cell"])
            roster_ref = f"{quote_sheetname(ws.title)}!{roster_cell.coordinate}"
            met_when, target, actual = entry["met_when"], entry["target"], entry["actual"]
            status = "Met" if _COMPARISONS[met_when](actual, target) else "Unmet"
            weight = entry["weight"]
            if weight is not None and math.isinf(weight):
                weight = "Infinity" if weight > 0 else "-Infinity"
            count_ws.append(
                [
                    roster_cell.coordinate,
                    entry["date"] if axis == "row" else entry["person"],
                    _sanitize_excel_text(entry["description"]),
                    _sanitize_excel_text(entry["header"]),
                    "Want" if entry["wanted"] else "Avoid",
                    entry["requested"],
                    actual,
                    None if entry["live"] else "N/A",
                    None if entry["live"] else f"{status} at export",
                    entry["hardness"],
                    weight,
                    "Yes" if entry["alert"] else "No",
                ]
            )
            review_row = count_ws.max_row
            count_ws.cell(review_row, 11).number_format = "0"
            link = count_ws.cell(review_row, 1)
            link.hyperlink = f"#{roster_ref}"
            link.style = "Hyperlink"
            if entry["person_col"] is not None:
                person_cell = ws.cell(roster_cell.row, entry["person_col"])
                person_ref = f"{quote_sheetname(ws.title)}!{person_cell.coordinate}"
                person = "" if person_cell.value is None else str(person_cell.value)
                count_review_formulas[f"B{review_row}"] = (f'{person_ref}&""', person)
            if entry["live"]:
                current = f"H{review_row}"
                count_review_formulas[current] = (f'IF(ISNUMBER({roster_ref}),{roster_ref},"N/A")', actual)
                count_review_formulas[f"I{review_row}"] = (
                    f'IF(ISNUMBER({current}),IF({current}{met_when}{target},"Met","Unmet"),"Unavailable")',
                    status,
                )
        count_ws.auto_filter.ref = count_ws.dimensions
        review_formula_sheets.append((count_ws, count_review_formulas))

    # Apply custom export formatting styles.
    if style_info:
        for (row, col), styles in style_info.items():
            cell = ws.cell(row=row, column=col)

            background_color = styles.get("backgroundColor")
            if background_color == "none":
                cell.fill = PatternFill(fill_type=None)
            elif background_color:
                argb = f"FF{background_color[1:].upper()}"
                cell.fill = PatternFill(fill_type="solid", start_color=argb, end_color=argb)

            font_color = styles.get("fontColor")
            bold = styles.get("bold")
            underline = styles.get("underline")
            if font_color or bold is not None or underline is not None:
                updated_font = copy(cell.font)
                if font_color:
                    updated_font.color = f"FF{font_color[1:].upper()}"
                if bold is not None:
                    updated_font.bold = bold
                if underline is not None:
                    updated_font.underline = "single" if underline else None
                cell.font = updated_font

            border = _style_border(
                styles.get("borderColor"), styles.get("rightBorderColor"), styles.get("bottomBorderColor"), cell.border
            )
            if border is not None:
                cell.border = border

    # openpyxl gives each added rule a lower priority, so add the highest-priority style first.
    for style in (cell_export_info or {}).get("conditional_styles", ()):
        font = None
        # Excel's dialog offers only thin conditional borders. Excel and LibreOffice both draw thick ones.
        border = _style_border(style.border_color, style.right_border_color, style.bottom_border_color)
        fill = _request_fill(style.background_color, style.pattern_color)
        if style.font_color or style.bold is not None or style.underline is not None:
            underline_style = None
            if style.underline is not None:
                underline_style = "single" if style.underline else "none"
            font = ConditionalFont(
                color=f"FF{style.font_color[1:].upper()}" if style.font_color else None,
                bold=style.bold,
                underline=underline_style,
            )
        for min_row, min_col, max_row, max_col in style.ranges:
            anchor = f"{get_column_letter(min_col)}{min_row}"
            formula = _check_formula_length(
                _conditional_formula(style, anchor), f"Schedule {anchor} conditional format"
            )
            ws.conditional_formatting.add(
                f"{anchor}:{get_column_letter(max_col)}{max_row}",
                FormulaRule(formula=[formula], fill=fill, font=font, border=border),
            )

    if last_date_col is not None:
        _set_schedule_print_frame(ws, last_date_col, style_info)

    # Add the legends at their configured position. Trailing legends are outside the print area.
    legend = (cell_export_info or {}).get("legend") or ()
    if legend:
        row = layout.legend_row + 1 if layout and layout.legend_row is not None else ws.max_row + 2
        column = layout.label_col + 1 if layout else 1
        for entry in legend:
            cell = ws.cell(row=row, column=column, value=entry["label"])
            if layout and row - 1 in layout.inline_legend:
                cell.alignment = Alignment(horizontal="left")
            # The legend shows a removed fill as an unfilled cell.
            background_color = entry["backgroundColor"] if entry["backgroundColor"] != "none" else None
            fill = _request_fill(background_color, entry.get("patternColor"))
            if fill:
                cell.fill = fill
            color = f"FF{entry['fontColor'][1:].upper()}" if entry["fontColor"] else None
            cell.font = Font(bold=bool(entry["bold"]), underline="single" if entry["underline"] else None, color=color)
            border = _style_border(entry.get("borderColor"), entry["rightBorderColor"], entry["bottomBorderColor"])
            if border is not None:
                cell.border = border
            row += 1

    if original_assignments is not None:
        people_ids, dates, assignments, score, status = original_assignments
        original_ws = wb.create_sheet(constants.ORIGINAL_ASSIGNMENTS_SHEET)
        original_ws.append(["Person ID", *_date_labels(dates)])
        for person_id, person_assignments in zip(people_ids, assignments, strict=True):
            values = [person_id]
            for shift_ids in person_assignments:
                # Reserve leading "[" for JSON arrays, including single IDs that start with it.
                if len(shift_ids) == 1 and shift_ids[0] and not shift_ids[0].startswith("["):
                    values.append(shift_ids[0])
                else:
                    values.append(json.dumps(shift_ids, ensure_ascii=False))
            if any(len(value) > 32767 for value in values):
                raise ValueError("Original assignments exceed the XLSX cell text limit")
            original_ws.append(values)
        original_ws.freeze_panes = "B2"
        last_date_col = len(dates) + 1
        original_ws.auto_filter.ref = f"A1:{get_column_letter(last_date_col)}{original_ws.max_row}"
        # Keep sorting across whole rows and clear the date headers of filter buttons.
        original_ws.auto_filter.filterColumn = [
            FilterColumn(colId=col, hiddenButton=True, showButton=False) for col in range(1, last_date_col)
        ]
        for header in original_ws[1][1:]:
            header.alignment = Alignment(horizontal="center")
        original_ws.column_dimensions["A"].width = _content_column_width(original_ws["A"])
        date_columns = list(original_ws.iter_cols(min_col=2))
        date_width = max(
            max(_content_column_width(col[:1]) + 2, _content_column_width(col[1:])) for col in date_columns
        )
        for col in date_columns:
            original_ws.column_dimensions[col[0].column_letter].width = date_width

        original_ws.append([])
        for label, value in (("Score", score), ("Status", status)):
            original_ws.append([label, value])
            row = original_ws.max_row
            span = ceil(_content_column_width([original_ws.cell(row, 2)]) / date_width)
            if span > 1:
                original_ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=span + 1)

        # Keep the full dates available to readers even when the visible labels are abbreviated.
        original_ws.append(["Full dates", *(day.isoformat() for day in dates)])
        original_ws.row_dimensions[original_ws.max_row].hidden = True

        version_ws = wb.create_sheet("Version")
        version_ws.append([get_app_version()])
        version_ws.column_dimensions["A"].width = _content_column_width(version_ws["A"])

    # Schedule and review text must remain literal, including strings that Excel
    # or the writer recognizes as formulas or error values. Preserve other types.
    for sheet in wb.worksheets:
        for row in sheet:
            for cell in row:
                if isinstance(cell.value, str):
                    cell.data_type = "s"

    # Insert only formulas built from validated rules after protecting all user text.
    formulas = (cell_export_info or {}).get("display_count_formulas", {})
    caches: dict[Worksheet, dict[str, int | str]] = {}
    if formulas:
        cached_counts = caches.setdefault(ws, {})
        for (row, col), formula in formulas.items():
            cell = ws.cell(row, col)
            if type(cell.value) is not int:
                raise ValueError(f"Expected an integer count at {cell.coordinate}")
            cached_counts[cell.coordinate] = cell.value
            cell.value = formula
    for sheet, sheet_formulas in review_formula_sheets:
        if sheet_formulas:
            assert sheet is not None
            cached_values = caches.setdefault(sheet, {})
            for address, (formula, cached) in sheet_formulas.items():
                sheet[address] = f"={formula}" if isinstance(formula, str) else formula
                cached_values[address] = cached
    if caches:
        wb.calculation = CalcProperties(calcMode="auto", fullCalcOnLoad=True)
    _save_workbook(wb, output_buffer, caches)
    output_buffer.seek(0)


def export_to_csv(df, output_buffer):
    """
    Export DataFrame to CSV with UTF-8 BOM for Excel compatibility.

    Args:
        output_buffer: BytesIO buffer to write to (use BytesIO for proper encoding handling)
    """
    # Write CSV to a StringIO first to get text, then encode with BOM
    temp_buffer = StringIO()
    df.to_csv(temp_buffer, index=False, header=False, lineterminator="\n")
    temp_buffer.seek(0)

    # Encode with UTF-8 BOM and write to output buffer
    csv_content = temp_buffer.getvalue()
    output_buffer.write(csv_content.encode("utf-8-sig"))
    output_buffer.seek(0)
