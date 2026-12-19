"""Compatibility for earlier Schedule Spec export rules and tagged frontends."""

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

import logging
from typing import TYPE_CHECKING, Any

from openpyxl.utils.cell import quote_sheetname

if TYPE_CHECKING:
    from openpyxl import Workbook
    from openpyxl.worksheet.worksheet import Worksheet
    from pandas import DataFrame

logger = logging.getLogger(__name__)
_TAGGED_APP_VERSION = "v0.2.0"


def _uses_removed_request_annotations(rule) -> bool:
    return isinstance(rule, dict) and (
        "appendText" in rule or (isinstance(rule.get("when"), dict) and "preference" in rule["when"])
    )


def migrate_legacy_export_layout(data):
    """Use Defaults for retired request annotations and keep supported Export Layout entries."""
    export = data.get("export") if isinstance(data, dict) else None
    if not isinstance(export, dict):
        return data
    formatting = export.get("formatting")
    if isinstance(formatting, list) and any(
        isinstance(rule, dict) and isinstance(rule.get("when"), dict) and "shiftRequest" in rule["when"]
        for rule in formatting
    ):
        logger.info("Reset an Export Layout with the retired shiftRequest condition mapping")
        return {**data, "export": {key: export[key] for key in ("template",) if key in export}}
    if isinstance(formatting, list) and any(_uses_removed_request_annotations(rule) for rule in formatting):
        has_defaults = any(isinstance(rule, dict) and rule.get("type") == "defaults" for rule in formatting)
        rules = []
        for rule in formatting:
            if not _uses_removed_request_annotations(rule):
                rules.append(rule)
            elif not has_defaults:
                rules.append({"type": "defaults"})
                has_defaults = True
        data = {**data, "export": {**export, "formatting": rules}}
        logger.info("Migrated retired request annotation rules in an Export Layout")
    return _drop_export_notes(data)


def _drop_export_notes(data):
    """Remove the Excel note of each rule, because workbooks no longer contain notes."""
    export = data.get("export") if isinstance(data, dict) else None
    if not isinstance(export, dict):
        return data
    formatting = export.get("formatting")
    if not isinstance(formatting, list) or not any(isinstance(rule, dict) and "note" in rule for rule in formatting):
        return data
    rules = [
        {key: value for key, value in rule.items() if key != "note"} if isinstance(rule, dict) else rule
        for rule in formatting
    ]
    return {**data, "export": {**export, "formatting": rules}}


def keep_page_setup_readable_by_exceljs(worksheet) -> None:
    """Drop the unused outline properties of a worksheet.

    ExcelJS 4.4 in tagged frontends writes `outlinePr` after `pageSetUpPr` when it
    restores names, and Excel rejects that order.
    """
    worksheet.sheet_properties.outlinePr = None


def minimum_restored_name_width(app_version: str | None) -> int:
    """The v0.2.0 frontend restores names without widening their columns."""
    return 10 if app_version == _TAGGED_APP_VERSION else 0


def adapt_tagged_workbook_info(info: dict[str, Any], roster: "DataFrame", app_version: str | None) -> dict[str, Any]:
    """Use the tagged release's Notes sheet shape with one entry per unmet request cell."""
    if app_version != _TAGGED_APP_VERSION:
        return info

    # The tagged name restorer only replaces IDs on the first worksheet.
    weights: dict[tuple[int, int], int | float] = {}
    for request in info.pop("request_review", ()):
        if request.get("alert_only"):
            continue
        row, col = request["cell"]
        matches = roster.iat[row - 1, col - 1] in request["display_values"]
        if matches != request["wanted"]:
            cell = (row, col)
            weights[cell] = weights.get(cell, 0) + abs(request["weight"])
    info.pop("original_assignments", None)
    info.pop("count_review", None)
    info["tagged_request_notes"] = weights
    return info


def write_tagged_notes_sheet(
    workbook: "Workbook", roster: "Worksheet", weights: dict[tuple[int, int], int | float] | None
) -> None:
    if not weights:
        return
    notes = workbook.create_sheet("Notes")
    notes.append(["Cell", "Schedule Value", "Note"])
    notes.freeze_panes = "A2"
    notes.column_dimensions["A"].width = 14
    notes.column_dimensions["B"].width = 24
    notes.column_dimensions["C"].width = 80
    roster_name = quote_sheetname(roster.title)
    for (row, col), weight in weights.items():
        cell = roster.cell(row, col)
        notes.append([cell.coordinate, cell.value, f"Weight of unmet single-style request: {weight}"])
        notes.cell(notes.max_row, 1).hyperlink = f"#{roster_name}!{cell.coordinate}"
    notes.auto_filter.ref = notes.dimensions


def tagged_progress_fields(cell_export_info: Any) -> dict[str, int]:
    weights = cell_export_info.get("tagged_request_notes") if isinstance(cell_export_info, dict) else None
    return {"commentCount": len(weights)} if isinstance(weights, dict) else {}


def resolve_legacy_export_count(
    coefficients: dict[int, int], labels: dict[int, str], original_ids: dict[int, str]
) -> tuple[tuple[str, int], ...]:
    """Keep counts that can be expressed with visible labels.

    A label shared by assignments with different weights cannot represent the
    original count. Keep an original ID as an editable target when that ID is
    absent from the display mapping. Leave other ambiguous labels for review.
    """
    weights_by_label: dict[str, set[int]] = {}
    for shift, label in labels.items():
        weights_by_label.setdefault(label, set()).add(coefficients.get(shift, 0))
    targets = {}
    for shift, weight in coefficients.items():
        label = labels[shift]
        if len(weights_by_label[label]) == 1:
            targets[label] = weight
        elif original_ids[shift] not in weights_by_label:
            targets[original_ids[shift]] = weight
    return tuple(targets.items())
