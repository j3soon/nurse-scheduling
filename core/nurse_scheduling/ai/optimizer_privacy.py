"""Anonymize optimizer submissions and restore person IDs in returned workbooks."""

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

# This code is mostly AI generated.

import re
from dataclasses import dataclass, field
from io import BytesIO
from typing import Any
from zipfile import BadZipFile, ZipFile

from defusedxml.ElementTree import DefusedXMLParser, fromstring
from openpyxl.reader.excel import ExcelReader
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import coordinate_to_tuple, range_boundaries
from openpyxl.worksheet.cell_range import CellRange
from openpyxl.xml.constants import ARC_STYLE, SHEET_MAIN_NS
from openpyxl.xml.functions import DEFUSEDXML
from ruamel.yaml import YAML

from ..compat import discard_legacy_export_layout
from ..constants import ORIGINAL_ASSIGNMENTS_SHEET, ROSTER_PEOPLE_NAME
from ..exporter import (
    COUNT_REVIEW_SHEETS,
    REQUEST_REVIEW_SHEET,
    ConditionalFont,
    _content_column_width,
    _sanitize_excel_text,
    _save_workbook,
    position_export_columns,
)
from ..loader import _load_yaml
from ..models import (
    SHIFT_AFFINITY,
    SHIFT_COUNT,
    SHIFT_REQUEST,
    SHIFT_TYPE_REQUIREMENT,
    SHIFT_TYPE_SUCCESSIONS,
    ScheduleSpec,
)
from .validation import validate_frontend_schedule_spec_yaml


@dataclass(frozen=True)
class PreparedOptimizerSpec:
    """Outbound YAML and the server-only mapping needed to restore its workbook."""

    submission_yaml: str
    original_id_by_anonymized_id: dict[str, str]
    people_count: int
    person_id_columns: tuple[int, ...]
    original_description_by_placeholder: dict[str, str] = field(default_factory=dict)


class OptimizerResultError(ValueError):
    """The returned workbook cannot be safely restored."""


MAX_OPTIMIZER_MERGED_CELLS = 1_000_000


class _MergedCellBudget:
    """Count declared merged cells without retaining the worksheet XML tree."""

    def __init__(self) -> None:
        self._parents: list[str] = []
        self._area = 0

    def start(self, tag: str, attributes: dict[str, str]) -> None:
        if (
            self._parents
            and self._parents[-1] == f"{{{SHEET_MAIN_NS}}}mergeCells"
            and tag.rsplit("}", 1)[-1] == "mergeCell"
        ):
            size = CellRange(attributes["ref"]).size
            self._area += size["rows"] * size["columns"]
            if self._area > MAX_OPTIMIZER_MERGED_CELLS:
                raise OptimizerResultError("The optimizer workbook contains too many merged cells.")
        self._parents.append(tag)

    def end(self, _tag: str) -> None:
        self._parents.pop()


class _OptimizerWorkbookReader(ExcelReader):
    def read_worksheets(self) -> None:
        differential_styles = self.wb._differential_styles.styles
        if not self.data_only and differential_styles:
            # Preserve explicit font clears before openpyxl binds conditional rules to these styles.
            stylesheet = fromstring(self.archive.read(ARC_STYLE), forbid_dtd=True)
            dxf_nodes = stylesheet.findall(f"{{{SHEET_MAIN_NS}}}dxfs/{{{SHEET_MAIN_NS}}}dxf")
            for style, element in zip(differential_styles, dxf_nodes, strict=True):
                font = element.find(f"{{{SHEET_MAIN_NS}}}font")
                if font is not None:
                    style.font = ConditionalFont.from_tree(font)
        # Use the same worksheet targets as openpyxl. It expands merged ranges
        # while binding cells, so check the total area before binding any sheet.
        budget = _MergedCellBudget()
        for _, relationship in self.parser.find_sheets():
            if relationship.target not in self.valid_files or "chartsheet" in relationship.Type:
                continue
            parser = DefusedXMLParser(target=budget, forbid_dtd=True)
            with self.archive.open(relationship.target) as source:
                for chunk in iter(lambda: source.read(65_536), b""):
                    parser.feed(chunk)
            parser.close()
        super().read_worksheets()


def restore_people_ids(
    content: bytes,
    original_id_by_anonymized_id: dict[str, str],
    people_count: int,
    person_id_columns: tuple[int, ...] = (1,),
    original_description_by_placeholder: dict[str, str] | None = None,
) -> bytes:
    """Restore person IDs in the roster and original assignments, and the descriptions that the workbook shows."""
    if not DEFUSEDXML:
        raise OptimizerResultError("Safe XLSX parsing is unavailable.")
    if not content.startswith(b"PK\x03\x04"):
        raise OptimizerResultError("The optimizer result is not an XLSX workbook.")
    try:
        with ZipFile(BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 1_000 or sum(entry.file_size for entry in entries) > 50_000_000:
                raise OptimizerResultError("The optimizer workbook expands beyond the allowed size.")
            if any(entry.flag_bits & 0x1 for entry in entries):
                raise OptimizerResultError("Encrypted optimizer workbooks are unsupported.")
            names = {entry.filename for entry in entries}
            if not {"[Content_Types].xml", "xl/workbook.xml"}.issubset(names):
                raise OptimizerResultError("The optimizer result is not an XLSX workbook.")
    except BadZipFile as exc:
        raise OptimizerResultError("The optimizer workbook archive is invalid.") from exc
    identity_mapping = all(anonymized == original for anonymized, original in original_id_by_anonymized_id.items())
    try:
        reader = _OptimizerWorkbookReader(BytesIO(content), keep_links=False)
        with reader.archive:
            reader.read()
        workbook = reader.wb
        try:
            if not workbook.worksheets:
                raise OptimizerResultError("The optimizer workbook has no worksheet.")
            if identity_mapping and not original_description_by_placeholder:
                return content
            sheet = workbook.worksheets[0]
            review_sheets = (REQUEST_REVIEW_SHEET, *COUNT_REVIEW_SHEETS.values())
            if original_description_by_placeholder:
                _restore_descriptions(sheet, original_description_by_placeholder)
                for name in review_sheets:
                    if name in workbook.sheetnames:
                        _restore_descriptions(workbook[name], original_description_by_placeholder)
            # The exporter names the first assignment row.
            people_name = sheet.defined_names.get(ROSTER_PEOPLE_NAME)
            people_cell = next((cell for _, cell in people_name.destinations), None) if people_name else None
            first_row = range_boundaries(people_cell)[1] if people_cell else 3
            for column in person_id_columns:
                _restore_person_column(
                    sheet,
                    first_row + people_count - 1,
                    original_id_by_anonymized_id,
                    first_row=first_row,
                    column=column,
                )
                if sheet.sheet_properties.pageSetUpPr.fitToPage:
                    name_column = sheet.column_dimensions[get_column_letter(column)]
                    people_cells = (sheet.cell(row, column) for row in range(first_row, first_row + people_count))
                    name_column.width = max(name_column.width, _content_column_width(people_cells))
            if ORIGINAL_ASSIGNMENTS_SHEET in workbook.sheetnames:
                snapshot = workbook[ORIGINAL_ASSIGNMENTS_SHEET]
                _restore_person_column(snapshot, snapshot.max_row, original_id_by_anonymized_id, first_row=2)
                person_column = snapshot.column_dimensions["A"]
                person_cells = snapshot["A"][1:]
                person_column.width = max(person_column.width, _content_column_width(person_cells))
            for name in review_sheets:
                if name != COUNT_REVIEW_SHEETS["row"] and name in workbook.sheetnames:
                    review = workbook[name]
                    _restore_person_column(review, review.max_row, original_id_by_anonymized_id, first_row=2, column=2)
            output = BytesIO()
            _save_workbook(workbook, output, _formula_caches(workbook, content))
            return output.getvalue()
        finally:
            workbook.close()
    except Exception as exc:
        if isinstance(exc, OptimizerResultError):
            raise
        # ExcelReader wraps worksheet validation errors in a ValueError.
        if isinstance(exc.__cause__, OptimizerResultError):
            raise exc.__cause__ from None
        raise OptimizerResultError("The optimizer workbook could not be restored.") from exc


# A formula such as ='Schedule'!A3&"" that shows the text of one cell.
_CELL_TEXT_FORMULA = re.compile(r"^=(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Z]+)\$?(\d+)(?:&\"\")?$")


def _formula_caches(workbook, content: bytes) -> dict:
    """Keep the export-time formula results, which an openpyxl save leaves empty."""
    reader = _OptimizerWorkbookReader(BytesIO(content), keep_links=False, data_only=True)
    with reader.archive:
        reader.read()
    try:
        caches = {}
        for sheet in workbook.worksheets:
            cached_sheet = reader.wb[sheet.title]
            cached = {}
            # The sparse cell map avoids allocating blank cells in the worksheet's used rectangle.
            for position, cell in sheet._cells.items():
                if cell.data_type != "f":
                    continue
                cached_cell = cached_sheet._cells.get(position)
                value = cached_cell.value if cached_cell is not None else None
                # Show the restored name in a cell that repeats a person ID, such as in Request Review.
                match = _CELL_TEXT_FORMULA.match(cell.value) if isinstance(cell.value, str) else None
                if match:
                    title = match[1].replace("''", "'") if match[1] else match[2]
                    if title in workbook.sheetnames:
                        source = workbook[title]._cells.get(coordinate_to_tuple(f"{match[3]}{match[4]}"))
                        if source is not None and source.data_type == "s" and isinstance(source.value, str):
                            value = source.value
                if isinstance(value, (int, float, str)) and not isinstance(value, bool):
                    cached[cell.coordinate] = value
            if cached:
                caches[sheet] = cached
        return caches
    finally:
        reader.wb.close()


def _restore_person_column(
    sheet, last_row: int, identities: dict[str, str], *, first_row: int = 3, column: int = 1
) -> None:
    for row_number in range(first_row, last_row + 1):
        cell = sheet._cells.get((row_number, column))
        if cell is not None and cell.data_type != "f" and isinstance(cell.value, str) and cell.value in identities:
            cell.value = identities[cell.value]
            # Assignment infers formulas and error cells, so restore IDs as literal text.
            cell.data_type = "s"


def _map_references(value: Any, anonymized_id_by_original_id: dict[str, str]) -> Any:
    if isinstance(value, list):
        return [_map_references(item, anonymized_id_by_original_id) for item in value]
    if isinstance(value, str):
        return anonymized_id_by_original_id.get(value, value)
    return value


def _restore_descriptions(worksheet, original_description_by_placeholder: dict[str, str]) -> None:
    """Replace placeholders, such as legend labels and Request Review descriptions."""
    # The sparse cell map avoids allocating blank cells in the worksheet's used rectangle.
    for cell in worksheet._cells.values():
        if isinstance(cell.value, str) and cell.value in original_description_by_placeholder:
            # The exporter removes control characters that XLSX cannot store.
            cell.value = _sanitize_excel_text(original_description_by_placeholder[cell.value])
            # Keep text that starts with "=" as text.
            cell.data_type = "s"


def _replace_workbook_descriptions(payload: dict) -> dict[str, str]:
    """Send each description that the workbook shows as a placeholder and return the originals.

    Style rule descriptions label the legend, and preference descriptions appear in the review
    sheets. The same text gets the same placeholder, so the legend still merges equal labels.
    """
    placeholder_by_description: dict[str, str] = {}
    export = payload.get("export") or {}
    entries = [rule for rule in export.get("formatting") or [] if rule.get("type") != "defaults"]
    entries += [
        preference
        for preference in payload["preferences"]
        if preference["type"] in {SHIFT_REQUEST, SHIFT_COUNT, SHIFT_TYPE_REQUIREMENT}
    ]
    for entry in entries:
        description = entry.get("description")
        if isinstance(description, str) and description:
            placeholder = f"\u2063{len(placeholder_by_description) + 1}\u2063"
            entry["description"] = placeholder_by_description.setdefault(description, placeholder)
    return {placeholder: description for description, placeholder in placeholder_by_description.items()}


def _remove_descriptions(value: Any, placeholders: dict[str, str]) -> Any:
    if isinstance(value, list):
        return [_remove_descriptions(item, placeholders) for item in value]
    if isinstance(value, dict):
        return {
            key: _remove_descriptions(item, placeholders)
            for key, item in value.items()
            if key != "description" or item in placeholders
        }
    return value


def prepare_optimizer_spec(schedule_spec_yaml: str, max_schedule_bytes: int) -> PreparedOptimizerSpec:
    """Replace people IDs and descriptions as the Optimize and Export page does."""
    validation = validate_frontend_schedule_spec_yaml(schedule_spec_yaml, max_schedule_bytes)
    if not validation.valid:
        raise ValueError(validation.render())
    # Send Defaults in place of a retired layout, which validation did not check.
    payload = discard_legacy_export_layout(_load_yaml(schedule_spec_yaml.encode("utf-8")))
    people = payload["people"]
    items = people["items"]
    # Optional sections are absent from a valid Schedule Spec that never declares them.
    groups = people.get("groups", [])
    used_ids = {group["id"] for group in groups}
    anonymized_id_by_original_id: dict[str, str] = {}
    original_id_by_anonymized_id: dict[str, str] = {}
    next_index = 1
    for item in items:
        anonymized_id = f"P{next_index}"
        while anonymized_id in used_ids:
            next_index += 1
            anonymized_id = f"P{next_index}"
        original_id = item["id"]
        anonymized_id_by_original_id[original_id] = anonymized_id
        original_id_by_anonymized_id[anonymized_id] = original_id
        used_ids.add(anonymized_id)
        item["id"] = anonymized_id
        next_index += 1

    for group in groups:
        group["members"] = _map_references(group["members"], anonymized_id_by_original_id)
    for preference in payload["preferences"]:
        kind = preference["type"]
        if kind == SHIFT_TYPE_REQUIREMENT:
            preference["qualifiedPeople"] = _map_references(
                preference.get("qualifiedPeople"), anonymized_id_by_original_id
            )
        elif kind in {SHIFT_REQUEST, SHIFT_TYPE_SUCCESSIONS, SHIFT_COUNT}:
            preference["person"] = _map_references(preference["person"], anonymized_id_by_original_id)
        elif kind == SHIFT_AFFINITY:
            for field_name in ("people1", "people2"):
                preference[field_name] = _map_references(preference[field_name], anonymized_id_by_original_id)

    export = payload.get("export") or {}
    for rule in export.get("formatting", []):
        if "people" in rule:
            rule["people"] = _map_references(rule["people"], anonymized_id_by_original_id)
    for column in export.get("columns") or []:
        for rule in column.get("peopleDisplay", []):
            rule["people"] = _map_references(rule["people"], anonymized_id_by_original_id)
    for rule in export.get("rows") or export.get("extraRows") or []:
        if "countPeople" in rule:
            rule["countPeople"] = _map_references(rule["countPeople"], anonymized_id_by_original_id)

    compiled = ScheduleSpec.model_validate(payload).compiled_schedule_spec
    history_days = max((len(history or ()) for history in compiled.histories), default=0)
    positioned, _, _, _ = position_export_columns(compiled.export.columns, len(compiled.dates), history_days)
    person_id_columns = tuple(span.start + 1 for span, column in positioned if column.rule.type == "person id")

    output = BytesIO()
    yaml = YAML(typ="safe")
    yaml.default_flow_style = False
    yaml.representer.sort_base_mapping_type_on_output = False
    original_description_by_placeholder = _replace_workbook_descriptions(payload)
    yaml.dump(_remove_descriptions(payload, original_description_by_placeholder), output)
    return PreparedOptimizerSpec(
        output.getvalue().decode("utf-8"),
        original_id_by_anonymized_id,
        len(items),
        person_id_columns,
        original_description_by_placeholder,
    )
