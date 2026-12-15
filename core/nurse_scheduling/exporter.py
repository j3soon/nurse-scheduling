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
from collections.abc import Sequence
from copy import copy
from dataclasses import dataclass
from datetime import date
from io import BytesIO, StringIO
from math import ceil
from unicodedata import east_asian_width
from xml.dom.minidom import parseString
from zipfile import ZipFile

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill
from openpyxl.styles.borders import Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.properties import CalcProperties
from openpyxl.worksheet.filters import FilterColumn
from openpyxl.worksheet.formula import ArrayFormula
from openpyxl.worksheet.worksheet import Worksheet
from openpyxl.xml.constants import SHEET_MAIN_NS

from . import constants, models
from .context import Context
from .errors import InputValidationError
from .version import get_app_version

# Person IDs stay visible while the dates scroll. History follows when a person has history.
_DEFAULT_LEADING_COLUMNS = (
    models.CompiledExportLeadingColumn(models.ExportPersonIdColumn(type="person id")),
    models.CompiledExportLeadingColumn(models.ExportFreezeColumn(type="freeze")),
    models.CompiledExportLeadingColumn(models.ExportHistoryColumn(type="history")),
)


def _date_labels(dates: Sequence[date]) -> list[int | str]:
    if dates[0].year != dates[-1].year:
        return [f"{day.year}/{day.month}/{day.day}" for day in dates]
    if dates[0].month != dates[-1].month:
        return [f"{day.month}/{day.day}" for day in dates]
    return [day.day for day in dates]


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


@dataclass(frozen=True)
class ConditionalCellStyle:
    """An Excel conditional format that colors cells whose text equals a display value."""

    # 1-based (min_row, min_col, max_row, max_col) rectangles.
    ranges: tuple[tuple[int, int, int, int], ...]
    display_values: tuple[str, ...]
    background_color: str | None = None
    font_color: str | None = None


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


def _get_font_color_for_background(hex_color: str) -> str:
    """Return ARGB font color (black/white) for readable contrast on a hex background."""
    r = int(hex_color[1:3], 16)
    g = int(hex_color[3:5], 16)
    b = int(hex_color[5:7], 16)
    luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    # Match frontend threshold used in getPickerDisplay().
    return "FF000000" if luminance > 0.6 else "FFFFFFFF"


def _build_custom_export_style_info(
    ctx: Context,
    n_rows: int,
    n_cols: int,
    n_leading_rows: int,
    first_date_col: int,
    person_id_cols: tuple[int, ...],
    history_cols: tuple[int, ...],
    display_values: bool = False,
):
    """Build cell-level style overrides from the scenario export rules.

    Return the fixed styles and the conditional styles for display value rules,
    with the highest-priority conditional style first.
    """
    style_map = {}
    # The last rule index that set each fixed (cell, property) style.
    property_order = {}
    rule_index = 0

    def set_style(
        row_idx: int,
        col_idx: int,
        background_color: str | None,
        bottom_border_color: str | None,
        right_border_color: str | None,
        font_color: str | None,
    ):
        if row_idx < 0 or row_idx >= n_rows or col_idx < 0 or col_idx >= n_cols:
            return
        key = (row_idx + 1, col_idx + 1)  # Store in 1-based Excel coordinates
        if key not in style_map:
            style_map[key] = {}
        for name, value in (
            ("backgroundColor", background_color),
            ("bottomBorderColor", bottom_border_color),
            ("rightBorderColor", right_border_color),
            ("fontColor", font_color),
        ):
            if value:
                property_order[(key, name)] = rule_index
        if background_color:
            style_map[key]["backgroundColor"] = background_color
        if bottom_border_color:
            style_map[key]["bottomBorderColor"] = bottom_border_color
        if right_border_color:
            style_map[key]["rightBorderColor"] = right_border_color
        if font_color:
            style_map[key]["fontColor"] = font_color

    display_value_rules = []
    for rule_index, compiled_rule in enumerate(ctx.compiled_schedule_spec.export.formatting):
        rule = compiled_rule.rule
        target_people = set(compiled_rule.people)
        target_dates = set(compiled_rule.dates)
        target_shift_types = set(compiled_rule.shift_types)

        if rule.type == "cell" and rule.displayValues:
            if display_values:
                display_value_rules.append((rule_index, rule, target_people, target_dates))
        elif rule.type == "row":
            for p in target_people:
                row_idx = n_leading_rows + p
                for col_idx in range(n_cols):
                    set_style(
                        row_idx,
                        col_idx,
                        rule.backgroundColor,
                        rule.bottomBorderColor,
                        rule.rightBorderColor,
                        rule.fontColor,
                    )

        elif rule.type == "people header":
            for p in target_people:
                row_idx = n_leading_rows + p
                for col_idx in person_id_cols:
                    set_style(
                        row_idx,
                        col_idx,
                        rule.backgroundColor,
                        rule.bottomBorderColor,
                        rule.rightBorderColor,
                        rule.fontColor,
                    )

        elif rule.type == "column":
            score_row_idx = n_leading_rows + ctx.n_people
            status_row_idx = score_row_idx + 1
            for d in target_dates:
                col_idx = first_date_col + d
                for row_idx in range(n_rows):
                    if row_idx in (score_row_idx, status_row_idx):
                        # Skip styling for score/status summary rows since they are not part of the main schedule grid and should not be affected by column styles.
                        continue
                    set_style(
                        row_idx,
                        col_idx,
                        rule.backgroundColor,
                        rule.bottomBorderColor,
                        rule.rightBorderColor,
                        rule.fontColor,
                    )

        elif rule.type == "date header":
            for d in target_dates:
                col_idx = first_date_col + d
                set_style(
                    0,
                    col_idx,
                    rule.backgroundColor,
                    rule.bottomBorderColor,
                    rule.rightBorderColor,
                    rule.fontColor,
                )

        elif rule.type == "history header":
            for col_idx in history_cols:
                set_style(
                    0,
                    col_idx,
                    rule.backgroundColor,
                    rule.bottomBorderColor,
                    rule.rightBorderColor,
                    rule.fontColor,
                )

        elif rule.type == "cell":
            if rule.when:
                for d, p, _pref, _requested_shift_type in _iter_matching_cell_preferences(
                    ctx,
                    target_people=target_people,
                    target_dates=target_dates,
                    target_shift_types=target_shift_types,
                    condition=rule.when,
                ):
                    row_idx = n_leading_rows + p
                    col_idx = first_date_col + d
                    set_style(
                        row_idx,
                        col_idx,
                        rule.backgroundColor,
                        rule.bottomBorderColor,
                        rule.rightBorderColor,
                        rule.fontColor,
                    )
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
                        row_idx = n_leading_rows + p
                        col_idx = first_date_col + d
                        set_style(
                            row_idx,
                            col_idx,
                            rule.backgroundColor,
                            rule.bottomBorderColor,
                            rule.rightBorderColor,
                            rule.fontColor,
                        )

        elif rule.type == "history":
            for p in target_people:
                row_idx = n_leading_rows + p
                for col_idx in history_cols:
                    set_style(
                        row_idx,
                        col_idx,
                        rule.backgroundColor,
                        rule.bottomBorderColor,
                        rule.rightBorderColor,
                        rule.fontColor,
                    )

    conditional_styles = []
    for rule_index, rule, target_people, target_dates in reversed(display_value_rules):
        cells = {
            (n_leading_rows + p + 1, first_date_col + d + 1)
            for p in target_people
            for d in target_dates
            if n_leading_rows + p < n_rows and first_date_col + d < n_cols
        }

        def unless_later(properties, cells=cells, rule_index=rule_index):
            # A later fixed rule keeps the properties it sets, as later rules override earlier ones.
            return {
                cell for cell in cells if all(property_order.get((cell, name), -1) < rule_index for name in properties)
            }

        values = tuple(rule.displayValues or ())
        if rule.backgroundColor:
            ranges = _cell_rectangles(unless_later(("backgroundColor",)))
            if ranges:
                conditional_styles.append(ConditionalCellStyle(ranges, values, background_color=rule.backgroundColor))
        # The default font is black, so set a font only when it differs. This keeps request fonts visible.
        font_color = rule.fontColor
        if (
            font_color is None
            and rule.backgroundColor
            and _get_font_color_for_background(rule.backgroundColor) == "FFFFFFFF"
        ):
            font_color = "#ffffff"
        if font_color:
            ranges = _cell_rectangles(unless_later(("fontColor", "backgroundColor")))
            if ranges:
                conditional_styles.append(ConditionalCellStyle(ranges, values, font_color=font_color))
    return style_map, conditional_styles


def _render_export_template(
    template: str, *, pref, requested_shift_type: str, off_label: str, total_abs_weight: float
) -> str:
    short_shift_type = off_label if requested_shift_type == constants.OFF else requested_shift_type
    return (
        template.replace("{shiftType}", requested_shift_type)
        .replace("{shortShiftType}", short_shift_type)
        .replace("{weight}", str(pref.weight))
        .replace("{absWeight}", str(abs(pref.weight)))
        .replace("{totalAbsWeight}", str(total_abs_weight))
    )


def _build_cell_annotation_rules(ctx: Context):
    annotation_rules = []
    for compiled_rule in ctx.compiled_schedule_spec.export.formatting:
        rule = compiled_rule.rule
        if rule.type != "cell" or not rule.when or (not rule.appendText and not rule.note):
            continue
        annotation_rules.append(
            {
                "rule": rule,
                "people": set(compiled_rule.people),
                "dates": set(compiled_rule.dates),
                "shift_types": set(compiled_rule.shift_types),
            }
        )

    return annotation_rules


def _export_preference_condition_matches(ctx: Context, condition, pref, *, request_shape: str, satisfied: bool):
    pref_condition = condition.preference
    if pref.type not in pref_condition.types:
        return False
    if pref_condition.satisfied is not None and pref_condition.satisfied != satisfied:
        return False
    if pref_condition.weightRange is not None:
        min_weight, max_weight = pref_condition.weightRange
        if pref.weight < min_weight or pref.weight > max_weight:
            return False
    return (
        pref_condition.requestShape is None
        or constants.ALL in pref_condition.requestShape
        or request_shape in pref_condition.requestShape
    )


def _is_shift_request_satisfied(
    ctx: Context, pref: models.ShiftRequestPreference, *, d: int, p: int, shift_types: tuple[int, ...]
) -> bool:
    """Return whether a cell-level shift request is satisfied by the solved schedule."""
    solver = ctx.solver
    assert solver is not None
    requested_state_is_assigned = any(
        solver.get_value(ctx.offs[(d, p)] if s == constants.OFF_sid else ctx.shifts[(d, s, p)]) == 1
        for s in shift_types
    )
    return requested_state_is_assigned if pref.weight > 0 else not requested_state_is_assigned


def _iter_matching_cell_preferences(
    ctx: Context,
    *,
    target_people: set[int],
    target_dates: set[int],
    target_shift_types: set[int],
    condition,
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
                    satisfied = _is_shift_request_satisfied(
                        ctx,
                        pref,
                        d=d,
                        p=p,
                        shift_types=compiled_pref.shift_types,
                    )
                    if _export_preference_condition_matches(
                        ctx,
                        condition,
                        pref,
                        request_shape=date_target.request_shape,
                        satisfied=satisfied,
                    ):
                        seen_cells.add((d, p))
                        yield d, p, pref, compiled_pref.requested_shift_type


def _display_count_formula(cells: set[tuple[int, int]], counts: tuple[tuple[str, int], ...]) -> str | None:
    terms = []
    formula_length = 1  # Leading equals sign.
    for top, left, bottom, right in _cell_rectangles(cells):
        address = f"{get_column_letter(left)}{top}:{get_column_letter(right)}{bottom}"
        for value, weight in counts:
            if value == "":
                term = f"COUNTBLANK({address})"
            else:
                # Excel caps each text constant at 255 characters. A long label
                # can use concatenated literals within the overall formula limit.
                parts = [value]
                if len(value.encode("utf-16-le")) > 510:
                    parts = [value[i : i + 127] for i in range(0, len(value), 127)]
                literal = "&".join('"' + part.replace('"', '""') + '"' for part in parts)
                term = f"SUMPRODUCT(--ISTEXT({address}),--IFERROR(EXACT({address},{literal}),FALSE))"
            if weight != 1:
                term = f"{weight}*{term}"
            formula_length += len(term.encode("utf-16-le")) // 2 + bool(terms)
            if formula_length > 8192:
                return None
            terms.append(term)
    return "=" + ("+".join(terms) or "0")


def _fill_display_counts(
    df: pd.DataFrame,
    header: str,
    counts: tuple[tuple[str, int], ...],
    sources: dict[tuple[int, int], set[tuple[int, int]]],
    formulas: dict[tuple[int, int], str | ArrayFormula],
) -> None:
    weights = dict(counts)
    match_text = any(weights)
    for (row, col), targets in sources.items():
        formula = _display_count_formula(targets, counts)
        if formula is None:
            raise InputValidationError(
                f"Live count {header!r} exceeds the Excel formula length limit. Reduce its targets or split it."
            )
        if match_text and targets:
            # Excel can implicitly intersect the ranges passed to EXACT in an
            # ordinary formula. Evaluate the full ranges with a single result cell.
            formulas[(row, col)] = ArrayFormula(ref=f"{get_column_letter(col)}{row}", text=formula)
        else:
            formulas[(row, col)] = formula
        df.iat[row - 1, col - 1] = sum(
            weights.get(_sanitize_excel_text(df.iat[r - 1, c - 1])[:32767], 0) for r, c in targets
        )


def get_people_versus_date_dataframe(ctx: Context, prettify: bool = False):
    scenario = ctx.scenario
    dates = ctx.compiled_schedule_spec.dates
    people = scenario.people.items
    shift_types = scenario.shiftTypes.items
    export = ctx.compiled_schedule_spec.export

    # Initialize dataframe with size including leading rows and columns
    n_leading_rows = 2
    n_trailing_rows, n_trailing_cols = 2, 0

    # Dictionary to track cells with generated Excel notes
    cell_comment_info = {}

    if prettify and export.leading_columns is not None:
        columns = export.leading_columns
    else:
        columns = _DEFAULT_LEADING_COLUMNS
    # Plain output and schedules without history omit the History columns.
    show_history = prettify and any(person.history for person in people)
    columns = [column for column in columns if column.rule.type != "history" or show_history]
    # The freeze entry adds no column. The columns before it stay visible while the dates scroll.
    frozen_cols = next((col for col, column in enumerate(columns) if column.rule.type == "freeze"), 0)
    leading_columns = [column for column in columns if column.rule.type != "freeze"]
    first_date_col = len(leading_columns)
    person_id_cols = tuple(col for col, column in enumerate(leading_columns) if column.rule.type == "person id")
    history_cols = tuple(col for col, column in enumerate(leading_columns) if column.rule.type == "history")
    layout = ScheduleSheetLayout(len(people), len(dates), first_date_col + 1, frozen_cols, person_id_cols)

    extra_column_rules = export.extra_columns if prettify else ()
    extra_row_rules = export.extra_rows if prettify else ()
    formulas: dict[tuple[int, int], str | ArrayFormula] = {}
    # Add extra columns and rows for prettify mode
    extra_cols = (1 + len(extra_column_rules)) if extra_column_rules else 0  # Empty separator + configured columns
    extra_rows = (1 + len(extra_row_rules)) if extra_row_rules else 0  # Empty separator + configured rows

    df = pd.DataFrame(
        "",
        index=range(n_leading_rows + len(people) + n_trailing_rows + extra_rows),
        columns=range(first_date_col + len(dates) + n_trailing_cols + extra_cols),
        # We could cast every write to str, but object dtype is much simpler for mixed cells.
        dtype=object,
    )

    # Fill day numbers and weekdays
    # - row 0 contains day number
    # - row 1 contains weekday
    for d, (day, label) in enumerate(zip(dates, _date_labels(dates), strict=True)):
        col_idx = first_date_col + d
        df.iloc[0, col_idx] = label
        df.iloc[1, col_idx] = day.strftime("%a")

    # Fill leading columns. Row 0 holds each header.
    for col_idx, column in enumerate(leading_columns):
        rule = column.rule
        assert not isinstance(rule, models.ExportFreezeColumn)
        df.iloc[0, col_idx] = rule.header
        for p, person in enumerate(people):
            if rule.type == "person id":
                value = person.id
            elif rule.type == "history":
                value = ",".join(person.history or [])
            else:
                value = column.values[p]
            df.iloc[n_leading_rows + p, col_idx] = value

    annotation_rules = _build_cell_annotation_rules(ctx) if prettify else []
    cell_annotations = {}
    if annotation_rules:
        shift_ids = (*shift_types, *scenario.shiftTypes.groups)
        off_label = constants.OFF if any(str(item.id).upper() == "O" for item in shift_ids) else "O"
        for annotation_rule_data in annotation_rules:
            rule = annotation_rule_data["rule"]
            matches_by_cell = {}
            for d, p, pref, requested_shift_type in _iter_matching_cell_preferences(
                ctx,
                target_people=annotation_rule_data["people"],
                target_dates=annotation_rule_data["dates"],
                target_shift_types=annotation_rule_data["shift_types"],
                condition=rule.when,
            ):
                matches_by_cell.setdefault((d, p), []).append((pref, requested_shift_type))

            for (d, p), matches in matches_by_cell.items():
                if (d, p) not in cell_annotations:
                    cell_annotations[(d, p)] = {"append_text": [], "notes": []}
                total_abs_weight = sum(abs(pref.weight) for pref, _requested_shift_type in matches)
                for pref, requested_shift_type in matches:
                    rendered_context = {
                        "pref": pref,
                        "requested_shift_type": requested_shift_type,
                        "off_label": off_label,
                        "total_abs_weight": total_abs_weight,
                    }
                    if rule.appendText:
                        cell_annotations[(d, p)]["append_text"].append(
                            _render_export_template(rule.appendText, **rendered_context)
                        )
                if rule.note:
                    pref, requested_shift_type = matches[0]
                    cell_annotations[(d, p)]["notes"].append(
                        _render_export_template(
                            rule.note.text,
                            pref=pref,
                            requested_shift_type=requested_shift_type,
                            off_label=off_label,
                            total_abs_weight=total_abs_weight,
                        )
                    )

    # Set cell values based on solver results
    solver = ctx.solver
    assert solver is not None

    display = export.shift_display if prettify else export.default_shift_display
    # Only listed rules can hide shift IDs. Tagged release frontends never list them, and they restore
    # person IDs only in the first worksheet, so their workbooks must not get the extra worksheet.
    original_assignments = [[] for _ in people] if prettify and scenario.export.shiftDisplay else None
    for d in range(len(dates)):
        for p in range(len(people)):
            col_idx = first_date_col + d
            assert df.iloc[n_leading_rows + p, col_idx] == ""
            assignments = [s for s in range(ctx.n_shift_types) if solver.get_value(ctx.shifts[(d, s, p)]) == 1]
            original_ids = [str(shift_types[s].id) for s in assignments]
            cell_value = ", ".join(
                display.get(s, shift_id) for s, shift_id in zip(assignments, original_ids, strict=True)
            )
            if not assignments:
                cell_value = display.get(constants.OFF_sid, constants.OFF)
            if original_assignments is not None:
                original_assignments[p].append(original_ids or [constants.OFF])
            if prettify and (d, p) in cell_annotations:
                append_text = cell_annotations[(d, p)]["append_text"]
                cell_value += "".join(append_text)
                if cell_annotations[(d, p)]["notes"]:
                    excel_row = n_leading_rows + p + 1  # +1 for 1-based Excel indexing
                    excel_col = first_date_col + d + 1  # +1 for 1-based Excel indexing
                    cell_comment_info[(excel_row, excel_col)] = cell_annotations[(d, p)]["notes"]
            df.iloc[n_leading_rows + p, col_idx] = cell_value

    # Fill objective value
    df.iloc[n_leading_rows + len(people), 0] = "Score"
    objective_value = solver.get_objective_value()
    df.iloc[n_leading_rows + len(people), first_date_col] = objective_value
    # Fill solver status
    df.iloc[n_leading_rows + len(people) + 1, 0] = "Status"
    df.iloc[n_leading_rows + len(people) + 1, first_date_col] = ctx.solver_status

    # Sanity check with offs variables
    if not prettify:
        for d, p in ctx.offs:
            col_idx = first_date_col + d
            if solver.get_value(ctx.offs[(d, p)]) == 1:
                assert df.iloc[n_leading_rows + p, col_idx] == ""
            else:
                assert df.iloc[n_leading_rows + p, col_idx] != ""

    if prettify:
        extra_col_start = first_date_col + len(dates) + 1
        for rule_idx, compiled_rule in enumerate(extra_column_rules):
            col_idx = extra_col_start + rule_idx
            df.iloc[1, col_idx] = compiled_rule.rule.header
            sources = {
                (row, col_idx + 1): {(row, first_date_col + d + 1) for d in compiled_rule.dates}
                for row in range(n_leading_rows + 1, n_leading_rows + len(people) + 1)
            }
            _fill_display_counts(df, compiled_rule.rule.header, compiled_rule.display_counts, sources, formulas)

        extra_row_start = n_leading_rows + len(people) + n_trailing_rows + 1
        for rule_idx, compiled_rule in enumerate(extra_row_rules):
            row_idx = extra_row_start + rule_idx
            df.iloc[row_idx, 0] = compiled_rule.rule.header
            sources = {
                (row_idx + 1, col): {(n_leading_rows + p + 1, col) for p in compiled_rule.people}
                for col in range(first_date_col + 1, first_date_col + len(dates) + 1)
            }
            _fill_display_counts(df, compiled_rule.rule.header, compiled_rule.display_counts, sources, formulas)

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

            # Add borders to separate regions
            # Horizontal borders
            header_row_end = n_leading_rows - 1  # End of header region
            people_row_end = header_row_end + len(people)  # End of people region
            summary_row_end = people_row_end + n_trailing_rows  # End of summary region
            extra_rows_end = summary_row_end + len(extra_row_rules) + 1

            # Vertical borders separate each leading column, the dates and the extra columns.
            date_col_end = first_date_col + len(dates) - 1
            extra_columns_end = date_col_end + len(extra_column_rules) + 1
            vertical_border_cols = {*range(first_date_col), date_col_end, extra_columns_end}

            # Apply borders to all cells, then add specific border styles
            for row_idx in range(len(df)):
                for col_idx in range(len(df.columns)):
                    base_style = style_df.iloc[row_idx, col_idx]
                    borders = []

                    # Add horizontal borders
                    if row_idx in [
                        header_row_end,
                        people_row_end,
                        summary_row_end,
                        extra_rows_end,
                    ]:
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
            n_leading_rows,
            first_date_col,
            person_id_cols,
            history_cols,
            display_values=True,
        )
        for rule_idx, compiled_rule in enumerate(extra_column_rules):
            rule = compiled_rule.rule
            if rule.rightBorderColor:
                col_idx = extra_col_start + rule_idx
                for row_idx in range(len(df.index)):
                    style_info.setdefault((row_idx + 1, col_idx + 1), {})["rightBorderColor"] = rule.rightBorderColor
        for rule_idx, compiled_rule in enumerate(extra_row_rules):
            rule = compiled_rule.rule
            if rule.bottomBorderColor:
                row_idx = extra_row_start + rule_idx
                for col_idx in range(len(df.columns)):
                    style_info.setdefault((row_idx + 1, col_idx + 1), {})["bottomBorderColor"] = rule.bottomBorderColor
        info = {"comments": cell_comment_info, "styles": style_info, "layout": layout}
        if formulas:
            info["display_count_formulas"] = formulas
        if conditional_styles:
            info["conditional_styles"] = conditional_styles
        if original_assignments is not None:
            info["original_assignments"] = (
                [str(person.id) for person in people],
                dates,
                original_assignments,
                objective_value,
                ctx.solver_status,
            )
        return styled_df, info

    # Plain output shows the original shift IDs, so display value colors do not apply.
    style_info, _conditional_styles = _build_custom_export_style_info(
        ctx, len(df.index), len(df.columns), n_leading_rows, first_date_col, person_id_cols, history_cols
    )
    return df, {"comments": cell_comment_info, "styles": style_info, "layout": layout}


def _wide_character_placeholder(text: str) -> str:
    return "".join("XX" if ch in "MWmw" or east_asian_width(ch) in {"F", "W"} else ch for ch in text)


def _content_column_width(cells) -> int:
    lines = (line for cell in cells if cell.value is not None for line in str(cell.value).splitlines())
    return min(255, 2 + max((len(_wide_character_placeholder(line)) for line in lines), default=0))


def _set_schedule_print_layout(ws, layout: ScheduleSheetLayout) -> int:
    first_date_col = layout.first_date_col
    last_date_col = first_date_col + layout.date_count - 1
    ws.print_area = f"A1:{get_column_letter(last_date_col)}{ws.max_row}"
    ws.print_title_rows = "1:2"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    # ExcelJS in v0.2.0 writes the unused outlinePr after pageSetUpPr.
    ws.sheet_properties.outlinePr = None
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0

    # Use more of the available page width per date on shorter schedules.
    date_width = min(8.5, 31 * 4.5 / min(layout.date_count, 31))
    first_footer_row = layout.people_count + 3
    footer_rows = (first_footer_row, first_footer_row + 1)
    if layout.date_count == 1:
        footer_cells = [ws.cell(row, first_date_col) for row in footer_rows]
        date_width = max(date_width, _content_column_width(footer_cells))
    for col, cells in enumerate(ws.iter_cols(), start=1):
        letter = get_column_letter(col)
        if col - 1 in layout.person_id_cols:
            # Allow four full-width characters even when the names are anonymized.
            width = max(10, _content_column_width(cells[2 : 2 + layout.people_count]))
        elif first_date_col <= col <= last_date_col:
            width = date_width
        elif col < first_date_col:
            width = _content_column_width(cells[: 2 + layout.people_count])
        else:
            width = _content_column_width(cells)
        ws.column_dimensions[letter].width = width

    # Keep long numbers and status text visible without widening the date grid.
    for row in footer_rows:
        value = ws.cell(row, first_date_col).value
        value_width = len(_wide_character_placeholder(str(value)))
        if value_width > date_width:
            end_col = min(last_date_col, first_date_col + ceil((value_width + 2) / date_width) - 1)
            ws.merge_cells(start_row=row, start_column=first_date_col, end_row=row, end_column=end_col)

    # Fit longer entries on one line at the worksheet's existing row height.
    for row in ws.iter_rows(max_col=last_date_col):
        for cell in row:
            if cell.value is not None:
                alignment = copy(cell.alignment)
                alignment.wrap_text = None
                alignment.shrink_to_fit = True
                alignment.indent = 0
                cell.alignment = alignment

    return last_date_col


def _set_schedule_print_frame(ws, last_date_col: int):
    # XLSX margins use inches. Leave a 5 mm offset on each side for printing.
    margin = 5 / 25.4
    ws.page_margins.left = ws.page_margins.right = margin
    ws.page_margins.top = ws.page_margins.bottom = margin

    black = Side(style="medium", color="FF000000")

    def set_edge(cell, edge):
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


def _save_with_count_caches(workbook: Workbook, sheet: Worksheet, output_buffer, cached_counts: dict[str, int]) -> None:
    # openpyxl writes the formula and an empty value element. Supply the cache
    # only in the roster worksheet, preserving its namespaces and formula metadata.
    source_buffer = BytesIO()
    workbook.save(source_buffer)
    roster_part = sheet.path.lstrip("/")
    with ZipFile(source_buffer) as source, parseString(source.read(roster_part)) as roster:
        pending = cached_counts.copy()
        for cell in roster.getElementsByTagNameNS(SHEET_MAIN_NS, "c"):
            address = cell.getAttribute("r")
            if address not in pending:
                continue
            values = cell.getElementsByTagNameNS(SHEET_MAIN_NS, "v")
            if not values or not cell.getElementsByTagNameNS(SHEET_MAIN_NS, "f"):
                raise ValueError(f"Missing formula or value element for count at {address}")
            value = values[0]
            while value.firstChild is not None:
                value.removeChild(value.firstChild)
            value.appendChild(roster.createTextNode(str(pending.pop(address))))
        if pending:
            raise ValueError(f"Missing count cells in the roster worksheet: {', '.join(pending)}")
        with ZipFile(output_buffer, "w") as output:
            for part in source.infolist():
                content = roster.toxml(encoding="utf-8") if part.filename == roster_part else source.read(part)
                output.writestr(part, content)


def export_to_excel(df, output_buffer, cell_export_info=None):
    """
    Export DataFrame to Excel with frozen panes at B3 (first two rows and first column).
    Apply configured cell notes and styles. Keep all user text literal in every sheet.

    Args:
        output_buffer: BytesIO buffer to write to
        cell_export_info: Dictionary containing comments, styles and layout from dataframe export
    """

    # Write to a temporary BytesIO buffer first. `df` may be a DataFrame or a Styler.
    if hasattr(df, "data") and isinstance(df.data, pd.DataFrame):
        safe_df = copy(df)
        safe_df.data = df.data.map(_sanitize_excel_text)
    else:
        safe_df = df.map(_sanitize_excel_text)
    temp_buffer = BytesIO()
    safe_df.to_excel(temp_buffer, index=False, header=False, engine="openpyxl")
    temp_buffer.seek(0)

    # Load the workbook to apply additional formatting
    wb = load_workbook(temp_buffer)
    ws = wb.active

    # Freeze the two header rows and the person ID column.
    ws.freeze_panes = "B3"

    comment_info = {}
    style_info = {}
    last_date_col = None
    original_assignments = None
    if cell_export_info is not None:
        supported_keys = {
            "comments",
            "styles",
            "layout",
            "original_assignments",
            "conditional_styles",
            "display_count_formulas",
        }
        if not isinstance(cell_export_info, dict) or not supported_keys.issuperset(cell_export_info):
            raise ValueError(
                "cell_export_info must be a dictionary with optional 'comments', 'styles', 'layout', "
                "'original_assignments', 'conditional_styles' and 'display_count_formulas' keys"
            )
        comment_info = cell_export_info.get("comments") or {}
        style_info = cell_export_info.get("styles") or {}
        original_assignments = cell_export_info.get("original_assignments")
        layout = cell_export_info.get("layout")
        if layout is not None:
            # Keep the leading columns before the freeze entry visible.
            ws.freeze_panes = ws.cell(3, layout.frozen_cols + 1).coordinate
            last_date_col = _set_schedule_print_layout(ws, layout)

    # Keep the notes on their roster cells and together on the Notes worksheet.
    if comment_info:
        notes_ws = wb.create_sheet("Notes")
        notes_ws.append(["Cell", "Schedule Value", "Note"])
        notes_ws.freeze_panes = "A2"
        notes_ws.auto_filter.ref = "A1:C1"
        notes_ws.column_dimensions["A"].width = 14
        notes_ws.column_dimensions["B"].width = 24
        notes_ws.column_dimensions["C"].width = 80

        schedule_sheet_name = ws.title.replace("'", "''")
        notes_sheet_name = notes_ws.title.replace("'", "''")

        for (row, col), notes in comment_info.items():
            cell = ws.cell(row=row, column=col)
            if not all(isinstance(note, str) for note in notes):
                raise ValueError("cell_export_info comments must be lists of strings")
            first_note_row = notes_ws.max_row + 1
            for note in notes:
                notes_ws.append([cell.coordinate, cell.value, _sanitize_excel_text(note)])
                note_cell = notes_ws.cell(row=notes_ws.max_row, column=1)
                note_cell.hyperlink = f"#'{schedule_sheet_name}'!{cell.coordinate}"
                note_cell.style = "Hyperlink"
            if notes:
                cell.comment = Comment("\n".join(_sanitize_excel_text(note) for note in notes), "Nurse Scheduling")
                if cell.value not in (None, ""):
                    cell.hyperlink = f"#'{notes_sheet_name}'!A{first_note_row}"

    # Apply custom export formatting styles.
    if style_info:
        for (row, col), styles in style_info.items():
            cell = ws.cell(row=row, column=col)

            background_color = styles.get("backgroundColor")
            if background_color:
                argb = f"FF{background_color[1:].upper()}"
                cell.fill = PatternFill(fill_type="solid", start_color=argb, end_color=argb)
                updated_font = copy(cell.font)
                updated_font.color = _get_font_color_for_background(background_color)
                cell.font = updated_font

            font_color = styles.get("fontColor")
            if font_color:
                updated_font = copy(cell.font)
                updated_font.color = f"FF{font_color[1:].upper()}"
                cell.font = updated_font

            bottom_border_color = styles.get("bottomBorderColor")
            right_border_color = styles.get("rightBorderColor")
            if bottom_border_color or right_border_color:
                existing_border = copy(cell.border)
                existing_bottom = copy(existing_border.bottom)
                existing_right = copy(existing_border.right)
                bottom_style = existing_bottom.style if existing_bottom is not None else None
                right_style = existing_right.style if existing_right is not None else None
                cell.border = Border(
                    left=existing_border.left,
                    right=(
                        Side(style=right_style or "medium", color=f"FF{right_border_color[1:].upper()}")
                        if right_border_color
                        else existing_border.right
                    ),
                    top=existing_border.top,
                    bottom=(
                        Side(style=bottom_style or "medium", color=f"FF{bottom_border_color[1:].upper()}")
                        if bottom_border_color
                        else existing_border.bottom
                    ),
                    diagonal=existing_border.diagonal,
                    diagonal_direction=existing_border.diagonal_direction,
                    outline=existing_border.outline,
                    vertical=existing_border.vertical,
                    horizontal=existing_border.horizontal,
                )

    # openpyxl gives each added rule a lower priority, so add the highest-priority style first.
    for style in (cell_export_info or {}).get("conditional_styles", ()):
        fill = font = None
        if style.background_color:
            argb = f"FF{style.background_color[1:].upper()}"
            fill = PatternFill(fill_type="solid", start_color=argb, end_color=argb)
        if style.font_color:
            font = Font(color=f"FF{style.font_color[1:].upper()}")
        for min_row, min_col, max_row, max_col in style.ranges:
            anchor = f"{get_column_letter(min_col)}{min_row}"
            # EXACT compares text case-sensitively. A value typed as a number still matches its text.
            tests = [f'EXACT({anchor},"{value.replace(chr(34), chr(34) * 2)}")' for value in style.display_values]
            formula = tests[0] if len(tests) == 1 else f"OR({','.join(tests)})"
            ws.conditional_formatting.add(
                f"{anchor}:{get_column_letter(max_col)}{max_row}", FormulaRule(formula=[formula], fill=fill, font=font)
            )

    if last_date_col is not None:
        _set_schedule_print_frame(ws, last_date_col)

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

    # Schedule and note text must remain literal, including strings that Excel
    # or the writer recognizes as formulas or error values. Preserve other types.
    for sheet in wb.worksheets:
        for row in sheet:
            for cell in row:
                if isinstance(cell.value, str):
                    cell.data_type = "s"

    # Insert only formulas built from validated count rules after protecting all user text.
    formulas = (cell_export_info or {}).get("display_count_formulas", {})
    if formulas:
        cached_counts: dict[str, int] = {}
        for (row, col), formula in formulas.items():
            cell = ws.cell(row, col)
            if type(cell.value) is not int:
                raise ValueError(f"Expected an integer count at {cell.coordinate}")
            cached_counts[cell.coordinate] = cell.value
            cell.value = formula
        wb.calculation = CalcProperties(calcMode="auto", fullCalcOnLoad=True)
        _save_with_count_caches(wb, ws, output_buffer, cached_counts)
    else:
        wb.save(output_buffer)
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
