"""Anonymized optimizer submissions and restored workbook results."""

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

from io import BytesIO
from xml.etree import ElementTree
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from openpyxl import Workbook, load_workbook
from openpyxl.reader.excel import ExcelReader
from openpyxl.workbook.defined_name import DefinedName

from nurse_scheduling import schedule
from nurse_scheduling.ai import optimizer_privacy
from nurse_scheduling.ai.optimizer_privacy import OptimizerResultError, prepare_optimizer_spec, restore_people_ids
from nurse_scheduling.exporter import REQUEST_REVIEW_SHEET, _save_workbook, export_to_excel

from .ai_test_helper import base_schedule_payload, optimizer_workbook_bytes, parse_schedule, schedule_spec_yaml


def named_schedule() -> str:
    payload = base_schedule_payload()
    payload["description"] = "Alice's private schedule"
    payload["people"]["items"] = [
        {"id": "Alice", "description": "Alice's note", "history": []},
        {"id": "Bob", "description": "Bob's note", "history": []},
    ]
    payload["people"]["groups"] = [
        {"id": "P1", "description": "Keep this group ID", "members": ["Alice", "Bob"]},
        {"id": "STAFF", "description": "Group note", "members": ["Alice"]},
    ]
    payload["preferences"][1]["person"] = ["Alice"]
    payload["preferences"][1]["description"] = "Alice's wedding"
    payload["preferences"].extend(
        [
            {
                "type": "shift type requirement",
                "shiftType": ["D"],
                "requiredNumPeople": 1,
                "qualifiedPeople": ["Alice", "P1"],
                "date": ["FIRST"],
            },
            {
                "type": "shift affinity",
                "date": ["FIRST"],
                "people1": ["Alice"],
                "people2": ["Bob"],
                "shiftTypes": ["D"],
            },
        ]
    )
    payload["export"]["formatting"] = [{"type": "row", "people": ["Alice"], "description": "Private formatting note"}]
    payload["export"].pop("extraColumns", None)
    payload["export"]["columns"] = [
        {"type": "person id"},
        {"type": "people display", "header": "Role", "peopleDisplay": [{"people": ["Bob"], "displayValue": "Lead"}]},
        {"type": "dates"},
    ]
    payload["export"]["extraRows"] = [
        {"type": "defaults"},
        {"type": "count", "header": "Count", "countDisplayValues": ["D"], "countPeople": ["Bob"]},
    ]
    return schedule_spec_yaml(payload)


def test_optimizer_submission_matches_frontend_basic_anonymization() -> None:
    payload = parse_schedule(named_schedule())
    payload["preferences"][2]["description"] = "Staffing note"
    payload["preferences"].append(
        {
            "type": "shift count",
            "description": "Count note",
            "person": ["ALL"],
            "countDates": ["ALL"],
            "countShiftTypes": ["OFF"],
            "expression": "x >= T",
            "target": 1,
            "weight": 1,
        }
    )
    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    outbound = parse_schedule(prepared.submission_yaml)

    assert prepared.original_id_by_anonymized_id == {"P2": "Alice", "P3": "Bob"}
    assert [person["id"] for person in outbound["people"]["items"]] == ["P2", "P3"]
    assert outbound["people"]["groups"][0]["id"] == "P1"
    assert outbound["people"]["groups"][0]["members"] == ["P2", "P3"]
    assert outbound["preferences"][1]["person"] == ["P2"]
    assert outbound["preferences"][2]["qualifiedPeople"] == ["P2", "P1"]
    assert outbound["preferences"][3]["people1"] == ["P2"]
    assert outbound["preferences"][3]["people2"] == ["P3"]
    assert outbound["export"]["formatting"][0]["people"] == ["P2"]
    assert outbound["export"]["columns"][1]["peopleDisplay"][0]["people"] == ["P3"]
    assert outbound["export"]["extraRows"][0] == {"type": "defaults"}
    assert outbound["export"]["extraRows"][1]["countPeople"] == ["P3"]
    # Only the descriptions that the workbook shows travel, as placeholders.
    assert outbound["export"]["formatting"][0]["description"] == "\u20631\u2063"
    assert outbound["preferences"][1]["description"] == "\u20632\u2063"
    assert outbound["preferences"][2]["description"] == "\u20633\u2063"
    assert outbound["preferences"][4]["description"] == "\u20634\u2063"
    assert prepared.submission_yaml.count("description") == 4
    assert prepared.original_description_by_placeholder == {
        "\u20631\u2063": "Private formatting note",
        "\u20632\u2063": "Alice's wedding",
        "\u20633\u2063": "Staffing note",
        "\u20634\u2063": "Count note",
    }
    assert "wedding" not in prepared.submission_yaml
    assert "Alice" not in prepared.submission_yaml
    assert "Bob" not in prepared.submission_yaml


def test_optimizer_anonymizes_people_selectors_in_ordered_rows() -> None:
    payload = parse_schedule(named_schedule())
    config = payload["export"]
    _, count = config.pop("extraRows")
    config["rows"] = [count, {"type": "header"}, {"type": "people"}, {"type": "default counts"}]
    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    rows = parse_schedule(prepared.submission_yaml)["export"]["rows"]
    assert rows == [
        {**count, "countPeople": ["P3"]},
        {"type": "header"},
        {"type": "people"},
        {"type": "default counts"},
    ]


def test_optimizer_rejects_unwritable_person_id_before_anonymization() -> None:
    payload = base_schedule_payload()
    payload["people"]["items"][1]["id"] = "P2\x07"
    payload["people"]["groups"][0]["members"][1] = "P2\x07"
    with pytest.raises(ValueError, match="XLSX cannot store"):
        prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)


def test_optimizer_preserves_omitted_and_explicit_export_layouts() -> None:
    payload = base_schedule_payload()
    del payload["export"]
    outbound = parse_schedule(prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000).submission_yaml)
    assert "export" not in outbound

    payload["export"] = {"formatting": []}
    custom = parse_schedule(prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000).submission_yaml)
    assert custom["export"] == {"formatting": []}

    payload["export"] = {"columns": [{"type": "dates"}]}
    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    assert prepared.person_id_columns == ()

    payload["export"] = {
        "columns": [
            {"type": "history"},
            {"type": "person id"},
            {"type": "freeze"},
            {"type": "history"},
            {"type": "person id"},
            {"type": "dates"},
        ]
    }
    for person in payload["people"]["items"]:
        person.pop("history", None)
    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    assert prepared.person_id_columns == (1, 2)


def test_optimizer_sends_defaults_for_a_layout_with_retired_style_rules() -> None:
    # Validation discards the retired layout, so preparation must not walk its unchecked entries.
    payload = base_schedule_payload()
    payload["export"] = {"columns": [None], "formatting": [{"type": "cell", "note": "retired"}]}
    outbound = parse_schedule(prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000).submission_yaml)
    assert "export" not in outbound


def test_optimizer_locates_person_ids_after_history_days() -> None:
    payload = base_schedule_payload()
    payload["people"]["items"][0]["history"] = ["D", "D", "N"]
    payload["people"]["items"][1]["history"] = ["N"]
    columns = [{"type": "dates"}, {"type": "history", "displayFormat": "per-day"}, {"type": "person id"}]
    payload["export"] = {"columns": columns}
    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    assert prepared.person_id_columns == (6,)
    assert parse_schedule(prepared.submission_yaml)["export"]["columns"] == columns


def test_optimizer_workbook_restores_people_from_the_named_first_row() -> None:
    workbook = load_workbook(BytesIO(optimizer_workbook_bytes(("P1",))))
    sheet = workbook.active
    # Rows above the headers and between the headers and the people move the roster down to row 6.
    sheet.insert_rows(1, 2)
    sheet.insert_rows(5)
    sheet["A1"] = "P1"
    sheet["A5"] = "P1"
    sheet.defined_names.add(DefinedName("RosterPeople", attr_text=f"'{sheet.title}'!$A$6"))
    before = BytesIO()
    workbook.save(before)
    workbook.close()

    restored = load_workbook(BytesIO(restore_people_ids(before.getvalue(), {"P1": "Alice"}, 1)))
    assert [restored.active[cell].value for cell in ("A1", "A5", "A6")] == ["P1", "P1", "Alice"]
    restored.close()


def test_optimizer_workbook_restores_description_placeholders() -> None:
    workbook = load_workbook(BytesIO(optimizer_workbook_bytes(("P1",))))
    workbook.active["A6"] = "\u20631\u2063"
    review = workbook.create_sheet(REQUEST_REVIEW_SHEET)
    review.append(["Cell", "Person", "Date", "Description"])
    review.append(["B3", "P1", "2026-05-01", "\u20632\u2063"])
    review.append(["B4", "P1", "2026-05-02", "\u20633\u2063"])
    rows = workbook.create_sheet("Row Count Review")
    rows.append(["Cell", "Date", "Description"])
    rows.append(["C5", "2026-05-01", "\u20632\u2063"])
    columns = workbook.create_sheet("Column Count Review")
    columns.append(["Cell", "Person", "Description"])
    columns.append(["F3", "P1", "\u20632\u2063"])
    before = BytesIO()
    workbook.save(before)
    workbook.close()

    # The exporter removes control characters that XLSX cannot store, so the restored text does too.
    descriptions = {"\u20631\u2063": "Vacation request", "\u20632\u2063": "=Wedding", "\u20633\u2063": "Day\x01 off"}
    identities = {"P1": "Alice", "2026-05-01": "Bob"}
    restored = load_workbook(BytesIO(restore_people_ids(before.getvalue(), identities, 1, (1,), descriptions)))
    assert restored.active["A6"].value == "Vacation request"
    # The restored text stays text, even when it looks like a formula.
    assert restored[REQUEST_REVIEW_SHEET]["D2"].value == "=Wedding"
    assert restored[REQUEST_REVIEW_SHEET]["D2"].data_type == "s"
    assert restored[REQUEST_REVIEW_SHEET]["D3"].value == "Day off"
    assert restored["Row Count Review"]["B2"].value == "2026-05-01"
    assert restored["Column Count Review"]["B2"].value == "Alice"
    for name in ("Row Count Review", "Column Count Review"):
        assert restored[name]["C2"].value == "=Wedding"
        assert restored[name]["C2"].data_type == "s"
    restored.close()


def test_optimizer_workbook_restores_descriptions_without_adding_blank_cells() -> None:
    # The returned workbook sets the used range, so restoration visits only the cells that it stores.
    sheet = Workbook().active
    sheet["A1"] = "\u20631\u2063"
    sheet["CV100"] = "End"
    optimizer_privacy._restore_descriptions(sheet, {"\u20631\u2063": "Vacation request"})
    assert sheet["A1"].value == "Vacation request"
    assert len(sheet._cells) == 2


def test_optimizer_workbook_restores_ids_before_download_and_attachment() -> None:
    workbook = load_workbook(BytesIO(optimizer_workbook_bytes(("P2", "P3"))))
    workbook.active.sheet_properties.pageSetUpPr.fitToPage = True
    workbook.active.print_area = "A1:C4"
    workbook.active.column_dimensions["A"].width = 10
    workbook.active["A5"] = "A long summary label below the roster"
    snapshot = workbook.create_sheet("Original Assignments")
    snapshot.append(["Person ID", "2026-05-01"])
    snapshot.append(["P2", "P3"])
    snapshot.append(["P3", "OFF"])
    before = BytesIO()
    workbook.save(before)
    workbook.close()

    restored = restore_people_ids(before.getvalue(), {"P2": "陳小華測試姓名", "P3": "Bob"}, 2)
    workbook = load_workbook(BytesIO(restored))
    try:
        assert workbook.active["A3"].value == "陳小華測試姓名"
        assert workbook.active["A4"].value == "Bob"
        assert workbook.active.column_dimensions["A"].width == 16
        assert workbook.active.sheet_properties.pageSetUpPr.fitToPage
        assert workbook.active.print_area.endswith("!$A$1:$C$4")
        snapshot = workbook["Original Assignments"]
        assert snapshot["A2"].value == "陳小華測試姓名"
        assert snapshot["A3"].value == "Bob"
        assert snapshot["B2"].value == "P3"
        assert snapshot["B3"].value == "OFF"
    finally:
        workbook.close()


def test_optimizer_workbook_restoration_keeps_formula_results_and_shows_restored_names() -> None:
    spec = b"""
apiVersion: alpha
dates: {range: {startDate: 2025-01-01, endDate: 2025-01-02}}
people: {items: [{id: P1}, {id: P2}]}
shiftTypes: {items: [{id: D}, {id: N}]}
preferences:
  - {type: at most one shift per day}
  - {type: shift request, person: P1, date: '01', shiftType: N, weight: 5}
export:
  formatting:
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [D], fontColor: '#c00000', bold: false, underline: false}
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [N], fontColor: '#c00000'}
"""
    result = schedule(
        spec,
        prettify=True,
        forced_solution={(d, s, p): int(s == 0) for d in range(2) for s in range(2) for p in range(2)},
    )
    before = BytesIO()
    export_to_excel(result.dataframe, before, result.cell_export_info)

    restored = restore_people_ids(before.getvalue(), {"P1": "Alice", "P2": "Bob"}, 2)
    with ZipFile(BytesIO(restored)) as archive:
        styles = ElementTree.fromstring(archive.read("xl/styles.xml"))
        sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml"))
    fonts = styles.findall("./{*}dxfs/{*}dxf/{*}font")
    by_formula = {
        rule.findtext("{*}formula"): fonts[int(rule.attrib["dxfId"])]
        for rule in sheet.findall("./{*}conditionalFormatting/{*}cfRule")
    }
    cleared = by_formula['EXACT(B3,"D")']
    assert cleared.find("{*}b").attrib == {"val": "0"}
    assert cleared.find("{*}u").attrib == {"val": "none"}
    assert by_formula['EXACT(B3,"N")'].find("{*}b") is None
    assert by_formula['EXACT(B3,"N")'].find("{*}u") is None
    expected = load_workbook(BytesIO(before.getvalue()), data_only=True)
    cached = load_workbook(BytesIO(restored), data_only=True)
    formulas = load_workbook(BytesIO(restored))
    try:
        formula_cells = [
            (sheet.title, cell.coordinate)
            for sheet in formulas.worksheets
            for row in sheet.iter_rows()
            for cell in row
            if cell.data_type == "f"
        ]
        assert formula_cells
        for title, coordinate in formula_cells:
            value = expected[title][coordinate].value
            if title == "Request Review" and coordinate[0] == "B":
                assert value == "P1"
                value = "Alice"
            assert value is not None and cached[title][coordinate].value == value, (title, coordinate)
    finally:
        for workbook in (expected, cached, formulas):
            workbook.close()


def test_formula_cache_restore_keeps_sparse_worksheets_sparse() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = 2
    sheet["J10"] = "=A1*2"
    populated = set(sheet._cells)
    output = BytesIO()
    _save_workbook(workbook, output, {sheet: {"J10": 4}})
    try:
        assert optimizer_privacy._formula_caches(workbook, output.getvalue()) == {sheet: {"J10": 4}}
        assert set(sheet._cells) == populated
    finally:
        workbook.close()


def test_optimizer_workbook_without_roster_ids_restores_snapshot_and_review_names() -> None:
    workbook = load_workbook(BytesIO(optimizer_workbook_bytes(("P1",))))
    snapshot = workbook.create_sheet("Original Assignments")
    snapshot.append(["Person ID", "2026-05-01"])
    snapshot.append(["P1", "OFF"])
    review = workbook.create_sheet("Request Review")
    review.append(["Cell", "Person", "Date", "Description"])
    review.append(["A3", "P1", "2026-05-01", "P1"])
    count_review = workbook.create_sheet("Column Count Review")
    count_review.append(["Cell", "Person"])
    count_review.append(["C3", "P1"])
    before = BytesIO()
    workbook.save(before)
    workbook.close()

    restored = restore_people_ids(before.getvalue(), {"P1": "Alice"}, 1, ())
    workbook = load_workbook(BytesIO(restored))
    try:
        assert workbook.active["A3"].value == "P1"
        assert workbook["Original Assignments"]["A2"].value == "Alice"
        assert workbook["Request Review"]["B2"].value == "Alice"
        assert workbook["Request Review"]["D2"].value == "P1"
        assert workbook["Column Count Review"]["B2"].value == "Alice"
    finally:
        workbook.close()


@pytest.mark.parametrize("original_id", ["P1", "Alice"], ids=["identity", "restore"])
def test_optimizer_workbook_checks_the_total_merged_area_before_loading(monkeypatch, original_id) -> None:
    workbook = load_workbook(BytesIO(optimizer_workbook_bytes(("P1",))))
    workbook.active.merge_cells("B1:C1")
    workbook.create_sheet("Second sheet").merge_cells("B1:C1")
    output = BytesIO()
    workbook.save(output)
    workbook.close()

    def unexpected_binding(_reader):
        pytest.fail("Worksheets must not be bound before checking the merged area.")

    with monkeypatch.context() as patch:
        patch.setattr(optimizer_privacy, "MAX_OPTIMIZER_MERGED_CELLS", 3)
        patch.setattr(ExcelReader, "read_worksheets", unexpected_binding)
        with pytest.raises(OptimizerResultError, match="too many merged cells"):
            restore_people_ids(output.getvalue(), {"P1": original_id}, 1)

    monkeypatch.setattr(optimizer_privacy, "MAX_OPTIMIZER_MERGED_CELLS", 4)
    restored = restore_people_ids(output.getvalue(), {"P1": original_id}, 1)
    workbook = load_workbook(BytesIO(restored))
    try:
        assert workbook.active["A3"].value == original_id
        assert str(workbook["Second sheet"].merged_cells) == "B1:C1"
    finally:
        workbook.close()


def test_optimizer_workbook_rejects_invalid_result() -> None:
    with pytest.raises(OptimizerResultError, match="not an XLSX"):
        restore_people_ids(b"not a workbook", {"P1": "Alice"}, 1)


def test_optimizer_workbook_rejects_invalid_xml_without_anonymized_ids() -> None:
    # Corrupt workbook XML must still be rejected even when people IDs already equal P1..Pn.
    corrupt_zip = BytesIO()
    with ZipFile(corrupt_zip, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("xl/workbook.xml", "<broken")
    with pytest.raises(OptimizerResultError, match="could not be restored"):
        restore_people_ids(corrupt_zip.getvalue(), {"P1": "P1"}, 1)


def test_optimizer_submission_accepts_a_schedule_without_people_groups() -> None:
    payload = base_schedule_payload()
    payload["people"]["items"] = [{"id": "Alice", "description": "", "history": []}]
    del payload["people"]["groups"]
    payload["preferences"][1]["person"] = ["Alice"]

    prepared = prepare_optimizer_spec(schedule_spec_yaml(payload), 1_000_000)
    outbound = parse_schedule(prepared.submission_yaml)

    assert prepared.original_id_by_anonymized_id == {"P1": "Alice"}
    assert [person["id"] for person in outbound["people"]["items"]] == ["P1"]
    assert outbound["preferences"][1]["person"] == ["P1"]
