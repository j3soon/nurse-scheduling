"""Focused tests for exporter helpers and formatting edge cases."""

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

import base64
import copy
import json
import math
import os
import re
import shutil
import subprocess
import sys
from dataclasses import replace
from datetime import date
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from xml.etree import ElementTree
from zipfile import ZipFile

import pandas as pd
import pytest
import yaml
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.formula import ArrayFormula
from pydantic import ValidationError

# Add the project root to the Python path so imports will work when running directly
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from nurse_scheduling import exporter, models, schedule
from nurse_scheduling.errors import InputValidationError
from nurse_scheduling.export_defaults import (
    K_FILL_COLOR,
    K_REQUEST_FILL_COLOR,
    OFF_FILL_COLOR,
    OFF_REQUEST_FILL_COLOR,
    SHIFT_FILL_COLORS,
    SHIFT_REQUEST_FILL_COLORS,
)

from .schedule_test_helper import IGNORE_TESTS, TESTCASES_DIR, get_regression_testcases


def _display_count_spec():
    return yaml.safe_load("""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-03}
people:
  items: [{id: P1}, {id: P2}, {id: P3}]
  groups: [{id: Seniors, members: [P1, P3]}]
shiftTypes:
  items: [{id: D}, {id: D+}, {id: E}, {id: N}]
  groups: [{id: Day, members: [D, D+]}]
preferences: [{type: at most one shift per day}]
export:
  shiftDisplay:
    - {shiftTypes: [Day], displayValue: D}
    - {shiftTypes: [E], displayValue: '1'}
    - {shiftTypes: [N], displayValue: 'Q"*?'}
    - {shiftTypes: ["OFF"], displayValue: ''}
  columns:
    - {type: person id}
    - {type: person id, header: Copy}
    - {type: dates}
    - {type: empty}
    - {type: count, header: Days worked, countDisplayValues: [D, D], countDates: ['01', '03']}
    - {type: count, header: Designated D+, countDisplayValues: [D+], countDates: [ALL]}
    - {type: count, header: Literal text, countDisplayValues: ['1', 'Q"*?'], countDates: [ALL]}
    - {type: count, header: Blank cells, countDisplayValues: [''], countDisplayValueCoefficients: [['', 2]], countDates: [ALL]}
    - {type: count, header: Day or blank, countDisplayValues: [D, ''], countDates: [ALL]}
  extraRows:
    - {type: count, header: Seniors on day duty, countDisplayValues: [D], countPeople: [Seniors]}
""")


def _with_dates(columns):
    """Add the Dates block that a columns list needs, unless a Defaults entry supplies it."""
    return columns if {"type": "defaults"} in columns else [*columns, {"type": "dates"}]


def _export_display_count_spec(payload, path, *, prettify=True):
    assignments = [(0, 1, None), (0, 0, 1), (1, 2, 3)]
    solution = {
        (day, shift, person): int(assignment == shift)
        for person, days in enumerate(assignments)
        for day, assignment in enumerate(days)
        for shift in range(4)
    }
    result = schedule(yaml.safe_dump(payload).encode(), prettify=prettify, forced_solution=solution)
    with path.open("wb") as output:
        exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    return result


def test_display_value_counts_write_formulas_for_only_the_selected_roster_cells(tmp_path):
    path = tmp_path / "live.xlsx"
    result = _export_display_count_spec(_display_count_spec(), path)
    # Progress summaries can still read numeric totals from the DataFrame.
    assert list(result.dataframe.data.iloc[2, 6:9]) == [1, 0, 0]
    workbook = load_workbook(path)
    sheet = workbook.active
    assert sheet["G2"].value == "Days worked"
    # Excel needs the text comparison to evaluate each input in the range.
    assert sheet.array_formulae["G3"] == "G3"
    assert sheet.array_formulae["H3"] == "H3"
    assert sheet.array_formulae["C9"] == "C9"
    assert sheet.array_formulae["K3"] == "K3"
    assert "J3" not in sheet.array_formulae
    assert sheet["G3"].value.text == (
        '=SUMPRODUCT(--ISTEXT(C3:C3),--IFERROR(EXACT(C3:C3,"D"),FALSE))'
        '+SUMPRODUCT(--ISTEXT(E3:E3),--IFERROR(EXACT(E3:E3,"D"),FALSE))'
    )
    assert sheet["C9"].value.text == (
        '=SUMPRODUCT(--ISTEXT(C3:C3),--IFERROR(EXACT(C3:C3,"D"),FALSE))'
        '+SUMPRODUCT(--ISTEXT(C5:C5),--IFERROR(EXACT(C5:C5,"D"),FALSE))'
    )
    assert 'EXACT(C3:E3,"D+")' in sheet["H3"].value.text
    assert sheet["J3"].value == "=2*COUNTBLANK(C3:E3)"
    assert (sheet["D5"].data_type, sheet["D5"].value) == ("s", "1")
    assert 'EXACT(C5:E5,"Q""*?")' in sheet["I5"].value.text
    assert workbook.calculation.calcMode == "auto"
    assert workbook.calculation.fullCalcOnLoad
    workbook.close()

    # Readers in data-only mode use the values supplied by the exporter.
    cached = load_workbook(path, data_only=True)
    assert [cached.active[address].value for address in ("G3", "H3", "I5", "J3", "K3", "C9", "E9")] == [
        1,
        0,
        2,
        2,
        3,
        2,
        0,
    ]
    cached.close()

    plain = _export_display_count_spec(_display_count_spec(), tmp_path / "plain.xlsx", prettify=False)
    assert "display_count_formulas" not in plain.cell_export_info
    assert list(plain.dataframe.iloc[2]) == ["P1", "D", "D+", ""]


def _soffice_env() -> dict[str, str]:
    """Return the environment for soffice without LD_LIBRARY_PATH.

    The CUDA dev image lists /usr/lib/x86_64-linux-gnu in LD_LIBRARY_PATH. soffice then loads
    the system copies of its UNO libraries first and cannot find libreglo.so.
    """
    return {name: value for name, value in os.environ.items() if name != "LD_LIBRARY_PATH"}


SHEET_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


@pytest.fixture
def soffice():
    executable = shutil.which("soffice")
    if not executable:
        pytest.skip("requires LibreOffice Calc")
    return executable


def _convert_with_calc(soffice, tmp_path, paths, format_name="xlsx"):
    recalculated = tmp_path / "recalculated"
    recalculated.mkdir()
    profile = tmp_path / "calc-profile"
    conversion = subprocess.run(
        [
            soffice,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--convert-to",
            format_name,
            "--outdir",
            str(recalculated),
            *map(str, paths),
        ],
        check=False,
        capture_output=True,
        text=True,
        timeout=60,
        env=_soffice_env(),
    )
    assert conversion.returncode == 0, conversion.stderr
    return recalculated


def test_exported_formula_caches_match_calc(tmp_path, soffice):
    workbooks = []
    for filepath in sorted(get_regression_testcases()):
        source = Path(filepath)
        if source.stem in IGNORE_TESTS or source.with_suffix(".txt").is_file():
            continue
        result = schedule(source.read_bytes(), solver="ortools/cp-sat", prettify=True)
        if result.dataframe is None:
            continue
        path = tmp_path / "-".join(source.relative_to(TESTCASES_DIR).with_suffix(".xlsx").parts)
        with path.open("wb") as output:
            exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
        workbooks.append(path)

    # Calc keeps a nonempty cached result of an ordinary formula. An openpyxl save clears every
    # cached result, so Calc must calculate each formula that the comparison checks.
    uncached = tmp_path / "uncached"
    uncached.mkdir()
    for path in workbooks:
        workbook = load_workbook(path)
        workbook.save(uncached / path.name)
        workbook.close()
    recalculated = _convert_with_calc(soffice, tmp_path, [uncached / path.name for path in workbooks])
    differences = []
    formula_count = 0
    for path in workbooks:
        formulas = load_workbook(path)
        cached = load_workbook(path, data_only=True)
        calculated = load_workbook(recalculated / path.name, data_only=True)
        for sheet in formulas:
            for row in sheet.iter_rows():
                for cell in row:
                    if cell.data_type != "f":
                        continue
                    formula_count += 1
                    saved = cached[sheet.title][cell.coordinate].value
                    computed = calculated[sheet.title][cell.coordinate]
                    # Both empty text and an empty cached string can read back as None.
                    if ("" if saved is None else saved) != ("" if computed.value is None else computed.value) or (
                        computed.data_type == "e"
                    ):
                        differences.append(
                            f"{path.stem} {sheet.title} {cell.coordinate}: {saved!r} != {computed.value!r}"
                        )
        formulas.close()
        cached.close()
        calculated.close()
    assert formula_count > 0
    assert not differences, "\n".join(differences)


def test_display_value_counts_recalculate_after_roster_edits_in_calc(tmp_path, soffice):
    original = tmp_path / "live.xlsx"
    edited = tmp_path / "edited.xlsx"
    _export_display_count_spec(_display_count_spec(), original)
    workbook = load_workbook(original)
    for cell, value in {"E3": "D", "C5": "d", "D3": "unexpected", "D5": 1, "E5": "D+"}.items():
        workbook.active[cell] = value
    workbook.save(edited)
    workbook.close()

    recalculated = _convert_with_calc(soffice, tmp_path, [original, edited])

    def totals(path):
        counted_workbook = load_workbook(recalculated / path.name, data_only=True)
        try:
            return [counted_workbook.active[cell].value for cell in ("G3", "C9", "D9", "E9", "H5", "I5", "J3", "K3")]
        finally:
            counted_workbook.close()

    assert totals(original) == [1, 2, 1, 0, 0, 2, 2, 3]
    # Case, unexpected text, numeric cells, and wildcard-lookalikes contribute zero.
    # The D+ display value target can count an explicitly typed D+ and the blank count drops.
    assert totals(edited) == [2, 1, 0, 1, 1, 0, 0, 2]


def _role_count_spec():
    payload = _display_count_spec()
    config = payload["export"]
    roles = [{"people": ["ALL"], "displayValue": "Nurse"}, {"people": ["Seniors"], "displayValue": "Senior"}]
    config["columns"] = [
        {"type": "person id"},
        {"type": "people display", "header": "Role", "peopleDisplay": roles},
        {"type": "dates"},
        {"type": "empty"},
        {"type": "default counts"},
    ]
    match = {"header": "Role", "values": ["Senior", "Admin"]}
    config["extraRows"] = [
        {
            "type": "count",
            "header": "Senior D",
            "countDisplayValues": ["D"],
            "countPeople": ["ALL"],
            "countColumnValues": match,
        },
        {
            "type": "count",
            "header": "Senior off",
            "countDisplayValues": [""],
            "countPeople": ["ALL"],
            "countColumnValues": {"header": "Role", "values": ["Senior"]},
        },
    ]
    return payload


def test_count_rows_match_the_role_cell_of_each_person(tmp_path, soffice):
    original = tmp_path / "roles.xlsx"
    edited = tmp_path / "edited-roles.xlsx"
    _export_display_count_spec(_role_count_spec(), original)
    workbook = load_workbook(original)
    sheet = workbook.active
    # P1 and P3 are seniors. Column B holds the roles and columns C to E the dates.
    assert [sheet[f"B{row}"].value for row in range(3, 6)] == ["Senior", "Nurse", "Senior"]
    assert (sheet["A9"].value, sheet["A10"].value) == ("Senior D", "Senior off")
    assert sheet["C9"].value.text == (
        '=SUMPRODUCT(--ISTEXT(C3:C5),--IFERROR(EXACT(C3:C5,"D"),FALSE),EXACT(B3:B5,"Senior")+EXACT(B3:B5,"Admin"))'
    )
    assert sheet["E10"].value.text == '=SUMPRODUCT(--(E3:E5=""),--EXACT(B3:B5,"Senior"))'
    sheet["B4"] = "Admin"
    sheet["B5"] = "senior"
    workbook.save(edited)
    workbook.close()

    cells = [f"{col}{row}" for row in (9, 10) for col in "CDE"]
    cached = load_workbook(original, data_only=True)
    assert [cached.active[cell].value for cell in cells] == [2, 1, 0, 0, 0, 1]
    cached.close()
    recalculated = _convert_with_calc(soffice, tmp_path, [original, edited])

    def totals(path):
        counted_workbook = load_workbook(recalculated / path.name, data_only=True)
        try:
            return [counted_workbook.active[cell].value for cell in cells]
        finally:
            counted_workbook.close()

    assert totals(original) == [2, 1, 0, 0, 0, 1]
    # P2 now counts as Admin. The lowercase role no longer matches, so P3 drops out.
    assert totals(edited) == [2, 2, 1, 0, 0, 1]


@pytest.mark.parametrize("prettify", [True, False], ids=["styled", "plain"])
def test_alerts_list_unmet_requests_by_the_exact_assignments(prettify):
    payload = _display_count_spec()
    payload["preferences"] += [
        # P1 works D+ on 02, which shows D like D. The workbook counts this request as met.
        {"type": "shift request", "person": "P1", "date": "02", "shiftType": "D", "weight": 10},
        {"type": "shift request", "person": "P1", "date": "03", "shiftType": "OFF", "weight": 20},
        {"type": "shift request", "person": "P2", "date": "02", "shiftType": "E", "weight": 5},
        {"type": "shift request", "person": "P3", "date": "02", "shiftType": "E", "weight": -20},
        {"type": "shift request", "person": "P3", "date": "03", "shiftType": "N", "weight": -15},
    ]
    payload["preferences"].append(
        {"type": "shift request", "person": "ALL", "date": "ALL", "shiftType": "D+", "weight": -17}
    )
    payload["export"].pop("extraRows")
    alert = {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["ALL", "OFF"], "alert": True}
    payload["export"]["formatting"] = [
        {
            **alert,
            "description": "Critical",
            "when": [{"type": "shiftRequest", "status": "unmet", "weightRange": [10, ".inf"]}],
        },
        {
            **alert,
            "description": "Any",
            "when": [{"type": "shiftRequest", "status": "unmet", "weightRange": [0, ".inf"]}],
        },
        {
            **alert,
            "description": "Avoided",
            "when": [{"type": "shiftRequest", "status": "unmet", "weightRange": ["-.inf", -16]}],
        },
    ]
    assignments = [(0, 1, None), (0, 0, 1), (1, 2, 3)]
    solution = {
        (day, shift, person): int(assignment == shift)
        for person, days in enumerate(assignments)
        for day, assignment in enumerate(days)
        for shift in range(4)
    }
    result = schedule(
        yaml.safe_dump(payload).replace("'.inf'", ".inf").replace("'-.inf'", "-.inf").encode(),
        prettify=prettify,
        forced_solution=solution,
    )

    # A request that two alert rules match counts once. P3 on 03 is outside every weight range.
    assert result.cell_export_info["alerts"] == [
        {"person": "P1", "date": "2025-01-02", "requested": "D", "weight": 10, "rule": "Critical"},
        {"person": "P1", "date": "2025-01-02", "requested": "D+", "weight": -17, "rule": "Avoided"},
        {"person": "P2", "date": "2025-01-02", "requested": "E", "weight": 5, "rule": "Any"},
        {"person": "P2", "date": "2025-01-03", "requested": "D+", "weight": -17, "rule": "Avoided"},
        {"person": "P3", "date": "2025-01-01", "requested": "D+", "weight": -17, "rule": "Avoided"},
        {"person": "P3", "date": "2025-01-02", "requested": "E", "weight": -20, "rule": "Avoided"},
    ]
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    if prettify:
        workbook = load_workbook(output, data_only=True)
        review = workbook["Request Review"]
        assert review["L1"].value == "Alert at export"
        assert review["I2"].value == "Met"
        assert review["L2"].value == "Yes"
        assert review.auto_filter.ref == review.dimensions
        assert sum(row[-1] == "Yes" for row in review.values) == 6
        sheet = workbook["Schedule"]
        [total] = [cell for cell in sheet["A"] if cell.value == "Alerts at export"]
        assert 6 in [cell.value for cell in sheet[total.row]]
        assert sheet.cell(total.row + 1, 1).value == "Score"


@pytest.mark.parametrize("people_group", ["Team", "ALL"])
def test_request_shape_matches_builtin_and_named_people_groups(tmp_path, people_group):
    payload = _display_count_spec()
    payload["people"]["groups"].append({"id": "Team", "members": ["P1", "P2", "P3"]})
    payload["preferences"].append(
        {"type": "shift request", "person": [people_group], "date": ["02"], "shiftType": ["N"], "weight": 1}
    )
    payload["export"]["formatting"] = [
        {
            "type": "cell",
            "people": ["ALL"],
            "dates": ["ALL"],
            "shiftTypes": ["N"],
            "fontColor": "#c00000",
            "alert": True,
            "when": [
                {
                    "type": "shiftRequest",
                    "status": "unmet",
                    "requestShape": ["people-group-to-date-item"],
                }
            ],
        },
    ]
    path = tmp_path / "group requests.xlsx"
    result = _export_display_count_spec(payload, path)
    assert [(entry["person"], entry["date"]) for entry in result.cell_export_info["alerts"]] == [
        ("P1", "2025-01-02"),
        ("P2", "2025-01-02"),
        ("P3", "2025-01-02"),
    ]
    workbook = load_workbook(path)
    [formatting] = workbook["Schedule"].conditional_formatting
    assert str(formatting.sqref) == "D3:D5"
    assert formatting.rules[0].dxf.font.color.rgb == "FFC00000"
    workbook.close()


def _count_alert_spec():
    payload = _display_count_spec()
    payload["preferences"] += [
        {
            "type": "shift count",
            "description": "Minimum days off",
            "person": "ALL",
            "countDates": "ALL",
            "countShiftTypes": "OFF",
            "expression": "x >= T",
            "target": 1,
            "weight": 1,
            "labels": ["off minimum"],
        },
        {
            "type": "shift type requirement",
            "description": "Senior coverage",
            "shiftType": "D+",
            "requiredNumPeople": 1,
            "preferredNumPeople": 2,
            "weight": -1000000000000,
            "labels": ["senior coverage"],
        },
    ]
    layout = payload["export"]
    layout.pop("extraRows")
    layout["columns"] = [
        {"type": "person id"},
        {
            "type": "people display",
            "header": "Role",
            "peopleDisplay": [
                {"people": ["ALL"], "displayValue": "Nurse"},
                {"people": ["Seniors"], "displayValue": "Senior"},
            ],
        },
        {"type": "dates"},
        {"type": "count", "header": "OFF (Total)", "countDisplayValues": [""], "countDates": ["ALL"]},
    ]
    layout["rows"] = [
        {"type": "header"},
        {"type": "people"},
        {"type": "alert total"},
        {
            "type": "count",
            "header": "Senior D",
            "countDisplayValues": ["D"],
            "countPeople": ["ALL"],
            "countColumnValues": {"header": "Role", "values": ["Senior"]},
        },
        {"type": "legends"},
    ]
    layout["formatting"] = [
        {
            "type": "row",
            "matchHeader": "Senior D",
            "alert": True,
            "borderColor": "#dc2626",
            "when": [
                {
                    "type": "shiftTypeRequirement",
                    "labels": ["senior coverage"],
                    "compareTo": "preferred",
                    "compare": "below",
                }
            ],
        },
        {
            "type": "column",
            "matchHeader": "OFF (Total)",
            "alert": True,
            "borderColor": "#dc2626",
            "when": [{"type": "shiftCount", "labels": ["off minimum"], "compare": "below"}],
        },
    ]
    return payload


def test_alert_only_group_request_with_long_text_still_has_live_status(tmp_path, soffice):
    payload = _display_count_spec()
    label = "D" * 9000
    payload["export"].update(
        columns=[{"type": "person id"}, {"type": "dates"}],
        extraRows=[],
        formatting=[
            {
                "type": "cell",
                "people": ["ALL"],
                "dates": ["ALL"],
                "shiftTypes": ["ALL"],
                "alert": True,
                "when": [{"type": "shiftRequest", "status": "unmet"}],
            }
        ],
    )
    payload["export"]["shiftDisplay"][0]["displayValue"] = label
    payload["preferences"].append(
        {
            "type": "shift request",
            "person": "Seniors",
            "date": "02",
            "shiftType": "Day",
            "weight": 2,
        }
    )
    original = tmp_path / "long alert.xlsx"
    _export_display_count_spec(payload, original)
    cached = load_workbook(original, data_only=True)
    assert cached["Request Review"]["I2"].value == "Unmet"
    assert cached["Request Review"]["L2"].value == "Yes"
    cached.close()
    workbook = load_workbook(original)
    assert workbook["Request Display Values"].sheet_state == "hidden"
    assert "$A$2:$A$2" in workbook["Request Review"]["I2"].value.text
    workbook["Schedule"][workbook["Request Review"]["A2"].value] = label
    edited = tmp_path / "edited long alert.xlsx"
    workbook.save(edited)
    workbook.close()
    recalculated = _convert_with_calc(soffice, tmp_path, [edited])
    workbook = load_workbook(recalculated / edited.name, data_only=True)
    assert workbook["Request Review"]["I2"].value == "Met"
    assert workbook["Request Review"]["L2"].value == "Yes"
    workbook.close()


@pytest.fixture
def count_alert_workbook(tmp_path):
    output = tmp_path / "count alerts.xlsx"
    _export_display_count_spec(_count_alert_spec(), output)
    return output


@pytest.mark.parametrize(("preferred", "target"), [(2, 2), (None, 1)])
def test_preferred_staffing_target_uses_the_required_count_when_unset(preferred, target):
    payload = _count_alert_spec()
    requirement = payload["preferences"][-1]
    if preferred is None:
        del requirement["preferredNumPeople"]
    style = models.ScheduleSpec.model_validate(payload).compiled_schedule_spec.export.formatting[0]
    assert {check.target for check in style.count_checks} == {target}


def test_count_alerts_record_exact_assignments_and_style_existing_totals(count_alert_workbook):
    output = count_alert_workbook
    book = load_workbook(output, data_only=True)
    sheet = book["Schedule"]
    assert sheet["A6"].value == "Alerts at export"
    assert 5 in [cell.value for cell in sheet[6]]
    assert sheet["C7"].value == 2
    row_review = book["Row Count Review"]
    column_review = book["Column Count Review"]
    headers, *rows = row_review.values
    column_headers, *columns = column_review.values
    assert headers == (
        "Cell",
        "Date",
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
    )
    assert rows == [
        (
            "C7",
            "2025-01-01",
            "Senior coverage",
            "Senior D",
            "Want",
            "≥ 2",
            1,
            "N/A",
            "Unmet at export",
            "Soft",
            -1000000000000,
            "Yes",
        ),
        (
            "D7",
            "2025-01-02",
            "Senior coverage",
            "Senior D",
            "Want",
            "≥ 2",
            1,
            "N/A",
            "Unmet at export",
            "Soft",
            -1000000000000,
            "Yes",
        ),
        (
            "E7",
            "2025-01-03",
            "Senior coverage",
            "Senior D",
            "Want",
            "≥ 2",
            1,
            "N/A",
            "Unmet at export",
            "Soft",
            -1000000000000,
            "Yes",
        ),
    ]
    assert column_headers == ("Cell", "Person", *headers[2:])
    assert columns == [
        ("F3", "P1", "Minimum days off", "OFF (Total)", "Want", "≥ 1", 1, 1, "Met", "Soft", 1, "No"),
        ("F4", "P2", "Minimum days off", "OFF (Total)", "Want", "≥ 1", 0, 0, "Unmet", "Soft", 1, "Yes"),
        ("F5", "P3", "Minimum days off", "OFF (Total)", "Want", "≥ 1", 0, 0, "Unmet", "Soft", 1, "Yes"),
    ]
    assert row_review["A2"].hyperlink.target == "#'Schedule'!C7"
    assert column_review["A2"].hyperlink.target == "#'Schedule'!F3"
    for review in (row_review, column_review):
        assert review.auto_filter.ref == "A1:L4"
        assert review.freeze_panes == "B2"
        assert review["K2"].data_type == "n"
        assert review["K2"].number_format == "0"
        assert review.column_dimensions["K"].width >= len("-1000000000000")
    samples = {
        cell.value: cell.border.left.color.rgb
        for cell in sheet["A"]
        if cell.value in ("Senior D below target", "OFF (Total) below target")
    }
    assert samples == {"Senior D below target": "FFDC2626", "OFF (Total) below target": "FFDC2626"}
    formula_book = load_workbook(output)
    assert '"Senior"' in formula_book["Schedule"]["C7"].value.text
    assert {
        (str(entry.sqref), tuple(rule.formula))
        for entry in formula_book["Schedule"].conditional_formatting
        for rule in entry.rules
    } == {("C7:E7", ("C7<2",)), ("F3:F5", ("F3<1",))}


def test_count_review_shows_an_upper_limit_and_links_an_exact_staffing_count(tmp_path):
    payload = _count_alert_spec()
    payload["preferences"][-2].update(expression="x <= T", target=0)
    payload["export"]["formatting"][1]["when"][0]["compare"] = "above"
    payload["export"]["shiftDisplay"].append({"shiftTypes": ["D+"], "displayValue": "D+"})
    staffing_count = payload["export"]["rows"][3]
    staffing_count.pop("countColumnValues")
    staffing_count["countDisplayValues"] = ["D+"]
    output = tmp_path / "exact counts.xlsx"
    _export_display_count_spec(payload, output)

    book = load_workbook(output, data_only=True)
    assert [row[4:9] for row in list(book["Row Count Review"].values)[1:]] == [("Want", "≥ 2", 1, 1, "Unmet")] * 3
    assert [row[4:9] for row in list(book["Column Count Review"].values)[1:]] == [
        ("Want", "≤ 0", 1, 1, "Unmet"),
        ("Want", "≤ 0", 0, 0, "Met"),
        ("Want", "≤ 0", 0, 0, "Met"),
    ]


def _compact_count_spec():
    return yaml.safe_load("""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
  groups: [{id: FREEDAY, members: ['01']}, {id: WORKDAY, members: ['02']}]
people:
  items: [{id: P1}, {id: P2}, {id: P3}]
  groups: [{id: Senior Nurses, members: [P1]}, {id: Students, members: [P3]}]
shiftTypes:
  items: [{id: D}, {id: D+}, {id: D~}]
  groups: [{id: Day, members: [D, D+, D~]}]
preferences:
  - {type: at most one shift per day}
  - type: shift type requirement
    shiftType: [D+]
    requiredNumPeople: 1
    qualifiedPeople: [Senior Nurses]
    weight: -1
    labels: [day senior staffing]
  - type: shift count
    person: ALL
    countDates: ALL
    countShiftTypes: 'OFF'
    expression: x >= T
    target: 1
    weight: 1
    labels: [total off target]
export: {template: nurse-ward-compact}
""")


def _export_compact_count_spec(payload, *, data_only=False):
    # P1 works D+ and P2 works D on both dates. The student P3 works D~ on the FREEDAY only.
    assignments = {(0, 1, 0), (1, 1, 0), (0, 0, 1), (1, 0, 1), (0, 2, 2)}
    solution = {
        (day, shift, person): int((day, shift, person) in assignments)
        for day in range(2)
        for shift in range(len(payload["shiftTypes"]["items"]))
        for person in range(3)
    }
    result = schedule(yaml.safe_dump(payload).encode(), prettify=True, forced_solution=solution)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    return load_workbook(output, data_only=data_only)


def _count_formats(sheet):
    return {
        (str(entry.sqref), rule.formula[0]): rule.dxf
        for entry in sheet.conditional_formatting
        for rule in entry.rules
        if re.fullmatch(r"[A-Z]+\d+[<>]\d+", rule.formula[0])
    }


def test_compact_count_styles_use_bold_red_text_and_share_a_legend_entry():
    sheet = _export_compact_count_spec(_compact_count_spec())["Schedule"]
    formats = _count_formats(sheet)
    assert len(formats) == 2
    for dxf in formats.values():
        assert (dxf.font.color.rgb, dxf.font.b) == ("FFDC2626", True)
        assert dxf.border is None
    [sample] = [cell for cell in sheet["A"] if cell.value == "Count below target"]
    assert (sample.font.color.rgb, sample.font.b, sample.border.left.style) == ("FFDC2626", True, None)
    [total] = [cell for cell in sheet["A"] if cell.value == "Alerts at export"]
    assert total.row == sample.row - 2
    assert all(cell.value is None for cell in sheet[total.row + 1])


def _summed_day_staffing_spec(reduction="sum"):
    payload = _compact_count_spec()
    payload["preferences"][1]["preferredNumPeople"] = 2
    payload["preferences"].append(
        {
            "type": "shift type requirement",
            "shiftType": ["D"],
            "requiredNumPeople": 1,
            "preferredNumPeople": 2,
            "weight": -1,
            "labels": ["day regular staffing"],
        }
    )
    condition = {
        "type": "shiftTypeRequirement",
        "labels": ["day regular staffing", "day senior staffing"],
        "compare": "below",
        "compareTo": "preferred",
        **({"reduction": reduction} if reduction else {}),
    }
    # The summing style comes first, but the Senior D default still reports the senior shortfalls.
    payload["export"]["formatting"] = [
        {"type": "row", "matchHeader": "D Count", "fontColor": "#dc2626", "alert": True, "when": [condition]},
        {"type": "defaults"},
    ]
    return payload


def test_count_style_sums_targets_and_reports_each_shortfall_once():
    book = _export_compact_count_spec(_summed_day_staffing_spec(), data_only=True)
    sheet = book["Schedule"]
    d_count = next(row for row in sheet.iter_rows() if row[0].value == "D Count")
    # Each date needs 2 regular and 2 senior nurses, and the live total compares with 4.
    assert {formula for _, formula in _count_formats(sheet)} >= {f"{d_count[2].coordinate}<4"}
    rows = list(book["Column Count Review"].values)[1:] + list(book["Row Count Review"].values)[1:]
    review = [(row[3], row[1], row[6], row[5]) for row in rows if row[-1] == "Yes"]
    assert review == [
        ("OFF (Total)", "P1", 0, "≥ 1"),
        ("OFF (Total)", "P2", 0, "≥ 1"),
        ("Senior D", "2025-01-01", 1, "≥ 2"),
        ("Senior D", "2025-01-02", 1, "≥ 2"),
        ("D Count", "2025-01-01", 1, "≥ 2"),
        ("D Count", "2025-01-02", 1, "≥ 2"),
    ]


def test_count_review_links_to_one_target_even_without_its_own_alert():
    payload = _summed_day_staffing_spec()
    payload["export"]["formatting"] = [
        payload["export"]["formatting"][0],
        {
            "type": "row",
            "matchHeader": "Senior D",
            "fontColor": "#dc2626",
            "when": [
                {
                    "type": "shiftTypeRequirement",
                    "labels": ["day senior staffing"],
                    "compareTo": "preferred",
                    "compare": "below",
                }
            ],
        },
    ]
    book = _export_compact_count_spec(payload)
    sheet = book["Schedule"]
    senior_row = next(row for row in sheet.iter_rows() if row[0].value == "Senior D")
    assert "Column Count Review" not in book.sheetnames
    review = book["Row Count Review"]
    hits = [row for row in review.iter_rows(min_row=2) if row[3].value == "Senior D"]
    assert len(hits) == 2
    assert hits[0][0].hyperlink.target == f"#'Schedule'!{senior_row[2].coordinate}"


def test_later_date_style_overrides_only_its_properties_on_a_conditional_count():
    payload = _summed_day_staffing_spec()
    payload["export"]["formatting"][0]["bold"] = True
    payload["export"]["formatting"].append({"type": "column", "dates": ["01"], "fontColor": "#0000ff"})
    sheet = _export_compact_count_spec(payload)["Schedule"]
    row = next(row for row in sheet.iter_rows() if row[0].value == "D Count")
    first, second = row[2:4]
    assert first.font.color.rgb == "FF0000FF"
    for cell, expected_color in [(first, None), (second, "FFDC2626")]:
        [rule] = [
            rule for entry in sheet.conditional_formatting if cell.coordinate in entry.sqref for rule in entry.rules
        ]
        assert rule.formula == [f"{cell.coordinate}<4"]
        assert rule.dxf.font.b is True
        color = rule.dxf.font.color
        assert (color.rgb if color is not None else None) == expected_color


@pytest.mark.parametrize("fixed_first", [True, False], ids=["fixed-first", "fixed-last"])
def test_count_bottom_border_keeps_fixed_date_right_border(fixed_first):
    payload = _summed_day_staffing_spec()
    count_style = payload["export"]["formatting"][0]
    count_style["bottomBorderColor"] = "#00cc00"
    fixed_style = {"type": "column", "dates": ["01"], "rightBorderColor": "#cc0000"}
    payload["export"]["formatting"] = [fixed_style, count_style] if fixed_first else [count_style, fixed_style]
    sheet = _export_compact_count_spec(payload)["Schedule"]
    first, second = next(row for row in sheet.iter_rows() if row[0].value == "D Count")[2:4]
    assert first.border.right.color.rgb == "FFCC0000"
    for cell, expected_color in [(first, "FFCC0000"), (second, None)]:
        [rule] = [
            rule for entry in sheet.conditional_formatting if cell.coordinate in entry.sqref for rule in entry.rules
        ]
        assert rule.dxf.border.bottom.color.rgb == "FF00CC00"
        right = rule.dxf.border.right
        assert (right.color.rgb if right and right.color else None) == expected_color


def test_count_border_keeps_fixed_side_only_when_competing_comparison_is_inactive():
    payload = _summed_day_staffing_spec()
    bottom_style = payload["export"]["formatting"][0]
    bottom_style["bottomBorderColor"] = "#00cc00"
    right_style = {
        "type": "row",
        "matchHeader": "D Count",
        "rightBorderColor": "#0000cc",
        "when": [
            {
                "type": "shiftTypeRequirement",
                "labels": ["day regular staffing"],
                "compareTo": "preferred",
                "compare": "above",
            }
        ],
    }
    fixed_style = {"type": "column", "dates": ["01"], "rightBorderColor": "#cc0000"}
    payload["export"]["formatting"] = [fixed_style, right_style, bottom_style]
    sheet = _export_compact_count_spec(payload)["Schedule"]
    first, second = next(row for row in sheet.iter_rows() if row[0].value == "D Count")[2:4]
    anchor = first.coordinate
    rules = sorted(
        (rule for entry in sheet.conditional_formatting if first.coordinate in entry.sqref for rule in entry.rules),
        key=lambda rule: rule.priority,
    )
    assert [rule.formula for rule in rules] == [
        [f"AND({anchor}<4,{anchor}<=2)"],
        [f"AND({anchor}<4,{anchor}>2)"],
        [f"{anchor}>2"],
    ]
    fallback, bottom_only, right_only = [rule.dxf.border for rule in rules]
    assert fallback.right.color.rgb == "FFCC0000"
    assert fallback.bottom.color.rgb == bottom_only.bottom.color.rgb == "FF00CC00"
    assert bottom_only.right is None
    assert right_only.right.color.rgb == "FF0000CC"
    assert not any(
        rule.formula[0].startswith("AND(")
        for entry in sheet.conditional_formatting
        if second.coordinate in entry.sqref
        for rule in entry.rules
    )


def test_count_style_needs_reduction_for_several_targets_on_one_cell():
    with pytest.raises(ValidationError) as error:
        models.ScheduleSpec.model_validate(_summed_day_staffing_spec(reduction=None))
    assert (
        "The style rule for the count row 'D Count' finds several targets for one count cell: the shift type "
        "requirement with the label 'day senior staffing' (preferences[1]) and the shift type requirement with the "
        "label 'day regular staffing' (preferences[3]). Set 'reduction: sum' to add them"
    ) in str(error.value)


def _add_style(payload, header, labels):
    condition = {"type": "shiftTypeRequirement", "labels": labels, "compare": "below", "compareTo": "required"}
    payload["export"]["formatting"] = [
        {"type": "defaults"},
        {"type": "row", "matchHeader": header, "fontColor": "#dc2626", "when": [condition]},
    ]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (
            lambda payload: payload["preferences"][2].update(countDates=["01"]),
            (
                "The Nurse ward (compact) style rule for the count column 'OFF (Total)' compares it with the shift "
                "count with the label 'total off target' (preferences[2]). That shift count must count the same dates "
                "as the column and have one target."
            ),
        ),
        (
            lambda payload: payload["preferences"][2].update(person=[]),
            (
                "The Nurse ward (compact) style rule for the count column 'OFF (Total)' matches the shift count "
                "with the label 'total off target' (preferences[2]), but the matching shift count selections "
                "contain no people."
            ),
        ),
        (
            lambda payload: payload["preferences"][1].update(date=[]),
            (
                "The Nurse ward (compact) style rule for the count row 'Senior D' matches the shift type "
                "requirement with the label 'day senior staffing' (preferences[1]), but the matching shift type "
                "requirement selections contain no dates."
            ),
        ),
        (
            lambda payload: payload["preferences"][1].update(shiftType=["D", "D+"]),
            (
                "The Nurse ward (compact) style rule for the count row 'Senior D' compares it with the shift type "
                "requirement with the label 'day senior staffing' (preferences[1]). That requirement must name one "
                "shift type or one aggregate group."
            ),
        ),
        (
            lambda payload: _add_style(payload, "Senior D", ["night senior staffing"]),
            (
                "The style rule for the count row 'Senior D' needs a shift type requirement with the label "
                "'night senior staffing', but no shift type requirement has it."
            ),
        ),
        (
            lambda payload: payload["preferences"].append(copy.deepcopy(payload["preferences"][1])),
            (
                "The Nurse ward (compact) style rule for the count row 'Senior D' finds several targets for one count "
                "cell: the shift type requirement with the label 'day senior staffing' (preferences[1]) and the shift "
                "type requirement with the label 'day senior staffing' (preferences[3]). Remove the label from one of "
                "them."
            ),
        ),
        (
            lambda payload: _add_style(payload, "Senior N", ["day senior staffing"]),
            "The style rule for the count row 'Senior N' needs exactly one count row with that header. Found 0.",
        ),
    ],
)
def test_count_style_errors_name_the_style_and_the_preference(change, message):
    payload = _compact_count_spec()
    change(payload)
    with pytest.raises(ValidationError) as error:
        models.ScheduleSpec.model_validate(payload)
    assert message in str(error.value)


def test_compact_day_count_leaves_out_students_and_compares_with_the_summed_targets():
    payload = _compact_count_spec()
    payload["preferences"].append(
        {
            "type": "shift type requirement",
            "shiftType": ["D"],
            "requiredNumPeople": 1,
            "preferredNumPeople": 2,
            "weight": -1,
            "labels": ["day regular staffing"],
        }
    )
    values = _export_compact_count_spec(payload, data_only=True)
    book = _export_compact_count_spec(payload)
    sheet = book["Schedule"]
    d_count = next(row for row in sheet.iter_rows() if row[0].value == "D Count")
    # The student P3 also shows D on the FREEDAY, but the count leaves P3 out.
    assert [values["Schedule"][cell.coordinate].value for cell in d_count[2:4]] == [2, 2]
    assert '"Student"' not in d_count[2].value.text and '"Nurse"' in d_count[2].value.text
    # The day needs 2 regular nurses and 1 senior nurse.
    assert (f"{d_count[2].coordinate}:{d_count[3].coordinate}", f"{d_count[2].coordinate}<3") in _count_formats(sheet)
    review = list(values["Column Count Review"].values)[1:] + list(values["Row Count Review"].values)[1:]
    assert [(row[3], row[1], row[6], row[5]) for row in review if row[-1] == "Yes"] == [
        ("OFF (Total)", "P1", 0, "≥ 1"),
        ("OFF (Total)", "P2", 0, "≥ 1"),
        ("D Count", "2025-01-01", 1, "≥ 2"),
        ("D Count", "2025-01-02", 1, "≥ 2"),
    ]
    assert [row[5:] for row in review if row[3] == "Senior D"] == [
        ("= 1", 1, "N/A", "Met at export", "Hard", None, "No")
    ] * 2


def test_row_count_review_shows_the_staffing_target_that_each_style_selects():
    payload = _compact_count_spec()
    payload["preferences"].append(
        {
            "type": "shift type requirement",
            "shiftType": ["D"],
            "requiredNumPeople": 1,
            "preferredNumPeople": 2,
            "weight": -3,
            "labels": ["day regular staffing"],
        }
    )
    payload["export"]["formatting"] = [
        {
            "type": "row",
            "matchHeader": "D Count",
            "alert": True,
            "when": [
                {
                    "type": "shiftTypeRequirement",
                    "labels": ["day regular staffing"],
                    "compare": compare,
                    "compareTo": compare_to,
                }
            ],
        }
        for compare in ("below", "above")
        for compare_to in ("required", "preferred")
    ]
    book = _export_compact_count_spec(payload, data_only=True)
    review = [(row[1], *row[4:7], *row[8:]) for row in list(book["Row Count Review"].values)[1:]]
    # The required count is a hard minimum. Each person below the preferred count costs the weight.
    # Styles that compare in the other direction select the same targets, so they add no rows.
    assert review == [
        ("2025-01-01", "Want", "≥ 1", 1, "Met at export", "Hard", None, "No"),
        ("2025-01-02", "Want", "≥ 1", 1, "Met at export", "Hard", None, "No"),
        ("2025-01-01", "Want", "≥ 2", 1, "Unmet at export", "Soft", -3, "Yes"),
        ("2025-01-02", "Want", "≥ 2", 1, "Unmet at export", "Soft", -3, "Yes"),
    ]


@pytest.mark.parametrize(
    ("expression", "target", "weight", "direction", "requested", "formula", "statuses", "hardness"),
    [
        ("x >= T", 2, -math.inf, "Avoid", "≥ 2", "H2<2", ["Met", "Met", "Met"], ("Hard", "-Infinity")),
        ("x >= T", 1, -2, "Avoid", "≥ 1", "H2<1", ["Unmet", "Met", "Met"], ("Soft", -2)),
        ("x < T", 1, -2, "Avoid", "< 1", "H2>=1", ["Met", "Unmet", "Unmet"], ("Soft", -2)),
        ("x = T", 1, 3, "Want", "= 1", "H2=1", ["Met", "Unmet", "Unmet"], ("Soft", 3)),
        ("|x - T|^2", 1, -1, "Avoid", "|x - 1|²", "H2=1", ["Met", "Unmet", "Unmet"], ("Soft", -1)),
    ],
)
def test_column_count_review_shows_the_shift_count_expression_and_its_direction(
    tmp_path, expression, target, weight, direction, requested, formula, statuses, hardness
):
    payload = _count_alert_spec()
    payload["preferences"][-2].update(expression=expression, target=target, weight=weight)
    output = tmp_path / "expression.xlsx"
    _export_display_count_spec(payload, output)

    # P1 has one day off, and P2 and P3 have none.
    rows = list(load_workbook(output, data_only=True)["Column Count Review"].values)[1:]
    assert [(row[4], row[5], row[6]) for row in rows] == [(direction, requested, count) for count in (1, 0, 0)]
    assert [row[8] for row in rows] == statuses
    assert {row[9:11] for row in rows} == {hardness}
    status = load_workbook(output)["Column Count Review"]["I2"].value
    assert status == f'=IF(ISNUMBER(H2),IF({formula},"Met","Unmet"),"Unavailable")'


def test_count_review_links_a_live_count_that_a_style_in_the_other_direction_selects(tmp_path):
    payload = _count_alert_spec()
    layout = payload["export"]
    off_style = layout["formatting"][1]
    layout["columns"].append(
        {"type": "count", "header": "OFF or D", "countDisplayValues": ["", "D"], "countDates": ["ALL"]}
    )
    # The first style alerts on a count that also counts D, so only the second style links an exact count.
    layout["formatting"][1:] = [
        {**off_style, "matchHeader": "OFF or D"},
        {**off_style, "when": [{**off_style["when"][0], "compare": "above"}]},
    ]
    output = tmp_path / "both directions.xlsx"
    _export_display_count_spec(payload, output)

    rows = list(load_workbook(output, data_only=True)["Column Count Review"].values)[1:]
    assert [(row[0], row[3], row[6], row[7], row[8]) for row in rows] == [
        ("F3", "OFF (Total)", 1, 1, "Met"),
        ("F4", "OFF (Total)", 0, 0, "Unmet"),
        ("F5", "OFF (Total)", 0, 0, "Unmet"),
    ]


def test_column_count_review_status_follows_the_preference_and_the_alert_follows_the_style(tmp_path):
    payload = _count_alert_spec()
    payload["preferences"][-2].update(target=0, weight=math.inf)
    payload["export"]["formatting"][1]["when"][0]["compare"] = "above"
    output = tmp_path / "alert above.xlsx"
    _export_display_count_spec(payload, output)

    rows = list(load_workbook(output, data_only=True)["Column Count Review"].values)[1:]
    # The style alerts on the day off of P1, but every count meets the hard minimum of 0.
    assert [row[4:] for row in rows] == [
        ("Want", "≥ 0", 1, 1, "Met", "Hard", "Infinity", "Yes"),
        ("Want", "≥ 0", 0, 0, "Met", "Hard", "Infinity", "No"),
        ("Want", "≥ 0", 0, 0, "Met", "Hard", "Infinity", "No"),
    ]


@pytest.mark.parametrize(
    ("role_rules", "expected"),
    [
        # P1 is Senior, P2 has a blank Role, and P3 is Student.
        (
            [
                {"people": ["Senior Nurses"], "displayValue": "Senior"},
                {"people": ["Students"], "displayValue": "Student"},
            ],
            (1, 1),
        ),
        # Only P1 matches a staffing role. P2 and P3 show Agency.
        (
            [{"people": ["ALL"], "displayValue": "Agency"}, {"people": ["Senior Nurses"], "displayValue": "Senior"}],
            (1, 1),
        ),
        ([{"people": ["Students"], "displayValue": "Student"}], (0, 0)),
        ([], (0, 0)),
        # Without a Role column, all three people count on the FREEDAY and two on the WORKDAY.
        (None, (3, 2)),
    ],
    ids=["blank-and-student", "custom-role", "student-only", "empty-role-column", "no-role-column"],
)
def test_compact_day_count_matches_staff_roles_when_the_role_column_exists(role_rules, expected):
    payload = _compact_count_spec()
    columns = [{"type": "person id"}]
    if role_rules is not None:
        columns.append({"type": "people display", "header": "Role", "peopleDisplay": role_rules})
    payload["export"]["columns"] = [*columns, {"type": "dates"}]
    values = _export_compact_count_spec(payload, data_only=True)["Schedule"]
    d_count = next(row for row in values.iter_rows(values_only=True) if row[0] == "D Count")
    assert d_count[-2:] == expected


@pytest.mark.parametrize("app_version", [None, "v0.2.0"])
def test_tagged_workbook_leaves_out_count_review_whose_ids_it_cannot_restore(app_version):
    payload = yaml.safe_load("""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: P1}, {id: P2}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - type: shift count
    person: ALL
    countDates: ALL
    countShiftTypes: 'OFF'
    expression: x >= T
    target: 1
    weight: 1
    labels: [total off target]
  - type: shift type requirement
    shiftType: [D]
    requiredNumPeople: 2
    weight: -1
    labels: [day regular staffing]
export: {template: nurse-ward-compact}
""")
    if app_version:
        payload["appVersion"] = app_version
    # Both people work every day, so each misses the day off that the count asks for.
    solution = {(day, 0, person): 1 for day in range(2) for person in range(2)}
    result = schedule(yaml.safe_dump(payload).encode(), prettify=True, forced_solution=solution)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    # The v0.2.0 frontend restores names only on the first worksheet, so a review sheet would keep the IDs.
    review_sheets = {"Row Count Review", "Column Count Review"}
    assert review_sheets & set(load_workbook(output).sheetnames) == (set() if app_version else review_sheets)


def test_count_review_updates_matching_counts_and_keeps_alerts_at_export_in_calc(
    tmp_path, soffice, count_alert_workbook
):
    original = load_workbook(count_alert_workbook, data_only=True)
    assert original["Schedule"]["D7"].value == 1
    assert [original["Column Count Review"][cell].value for cell in ("G3", "H3", "I3", "L3")] == [0, 0, "Unmet", "Yes"]
    original.close()
    edited = tmp_path / "edited coverage.xlsx"
    workbook = load_workbook(count_alert_workbook)
    workbook["Schedule"]["B4"] = "Senior"
    workbook["Schedule"]["A4"] = "Renamed"
    workbook["Schedule"]["C4"] = None
    workbook["Schedule"]["E3"] = "D"
    workbook["Schedule"]["F5"] = None
    workbook.save(edited)
    workbook.close()
    recalculated = _convert_with_calc(soffice, tmp_path, [edited])
    result = load_workbook(recalculated / edited.name, data_only=True)
    assert result["Schedule"]["D7"].value == 2
    assert 5 in [cell.value for cell in result["Schedule"][6]]
    row_review = result["Row Count Review"]
    assert [row_review[cell].value for cell in ("G3", "H3", "I3", "L3")] == [1, "N/A", "Unmet at export", "Yes"]
    column_review = result["Column Count Review"]
    assert [column_review[cell].value for cell in ("G2", "H2", "I2", "L2")] == [1, 0, "Unmet", "No"]
    assert [column_review[cell].value for cell in ("B3", "G3", "H3", "I3", "L3")] == ["Renamed", 0, 1, "Met", "Yes"]
    assert [column_review[cell].value for cell in ("G4", "H4", "I4", "L4")] == [0, "N/A", "Unavailable", "Yes"]
    result.close()


def test_count_review_recalculates_an_avoided_expression_in_calc(tmp_path, soffice):
    payload = _count_alert_spec()
    payload["preferences"][-2]["weight"] = -2
    original = tmp_path / "avoid.xlsx"
    _export_display_count_spec(payload, original)
    edited = tmp_path / "edited avoid.xlsx"
    workbook = load_workbook(original)
    # P1 works on the only day off.
    workbook["Schedule"]["E3"] = "D"
    workbook.save(edited)
    workbook.close()
    recalculated = _convert_with_calc(soffice, tmp_path, [edited])
    result = load_workbook(recalculated / edited.name, data_only=True)
    review = result["Column Count Review"]
    assert [review[cell].value for cell in ("E2", "F2", "G2", "H2", "I2", "L2")] == ["Avoid", "≥ 1", 1, 0, "Met", "No"]
    result.close()


def test_request_review_recalculates_after_roster_edits_in_calc(tmp_path, soffice):
    payload = _display_count_spec()
    payload["preferences"] += [
        {"type": "shift request", "person": "P1", "date": "02", "shiftType": "Day", "weight": 5},
        {"type": "shift request", "person": "P1", "date": "03", "shiftType": "OFF", "weight": -3},
        {"type": "shift request", "person": "P3", "date": "03", "shiftType": "N", "weight": math.inf},
    ]
    original = tmp_path / "live.xlsx"
    edited = tmp_path / "edited.xlsx"
    _export_display_count_spec(payload, original)
    workbook = load_workbook(original)
    # A restored name and edits that flip each request status.
    for cell, value in {"A3": "Renamed", "D3": "E", "E3": "D", "E5": "D+"}.items():
        workbook.active[cell] = value
    workbook.save(edited)
    workbook.close()

    recalculated = _convert_with_calc(soffice, tmp_path, [original, edited])

    def review(path):
        review_workbook = load_workbook(recalculated / path.name, data_only=True)
        try:
            return [
                (row[0], row[1], row[7], row[8])
                for row in review_workbook["Request Review"].iter_rows(min_row=2, values_only=True)
            ]
        finally:
            review_workbook.close()

    # openpyxl reads the empty text that Calc saves for the blank OFF cell as None.
    assert review(original) == [
        ("D3", "P1", "D", "Met"),
        ("E3", "P1", None, "Unmet"),
        ("E5", "P3", 'Q"*?', "Met"),
    ]
    assert review(edited) == [
        ("D3", "Renamed", "E", "Unmet"),
        ("E3", "Renamed", "D", "Met"),
        ("E5", "P3", "D+", "Unmet"),
    ]


def test_display_value_counts_recalculate_in_desktop_excel(tmp_path):
    if sys.platform != "win32" or os.environ.get("NURSE_SCHEDULING_TEST_EXCEL") != "1":
        pytest.skip("requires an opt-in Windows desktop session with Microsoft 365 Excel")

    powershell = shutil.which("powershell.exe")
    assert powershell is not None, "Windows PowerShell is required for Excel automation"
    path = tmp_path / "live.xlsx"
    _export_display_count_spec(_display_count_spec(), path)
    # Read formulas after Excel opens the original OOXML. Re-entering them via
    # Formula2 could change implicit intersection behavior and hide a regression.
    script = r"""
$ErrorActionPreference = 'Stop'
$excel = New-Object -ComObject Excel.Application
$excel.DisplayAlerts = $false
$book = $null
try {
    $book = $excel.Workbooks.Open($env:NURSE_SCHEDULING_EXCEL_WORKBOOK, 0, $true)
    $sheet = $book.Worksheets.Item(1)
    $cells = @('G3', 'C9', 'D9', 'E9', 'H3', 'H5', 'I5', 'J3', 'K3')
    $excel.CalculateFullRebuild()
    $before = @($cells | ForEach-Object { $sheet.Range($_).Value2 })
    $formulas = @($cells | ForEach-Object {
        $cell = $sheet.Range($_)
        @{ cell = $_; formula = $cell.Formula; formula2 = $cell.Formula2 }
    })
    $sheet.Range('E3').Value2 = 'D'
    $sheet.Range('C5').Value2 = 'd'
    $sheet.Range('D3').Value2 = 'unexpected'
    $sheet.Range('D5').Value2 = 1.0
    $sheet.Range('E5').Value2 = 'D+'
    $excel.CalculateFullRebuild()
    $after = @($cells | ForEach-Object { $sheet.Range($_).Value2 })
    @{ build = $excel.Build; before = $before; after = $after; formulas = $formulas } |
        ConvertTo-Json -Depth 4 -Compress
} finally {
    if ($null -ne $book) { $book.Close($false) }
    $excel.Quit()
}
"""
    command = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-EncodedCommand", command],
        env={**os.environ, "NURSE_SCHEDULING_EXCEL_WORKBOOK": str(path)},
        check=False,
        capture_output=True,
        text=True,
        timeout=90,
    )
    assert result.returncode == 0, result.stderr
    observed = json.loads(result.stdout)
    assert observed["before"] == [1, 2, 1, 0, 0, 0, 2, 2, 3], observed
    assert observed["after"] == [2, 1, 0, 1, 0, 1, 0, 0, 2], observed


def test_shift_request_markings_keep_the_roster_text_that_counts_match(tmp_path):
    payload = _display_count_spec()
    payload["preferences"].append({"type": "shift request", "person": ["P1"], "date": ["01"], "shiftType": ["D"]})
    payload["export"]["formatting"] = [
        {
            "type": "cell",
            "people": ["ALL"],
            "dates": ["ALL"],
            "shiftTypes": ["D"],
            "bold": True,
            "when": [{"type": "shiftRequest"}],
        }
    ]
    path = tmp_path / "live.xlsx"
    result = _export_display_count_spec(payload, path)
    cached = load_workbook(path, data_only=True)
    assert cached.active["C3"].value == "D"
    assert cached.active["C3"].font.b
    assert cached.active["G3"].value == 1
    cached.close()
    assert 'EXACT(C3:C3,"D")' in result.cell_export_info["display_count_formulas"][(3, 7)].text


def test_default_count_accepts_a_display_label_longer_than_one_excel_text_constant(tmp_path):
    payload = _display_count_spec()
    label = "D" * 260
    payload["export"]["shiftDisplay"][0]["displayValue"] = label
    payload["export"]["columns"][4:] = [{"type": "default counts"}]
    result = _export_display_count_spec(payload, tmp_path / "long-label.xlsx")
    formula = next(
        formula.text
        for formula in result.cell_export_info["display_count_formulas"].values()
        if not isinstance(formula, str)
    )
    assert '"&"' in formula


def test_display_count_formula_length_limit_reports_an_input_error(tmp_path):
    from nurse_scheduling.errors import InputValidationError

    payload = _display_count_spec()
    payload["export"]["columns"][4]["countDisplayValues"] = [
        "D",
        *(f"{index:03d}" + "x" * 248 for index in range(40)),
    ]
    with pytest.raises(InputValidationError, match="Excel formula length limit"):
        _export_display_count_spec(payload, tmp_path / "large-count.xlsx")


@pytest.mark.parametrize(
    ("selection", "message"),
    [
        ({}, "Field required"),
        ({"countShiftTypes": ["D"], "countDisplayValues": ["D"]}, "Extra inputs are not permitted"),
        ({"countDisplayValues": []}, "at least 1 item"),
        ({"countDisplayValues": ["  "]}, "single-line"),
        ({"countDisplayValues": ["D"], "countDisplayValueCoefficients": [["N", 2]]}, "distinct selected"),
        ({"countDisplayValues": ["D" * 32768]}, "32767 characters"),
        ({"countDisplayValues": ["D"], "countShiftTypeCoefficients": [["D", 2]]}, "Extra inputs are not permitted"),
    ],
)
def test_export_count_target_validation(selection, message):
    from nurse_scheduling.models import ExportExtraColumn

    with pytest.raises(ValueError, match=message):
        ExportExtraColumn.model_validate({"type": "count", "header": "Day shifts", "countDates": ["ALL"], **selection})


def test_shift_display_keeps_original_assignments_and_plain_output(tmp_path, monkeypatch):
    from nurse_scheduling.ai.attachment_tools.inspect_optimizer_result import _read_assignments

    build_version = "v0.2.0-1458-ga75dc143"
    monkeypatch.setattr(exporter, "get_app_version", lambda: build_version)
    dates = [f"2025-01-0{day}" for day in range(1, 5)]
    content = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-04}
people:
  items: [{id: "001", history: ["D+"]}]
shiftTypes:
  items: [{id: "D+"}, {id: "01"}, {id: '["D+"]'}]
  groups: [{id: Day, members: ["D+", "01"]}]
preferences: [{type: at most one shift per day}]
export:
  shiftDisplay:
    - {description: Day shifts, shiftTypes: [Day], displayValue: D}
    - {shiftTypes: ["D+"], displayValue: "=D"}
    - {shiftTypes: [OFF], displayValue: O}
  extraColumns:
    - {type: count, header: "Raw D+", countDisplayValues: ["=D"], countDates: [ALL]}
"""
    selected = {0: 0, 1: 1, 3: 2}
    solution = {(day, shift, 0): int(selected.get(day) == shift) for day in range(4) for shift in range(3)}
    plain = schedule(content, forced_solution=solution)
    pretty = schedule(content, forced_solution=solution, prettify=True)
    assert pretty.solution == plain.solution == solution
    assert pretty.score == plain.score
    assert list(plain.dataframe.iloc[2]) == ["001", "D+", "01", "", '["D+"]']
    assert "original_assignments" not in plain.cell_export_info

    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    path = tmp_path / "schedule.xlsx"
    path.write_bytes(output.getvalue())
    with path.open("rb") as stream:
        workbook = load_workbook(stream)
        assert workbook.sheetnames == ["Schedule", "Original Assignments", "Version"]
        assert [cell.value for cell in workbook.active[3]][:-1] == ["001", "=D", "=D", "D", "O", '["D+"]', None]
        assert 'EXACT(C3:F3,"=D")' in workbook.active["H3"].value.text
        assert workbook.active["C3"].data_type == "s"
        snapshot = workbook["Original Assignments"]
        version = workbook["Version"]
        assert list(version.values) == [(build_version,)]
        assert snapshot["A1"].value == "Person ID"
        assert [cell.value for cell in snapshot[1][1:5]] == [1, 2, 3, 4]
        assert snapshot.row_dimensions[6].hidden is True
        assert [cell.value for cell in snapshot[6][:5]] == ["Full dates", *dates]
        assert [cell.value for cell in snapshot[2]][:5] == ["001", "D+", "01", "OFF", json.dumps(['["D+"]'])]
        assert all(cell.data_type == "s" for cell in snapshot[2][:5])
        assert snapshot.freeze_panes == "B2"
        assert snapshot.column_dimensions["A"].width == 11
        assert {snapshot.column_dimensions[col].width for col in "BCDE"} == {len(snapshot["E2"].value) + 2}
        assert snapshot.auto_filter.ref == "A1:E2"
        date_filters = snapshot.auto_filter.filterColumn
        assert [column.colId for column in date_filters] == [1, 2, 3, 4]
        assert all(column.hiddenButton and not column.showButton for column in date_filters)
        assert all(cell.alignment.horizontal == "center" for cell in snapshot[1][1:5])
        assert (snapshot["A4"].value, snapshot["B4"].value) == ("Score", pretty.score)
        assert (snapshot["A5"].value, snapshot["B5"].value) == ("Status", pretty.solver_status)
        workbook.close()

    assignments, score, status = _read_assignments(
        path, {"people": ["001"], "dates": dates, "shift_types": ["D+", "01", '["D+"]']}
    )
    assert assignments["001"] == dict(zip(dates, ["D+", "01", "OFF", '["D+"]'], strict=True))
    assert (score, status) == (pretty.score, pretty.solver_status)


@pytest.mark.parametrize(
    ("dates", "displayed_dates"),
    [
        ([date(2025, 1, 30), date(2025, 1, 31)], [30, 31]),
        ([date(2025, 1, 31), date(2025, 2, 1)], ["1/31", "2/1"]),
        ([date(2025, 12, 31), date(2026, 1, 1)], ["2025/12/31", "2026/1/1"]),
    ],
)
def test_original_assignment_grid_preserves_multiple_shifts_in_one_cell(dates, displayed_dates):
    shift_ids = ["D, E", "N"]
    dataframe = pd.DataFrame([["", "01"], ["", ""], ["P1", "D, E, N"]])
    score = 44_773_248_376_799
    info = {"original_assignments": (["P1"], dates, [[shift_ids, ["OFF"]]], score, "OPTIMAL")}
    output = BytesIO()
    exporter.export_to_excel(dataframe, output, info)
    workbook = load_workbook(output)
    try:
        snapshot = workbook["Original Assignments"]
        assert json.loads(snapshot["B2"].value) == shift_ids
        assert snapshot.column_dimensions["B"].width == len(snapshot["B2"].value) + 2
        assert [cell.value for cell in snapshot[1][1:3]] == displayed_dates
        assert snapshot.column_dimensions["B"].width == snapshot.column_dimensions["C"].width
        assert snapshot["B4"].value == score
        assert "B4:C4" in snapshot.merged_cells
    finally:
        workbook.close()


@pytest.mark.parametrize(
    ("rule", "message"),
    [
        ({"shiftTypes": ["Unknown"], "displayValue": "D"}, "Unknown shift type ID"),
        ({"shiftTypes": [], "displayValue": "D"}, "at least 1 item"),
        ({"shiftTypes": ["D"], "displayValue": "   "}, "leave it empty for a blank cell"),
        ({"shiftTypes": ["D"], "displayValue": "D\nE"}, "single-line"),
    ],
)
def test_shift_display_rejects_invalid_rules(rule, message):
    from nurse_scheduling.loader import load_schedule_spec

    content = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"shiftDisplay": [rule]}}).encode()
    with pytest.raises(ValueError, match=message):
        load_schedule_spec(content)


OFF_DISPLAY_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: P1}]
shiftTypes:
  items: [{id: D}]
preferences: [{type: at most one shift per day}]
"""


@pytest.mark.parametrize(
    ("export", "pretty_cells"),
    [
        # Without listed rules, the default OFF rule shows a blank cell.
        ({}, ["D", None]),
        # Listed rules replace the default, so an unmapped day off shows its ID.
        ({"export": {"shiftDisplay": []}}, ["D", "OFF"]),
        (
            {"export": {"shiftDisplay": [{"type": "defaults"}, {"shiftTypes": ["D"], "displayValue": "Day"}]}},
            ["Day", None],
        ),
        (
            {"export": {"shiftDisplay": [{"type": "defaults"}, {"shiftTypes": ["OFF"], "displayValue": "O"}]}},
            ["D", "O"],
        ),
        # An empty display value shows a blank cell for any shift type.
        ({"export": {"shiftDisplay": [{"shiftTypes": ["D"], "displayValue": ""}]}}, [None, "OFF"]),
    ],
)
def test_default_shift_display_shows_days_off_as_blank_cells(export, pretty_cells):
    content = OFF_DISPLAY_SPEC.encode() + yaml.safe_dump(export).encode() if export else OFF_DISPLAY_SPEC.encode()
    solution = {(0, 0, 0): 1, (1, 0, 0): 0}
    plain = schedule(content, forced_solution=solution)
    pretty = schedule(content, forced_solution=solution, prettify=True)
    # Plain output ignores custom rules and keeps the default blank days off.
    assert list(plain.dataframe.iloc[2]) == ["P1", "D", ""]
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    workbook = load_workbook(output)
    assert [cell.value for cell in workbook.active[3][1:3]] == pretty_cells
    # Every prettified workbook keeps the exact shift IDs, whatever the display rules show.
    assert [cell.value for cell in workbook["Original Assignments"][2][:3]] == ["P1", "D", "OFF"]


LEADING_COLUMNS_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: P1, history: [D]}, {id: P2}, {id: P3}]
  groups: [{id: Senior, members: [P1, P2]}]
shiftTypes:
  items: [{id: D}]
preferences: [{type: at most one shift per day}]
export:
  columns:
    - {type: person id, header: Name, description: Staff ID}
    - type: people display
      description: Role of each person
      header: Role
      peopleDisplay:
        - {people: [ALL], displayValue: Staff, description: Fallback}
        - {people: [Senior], displayValue: Senior}
        - {people: [P2], displayValue: Lead}
    - {type: freeze}
%s
    - {type: dates}
  extraRows: []
  formatting:
    - {type: history, people: [P1], backgroundColor: "#ffff00"}
    - {type: date header, dates: ["2025-01-02"], fontColor: "#ff0000"}
"""


def _export_leading_columns(tmp_path, history_entry):
    from nurse_scheduling.ai.attachment_tools.inspect_optimizer_result import _read_assignments

    content = (LEADING_COLUMNS_SPEC % history_entry).encode()
    solution = {(day, 0, person): int(day == person % 2) for day in range(2) for person in range(3)}
    plain = schedule(content, forced_solution=solution)
    pretty = schedule(content, forced_solution=solution, prettify=True)
    assert list(plain.dataframe.iloc[2]) == ["P1", "D", ""]
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    path = tmp_path / "schedule.xlsx"
    path.write_bytes(output.getvalue())
    dates = ["2025-01-01", "2025-01-02"]
    assignments, score, _status = _read_assignments(
        path, {"people": ["P1", "P2", "P3"], "dates": dates, "shift_types": ["D"]}
    )
    assert assignments == {
        "P1": dict(zip(dates, ["D", "OFF"], strict=True)),
        "P2": dict(zip(dates, ["OFF", "D"], strict=True)),
        "P3": dict(zip(dates, ["D", "OFF"], strict=True)),
    }
    assert score == pretty.score
    return load_workbook(path)


def test_leading_columns_show_people_display_values_and_listed_history(tmp_path):
    workbook = _export_leading_columns(tmp_path, "    - {type: history, header: Past}")
    sheet = workbook.active
    assert [cell.value for cell in sheet[1][:5]] == ["Name", "Role", "Past", 1, 2]
    assert [[cell.value for cell in row[:5]] for row in sheet.iter_rows(min_row=3, max_row=5)] == [
        ["P1", "Senior", "D", "D", None],
        ["P2", "Lead", None, None, "D"],
        ["P3", "Staff", None, "D", None],
    ]
    # The later P2 rule overrides the Senior group rule, which overrides ALL.
    assert sheet.freeze_panes == "C3"
    assert sheet.print_area == "'Schedule'!$A$1:$E$7"
    assert sheet["C3"].fill.start_color.rgb == "FFFFFF00"
    assert sheet["E1"].font.color.rgb == "FFFF0000"
    assert sheet["E2"].font.color.rgb == "FFFF0000"
    assert (sheet["A6"].value, sheet["D6"].value) == ("Score", 0)
    assert sheet.column_dimensions["B"].width == len("Senior") + 2
    assert all(sheet.cell(3, col).border.right.style for col in (1, 2, 3))
    workbook.close()


def test_leading_columns_without_history_entry_omit_history(tmp_path):
    workbook = _export_leading_columns(tmp_path, "")
    sheet = workbook.active
    assert [cell.value for cell in sheet[1][:4]] == ["Name", "Role", 1, 2]
    assert sheet.freeze_panes == "C3"
    assert sheet["C3"].fill.fill_type is None
    workbook.close()


MOVED_PERSON_ID_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-01}
people:
  items: [{id: P1, history: [D]}, {id: P2}]
shiftTypes:
  items: [{id: D}]
preferences: [{type: at most one shift per day}]
export:
  columns:
    - type: people display
      header: Role
      peopleDisplay: [{people: [ALL], displayValue: Staff}]
    - {type: person id, header: Name}
    - {type: freeze}
    - {type: history, header: Past}
    - {type: person id, header: Again}
    - {type: history}
    - {type: dates}
    - {type: empty}
    - {type: default counts}
  formatting:
    - {type: people header, people: [P2], backgroundColor: "#ffff00"}
    - {type: history header, backgroundColor: "#00ff00"}
    - {type: history, people: [P1], backgroundColor: "#0000ff"}
"""


@pytest.mark.parametrize(("app_version", "id_widths"), [(None, (7, 7)), ("v0.2.0", (10, 10))])
def test_leading_columns_repeat_and_move_person_id_and_history_columns(app_version, id_widths):
    content = MOVED_PERSON_ID_SPEC + (f"appVersion: {app_version}\n" if app_version else "")
    pretty = schedule(content.encode(), forced_solution={(0, 0, 0): 1, (0, 0, 1): 0}, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    sheet = load_workbook(output).active
    assert [cell.value for cell in sheet[1][:6]] == ["Role", "Name", "Past", "Again", "History", 1]
    assert [cell.value for cell in sheet[3][:6]] == ["Staff", "P1", "D", "P1", "D", "D"]
    assert sheet.freeze_panes == "C3"

    # Styles for person IDs and history apply to every column of that type.
    def filled_columns(row, rgb):
        return [col for col in range(1, 6) if sheet.cell(row, col).fill.start_color.rgb == rgb]

    assert filled_columns(4, "FFFFFF00") == [2, 4]
    assert filled_columns(1, "FF00FF00") == [3, 5]
    assert filled_columns(2, "FF00FF00") == [3, 5]
    assert filled_columns(3, "FF0000FF") == [3, 5]
    assert (sheet.column_dimensions["B"].width, sheet.column_dimensions["D"].width) == id_widths


@pytest.mark.parametrize(
    ("columns", "freeze_panes"),
    [
        # Without a freeze entry, only the header rows stay visible.
        ([{"type": "person id"}, {"type": "history"}], "A3"),
        ([{"type": "freeze"}, {"type": "person id"}], "A3"),
        # The omitted History column does not count toward the frozen columns.
        ([{"type": "person id"}, {"type": "history"}, {"type": "freeze"}], "B3"),
        ([{"type": "defaults"}], "B3"),
        ([{"type": "freeze"}, {"type": "defaults"}], "A3"),
        ([{"type": "history"}, {"type": "freeze"}], "A3"),
    ],
)
def test_leading_columns_freeze_the_columns_before_the_freeze_entry(columns, freeze_panes):
    content = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"columns": _with_dates(columns)}}).encode()
    pretty = schedule(content, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    assert load_workbook(output).active.freeze_panes == freeze_panes


def test_ordered_columns_count_the_same_contiguous_dates_on_either_side():
    spec = b"""
apiVersion: alpha
people:
  items: [{id: P1}]
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift request, person: P1, date: '01', shiftType: D}
export:
  columns:
    - {type: count, header: Before, countDisplayValues: [D], countDates: [ALL]}
    - {type: freeze}
    - {type: dates}
    - {type: empty}
    - {type: count, header: After, countDisplayValues: [D], countDates: [ALL]}
    - {type: person id, header: Person}
  extraRows: []
"""
    pretty = schedule(spec, forced_solution={(0, 0, 0): 1, (1, 0, 0): 0}, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    workbook = load_workbook(output)
    roster = workbook.active
    assert [cell.value for cell in roster[1]] == [None, 1, 2, None, None, "Person"]
    assert [cell.value for cell in roster[2]] == ["Before", "Wed", "Thu", None, "After", None]
    assert roster["A3"].value.text == roster["E3"].value.text
    assert "B3:C3" in roster["A3"].value.text
    assert roster.freeze_panes == "B3"
    assert roster.print_area.endswith("$F$5")
    assert workbook["Request Review"]["A2"].hyperlink.target == "#'Schedule'!B3"
    assert "F3" in workbook["Request Review"]["B2"].value
    cached = load_workbook(output, data_only=True).active
    assert (cached["A3"].value, cached["E3"].value, cached["F3"].value) == (1, 1, "P1")


def test_weekday_labels_change_only_the_weekday_row_in_prettified_xlsx():
    spec = b"""
apiVersion: alpha
people:
  items: [{id: P1}]
dates:
  range: {startDate: 2026-01-05, endDate: 2026-01-11}
shiftTypes:
  items: [{id: D}]
preferences: [{type: at most one shift per day}]
"""
    forced_solution = {(day, 0, 0): 1 for day in range(7)}

    def export_rows(weekday_labels, *, prettify):
        columns = [{"type": "person id"}, {"type": "dates", **weekday_labels}]
        content = spec + yaml.safe_dump({"export": {"columns": columns}}).encode()
        result = schedule(content, forced_solution=forced_solution, prettify=prettify)
        output = BytesIO()
        exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
        return list(load_workbook(output, data_only=True).active.values)

    traditional_chinese = {"weekdayLabels": "zh-TW"}
    english = export_rows({}, prettify=True)
    chinese = export_rows(traditional_chinese, prettify=True)
    assert english[1][1:8] == ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
    assert chinese[1][1:8] == ("一", "二", "三", "四", "五", "六", "日")
    assert chinese[:1] + chinese[2:] == english[:1] + english[2:]
    assert export_rows(traditional_chinese, prettify=False) == export_rows({}, prettify=False)


@pytest.mark.parametrize(
    ("display_format", "history_headers", "long_history", "short_history"),
    [
        # History shows display values, so D shows as Day.
        ("comma-separated", [None], ["Day,Day,N,Day"], ["2D,2D"]),
        ("compact", [None], ["2Day1N1Day"], ["22D"]),
        ("per-day", ["H-4", "H-3", "H-2", "H-1"], ["Day", "Day", "N", "Day"], [None, None, "2D", "2D"]),
        (None, ["H-4", "H-3", "H-2", "H-1"], ["Day", "Day", "N", "Day"], [None, None, "2D", "2D"]),
    ],
)
def test_history_formats_preserve_dates_and_styles(display_format, history_headers, long_history, short_history):
    spec = b"""
apiVersion: alpha
people:
  items: [{id: P1, history: [D, D, N, D]}, {id: P2, history: [2D, 2D]}, {id: P3}]
dates:
  range: {startDate: 2026-01-01, endDate: 2026-01-02}
shiftTypes:
  items: [{id: D}, {id: N}, {id: 2D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift request, person: P2, date: '01', shiftType: D}
"""
    history = {"type": "history", "header": "Previous"}
    if display_format is not None:
        history["displayFormat"] = display_format
    columns = [
        history,
        {"type": "person id"},
        {"type": "freeze"},
        {"type": "dates"},
        {"type": "empty"},
        {"type": "count", "header": "Days", "countDisplayValues": ["Day"], "countDates": ["ALL"]},
    ]
    export = {"columns": columns, "shiftDisplay": [{"shiftTypes": ["D"], "displayValue": "Day"}], "extraRows": []}
    assignments = {(d, s, p): int(s == 0) for d in range(2) for s in range(3) for p in range(3)}
    result = schedule(spec + yaml.safe_dump({"export": export}).encode(), forced_solution=assignments, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    roster = workbook.active
    width = len(history_headers)
    assert roster[1][0].value == "Previous"
    assert [cell.value for cell in roster[2][:width]] == history_headers
    assert [cell.value for cell in roster[3][:width]] == long_history
    assert [cell.value for cell in roster[4][:width]] == short_history
    assert [cell.value for cell in roster[5][:width]] == [None] * width
    assert [cell.value for cell in roster[3][width : width + 3]] == ["P1", "Day", "Day"]
    assert all(
        roster.cell(row, col).fill.start_color.rgb == "FFFEFCE8" for row in range(1, 6) for col in range(1, width + 1)
    )
    first_date, last_date = get_column_letter(width + 2), get_column_letter(width + 3)
    assert roster.freeze_panes == f"{first_date}3"
    assert f"{first_date}3:{last_date}3" in roster.cell(3, width + 5).value.text
    assert load_workbook(output, data_only=True).active.cell(3, width + 5).value == 2
    assert workbook["Request Review"]["A2"].hyperlink.target == f"#'Schedule'!{first_date}4"


@pytest.mark.parametrize(
    ("off_rules", "compact", "per_day"),
    [
        # A blank day off shows OFF, because a blank History cell can also mean no history.
        ([], "2OFF1 1D", ["OFF", "OFF", None, "D"]),
        ([{"shiftTypes": ["OFF"], "displayValue": "O"}], "2O1 1D", ["O", "O", None, "D"]),
    ],
)
def test_history_shows_display_values_and_spells_out_blank_days_off(off_rules, compact, per_day):
    spec = b"""
apiVersion: alpha
dates:
  range: {startDate: 2026-01-01, endDate: 2026-01-01}
people:
  items: [{id: P1, history: ["OFF", "OFF", X, D]}]
shiftTypes:
  items: [{id: D}, {id: X}]
preferences: [{type: at most one shift per day}]
"""
    columns = [
        {"type": "person id"},
        {"type": "history", "displayFormat": "compact"},
        {"type": "history", "header": "Days"},
        {"type": "dates"},
    ]
    shift_display = [{"type": "defaults"}, {"shiftTypes": ["X"], "displayValue": ""}, *off_rules]
    export = {"shiftDisplay": shift_display, "columns": columns}
    pretty = schedule(spec + yaml.safe_dump({"export": export}).encode(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    # A blank working shift still shows as a space, so its count has a visible target.
    assert [cell.value for cell in load_workbook(output).active[3][:6]] == ["P1", compact, *per_day]


WARD_TEMPLATE_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-03, endDate: 2025-01-05}
  groups: [{id: FREEDAY, members: ["2025-01-04", "2025-01-05"]}, {id: WORKDAY, members: ["2025-01-03"]}]
people:
  items: [{id: P1, history: [D+, "OFF", "OFF"]}, {id: P2}, {id: P3}]
  groups:
    - {id: Senior Nurses, members: [P1]}
    - {id: Students, members: [P3]}
    - {id: Day People, members: [P1, P3]}
    - {id: Night People, members: [P2]}
shiftTypes:
  items: [{id: D}, {id: D+}, {id: N}, {id: A}]
  groups: [{id: Day, members: [D, D+]}, {id: Night, members: [N]}]
preferences: [{type: at most one shift per day}]
export: {template: nurse-ward-compact}
"""


def test_nurse_ward_template_reads_ward_groups_and_keeps_plain_output():
    # Shift indices are D, D+, N, A. P1 works D+, is off, then works A. P2 works N twice. P3 works D once.
    selected = {(0, 0): 1, (2, 0): 3, (0, 1): 2, (1, 1): 2, (0, 2): 0}
    solution = {
        (day, shift, person): int(selected.get((day, person)) == shift)
        for day in range(3)
        for shift in range(4)
        for person in range(3)
    }
    plain = schedule(WARD_TEMPLATE_SPEC.encode(), forced_solution=solution)
    assert list(plain.dataframe.iloc[2]) == ["P1", "D+", "", "A"]
    pretty = schedule(WARD_TEMPLATE_SPEC.encode(), forced_solution=solution, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    sheet = load_workbook(output).active

    assert [cell.value for cell in sheet[1][1:4]] == ["Role", "Shift", "History"]
    # The Day group shows D, days off show O, and History is compact.
    assert [[cell.value for cell in row[:7]] for row in sheet.iter_rows(min_row=3, max_row=5)] == [
        ["P1", "Senior", "D", "1D2O", "D", "O", "A"],
        ["P2", "Nurse", "N", None, "N", "N", "O"],
        ["P3", "Student", "D", None, "D", "O", "O"],
    ]
    assert sheet.freeze_panes == "B3"
    fills = sorted((rule.formula[0], rule.dxf.fill.fgColor.rgb) for rule in _conditional_rules_with_fill(sheet))
    assert fills == [
        ('EXACT(E3,"A")', "FFE0E7FF"),
        ('EXACT(E3,"D")', "FFFEF9C3"),
        ('EXACT(E3,"N")', "FFFFEDD5"),
        ('EXACT(E3,"O")', "FFFAFAFA"),
    ]
    # Shift fills cover the roster, so FREEDAY fills only the date headers.
    assert [sheet.cell(row, 6).fill.fill_type for row in (1, 2, 3)] == ["solid", "solid", None]
    assert sheet.cell(1, 5).fill.fill_type is None


def _conditional_rules_with_fill(sheet):
    return [rule for formatting in sheet.conditional_formatting for rule in formatting.rules if rule.dxf.fill]


def test_workbook_without_leading_columns_keeps_footer_and_request_review():
    content = _single_day_spec("P1", "['01']") + b"export: {columns: [{type: dates}], extraRows: []}\n"
    pretty = schedule(content, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    workbook = load_workbook(output)
    roster = workbook.active
    assert roster["A1"].value == 1
    assert roster["A4"].value == "Score"
    assert isinstance(roster["B4"].value, (int, float))
    assert roster["A5"].value == "Status"
    assert roster["B5"].value == "OPTIMAL"
    assert roster.print_area.endswith("$B$5")
    assert workbook["Original Assignments"]["A2"].value == "P1"
    review = workbook["Request Review"]
    assert review["A2"].hyperlink.target == "#'Schedule'!A3"
    assert review["B2"].value == "P1"
    assert review["B2"].data_type == "s"
    assert load_workbook(output, data_only=True)["Request Review"]["B2"].value == "P1"


@pytest.mark.parametrize(
    ("columns", "message"),
    [
        ([{"type": "defaults"}, {"type": "defaults"}], "exactly one Dates block"),
        ([{"type": "person id"}, {"type": "freeze"}, {"type": "freeze"}], "only one 'freeze' entry"),
        (
            [
                {"type": "person id"},
                {
                    "type": "people display",
                    "header": "R",
                    "peopleDisplay": [{"people": ["Unknown"], "displayValue": "X"}],
                },
            ],
            "Invalid person identifier 'Unknown'",
        ),
        (
            [
                {"type": "person id"},
                {"type": "people display", "header": "R", "peopleDisplay": [{"people": ["P1"], "displayValue": " "}]},
            ],
            "nonblank",
        ),
        (
            [
                {"type": "person id"},
                {"type": "people display", "header": "R", "peopleDisplay": [{"people": [], "displayValue": "X"}]},
            ],
            "at least 1 item",
        ),
    ],
)
def test_leading_columns_reject_invalid_layouts(columns, message):
    from nurse_scheduling.loader import load_schedule_spec

    content = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"columns": _with_dates(columns)}}).encode()
    with pytest.raises(ValueError, match=message):
        load_schedule_spec(content)


DISPLAY_VALUE_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-03, endDate: 2025-01-04}
  groups: [{id: FREEDAY, members: ["2025-01-03"]}]
people:
  items: [{id: P1}, {id: P2}, {id: P3}]
shiftTypes:
  items: [{id: D}, {id: N}]
preferences: [{type: at most one shift per day}]
export:
  shiftDisplay:
    - {shiftTypes: [OFF], displayValue: '"q"'}
  formatting:
    - {type: defaults}
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [D], backgroundColor: "#fef9c3"}
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [N, '"q"'], backgroundColor: "#1f3864"}
    - {type: row, people: [P2], backgroundColor: "#eeeeee"}
    - {type: cell, people: [P3], dates: [ALL], displayValues: [D], fontColor: "#ff0000"}
"""


def _conditional_rules(sheet):
    rules = []
    for formatting in sheet.conditional_formatting:
        for rule in formatting.rules:
            fill = rule.dxf.fill.fgColor.rgb if rule.dxf.fill else None
            font = rule.dxf.font.color.rgb if rule.dxf.font else None
            rules.append((rule.priority, str(formatting.sqref), rule.formula[0], fill, font))
    return sorted(rules)


def test_display_value_colors_follow_edits_and_keep_later_rules(tmp_path):
    # P1 works D then N, P2 works N then is off, and P3 is off then works D.
    selected = {(0, 0): 0, (1, 0): 1, (0, 1): 1, (1, 2): 0}
    solution = {
        (day, shift, person): int(selected.get((day, person)) == shift)
        for day in range(2)
        for shift in range(2)
        for person in range(3)
    }
    content = DISPLAY_VALUE_SPEC.encode()
    plain = schedule(content, forced_solution=solution)
    assert "conditional_styles" not in plain.cell_export_info
    pretty = schedule(content, forced_solution=solution, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.active

    assert [[cell.value for cell in row[:3]] for row in sheet.iter_rows(min_row=3, max_row=5)] == [
        ["P1", "D", "N"],
        ["P2", "N", '"q"'],
        ["P3", '"q"', "D"],
    ]
    # P2's later fixed row fill takes priority over both conditional fills.
    assert _conditional_rules(sheet) == [
        (1, "B5:C5", 'EXACT(B5,"D")', None, "FFFF0000"),
        (2, "B3:C3", 'OR(EXACT(B3,"N"),EXACT(B3,"""q"""))', "FF1F3864", None),
        (3, "B5:C5", 'OR(EXACT(B5,"N"),EXACT(B5,"""q"""))', "FF1F3864", None),
        (4, "B3:C3", 'EXACT(B3,"D")', "FFFEF9C3", None),
        (5, "B5:C5", 'EXACT(B5,"D")', "FFFEF9C3", None),
    ]
    assert sheet["B4"].fill.start_color.rgb == "FFEEEEEE"
    assert sheet["B1"].fill.start_color.rgb == "FFDCFCE7"
    assert sheet["B2"].fill.start_color.rgb == "FFDCFCE7"
    # FREEDAY and weekend fills cover the roster cells too.
    assert sheet["B3"].fill.start_color.rgb == "FFDCFCE7"
    assert sheet["C3"].fill.start_color.rgb == "FFDBEAFE"
    assert sheet["C1"].fill.start_color.rgb == "FFDBEAFE"
    workbook.close()


@pytest.mark.parametrize("last_font_rule", [None, "conditional", "fixed"], ids=["none", "conditional", "fixed"])
def test_conditional_fill_and_font_have_independent_priority(last_font_rule):
    cell = {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "displayValues": ["D"]}
    formatting = [
        {**cell, "fontColor": "#c00000"},
        {**cell, "backgroundColor": "#1f3864"},
    ]
    if last_font_rule == "conditional":
        formatting.append({**cell, "fontColor": "#ffffff"})
    elif last_font_rule == "fixed":
        formatting.append({"type": "column", "dates": ["ALL"], "fontColor": "#ffffff"})

    content = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"formatting": formatting}}).encode()
    result = schedule(content, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.active
    expected_font = {None: "FFC00000", "conditional": "FFFFFFFF", "fixed": None}
    assert _conditional_rules(sheet) == [(1, "B3", 'EXACT(B3,"D")', "FF1F3864", expected_font[last_font_rule])]
    if last_font_rule == "fixed":
        assert sheet["B3"].font.color.rgb == "FFFFFFFF"
    workbook.close()


NO_FILL_SPEC = """
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: P1}]
shiftTypes:
  items: [{id: D}]
preferences: [{type: at most one shift per day}]
export:
  formatting:
    - {type: column, dates: [ALL], backgroundColor: "#000000", fontColor: "#dc2626"}
    - {type: column, dates: ["02"], backgroundColor: none}
"""


@pytest.mark.parametrize(
    ("template", "layout", "footer"),
    [
        ("standard", {}, ("Score", "Status", "D Count")),
        (
            "standard",
            {"rows": [{"type": "defaults"}, {"type": "optimization results"}]},
            ("D Count", "Score", "Status"),
        ),
        # The compact template leaves the score and status in Original Assignments.
        ("nurse-ward-compact", {}, ("D Count",)),
        ("nurse-ward-compact", {"rows": [{"type": "defaults"}]}, ("D Count",)),
        ("nurse-ward-compact", {"extraRows": [{"type": "defaults"}]}, ("D Count",)),
        (
            "nurse-ward-compact",
            {
                "rows": [
                    {"type": "header"},
                    {"type": "people"},
                    {"type": "optimization results"},
                    {"type": "default counts"},
                ]
            },
            ("Score", "Status", "D Count"),
        ),
    ],
    ids=[
        "standard",
        "standard-explicit-results",
        "compact",
        "compact-defaults",
        "compact-legacy-defaults",
        "compact-explicit-order",
    ],
)
def test_xlsx_template_orders_counts_and_optimization_results(template, layout, footer):
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"template": template, **layout}}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output, data_only=True)
    sheet = workbook.active
    rows = {cell.value: cell.row for cell in sheet["A"] if cell.value in ("Score", "Status", "D Count")}
    assert tuple(rows) == footer
    assert sheet.cell(rows["D Count"], 2).value == 0
    if "Score" in rows:
        assert sheet.cell(rows["Score"], 2).value == result.score
        assert sheet.cell(rows["Status"], 2).value == result.solver_status


@pytest.mark.parametrize("person_id_column", [True, False])
def test_ordered_rows_keep_live_counts_and_request_links(person_id_column):
    payload = _display_count_spec()
    config = payload["export"]
    config.pop("extraRows")
    config["columns"][:2] = [
        {"type": "person id"} if person_id_column else {"type": "people display", "header": "Team", "peopleDisplay": []}
    ]
    count = {"type": "count", "header": "Days", "countDisplayValues": ["D"], "countPeople": ["ALL"]}
    config["rows"] = [
        count,
        {"type": "empty"},
        {"type": "header"},
        {"type": "freeze"},
        {"type": "people"},
        {"type": "empty"},
        {"type": "legends"},
        {"type": "empty"},
        {"type": "default counts"},
        {"type": "empty"},
        {"type": "optimization results"},
    ]
    payload["preferences"].append(
        {"type": "shift request", "person": "P1", "date": "02", "shiftType": "N", "weight": 5}
    )
    solution = {(d, shift, p): int(shift == 0) for d in range(3) for shift in range(4) for p in range(3)}
    result = schedule(yaml.safe_dump(payload).encode(), forced_solution=solution, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.active
    assert sheet["A1"].value == "Days"
    assert sheet["B1"].value.text == '=SUMPRODUCT(--ISTEXT(B5:B7),--IFERROR(EXACT(B5:B7,"D"),FALSE))'
    assert sheet["B3"].value == 1
    assert sheet["B4"].value == "Wed"
    assert sheet["C5"].value == "D"
    assert sheet.freeze_panes in {"A5", "B5"}
    assert sheet.print_title_rows == "$3:$4"
    assert sheet["A9"].value == "Unmet personal request"
    assert sheet["A9"].alignment.horizontal == "left"
    assert not sheet["A9"].alignment.shrink_to_fit
    assert sheet.column_dimensions["A"].width == 12
    assert {sheet.column_dimensions[col].width for col in "BCD"} == {4.5}
    labels = [cell.value for cell in sheet["A"]]
    assert labels.index("Unmet personal request") < labels.index("D Count") < labels.index("Score")
    assert labels[-2:] == ["Score", "Status"]
    review = workbook["Request Review"]
    assert review["A2"].hyperlink.target == "#'Schedule'!C5"
    assert review["B2"].value == ("='Schedule'!A5&\"\"" if person_id_column else "P1")
    assert review["H2"].value == "='Schedule'!C5&" + '""'
    assert _shown_conditional_style(sheet, sheet["C5"])[-1] == ("thick", "FF2563EB")
    cached = load_workbook(output, data_only=True)
    assert cached.active["B1"].value == 3
    assert cached["Request Review"]["B2"].value == "P1"
    assert cached["Request Review"]["I2"].value == "Unmet"


def test_rows_keep_the_label_when_dates_start_in_column_a():
    payload = _display_count_spec()
    config = payload["export"]
    config.pop("extraRows")
    config["columns"] = [{"type": "dates"}]
    config["rows"] = [
        {"type": "count", "header": "Days", "countDisplayValues": ["D"], "countPeople": ["ALL"]},
        {"type": "header"},
        {"type": "people"},
    ]
    result = schedule(yaml.safe_dump(payload).encode(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    sheet = load_workbook(output).active
    assert sheet["A1"].data_type == "f"
    assert sheet["D1"].value == "Days"
    # Without Freeze entries, nothing is frozen.
    assert sheet.freeze_panes is None
    assert sheet.print_area.endswith("!$A$1:$D$6")


@pytest.mark.parametrize(
    ("freeze_index", "pane"),
    [(0, "B1"), (2, "B3"), (3, "B5"), (4, "B6"), (None, "B1")],
    ids=["before-count", "before-header", "after-header", "after-people", "no-freeze"],
)
def test_empty_columns_and_rows_and_freeze_have_explicit_positions(freeze_index, pane):
    count_row = {"type": "count", "header": "Staffing", "countDisplayValues": ["D"], "countPeople": ["ALL"]}
    rows = [
        count_row,
        {"type": "empty"},
        {"type": "header"},
        {"type": "people"},
        {"type": "empty"},
        {"type": "optimization results"},
    ]
    if freeze_index is not None:
        rows.insert(freeze_index, {"type": "freeze"})
    columns = [
        {"type": "empty"},
        {"type": "freeze"},
        {"type": "person id", "header": "Person"},
        {"type": "dates"},
        {"type": "empty"},
        {"type": "count", "header": "Days", "countDisplayValues": ["D"], "countDates": ["ALL"]},
    ]
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"rows": rows, "columns": columns}}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.active
    assert sheet.freeze_panes == pane
    assert sheet.print_title_rows == "$3:$4"
    assert sheet["B1"].value == "Staffing"
    assert sheet["C1"].data_type == "f"
    assert sheet["B5"].value == "P1"
    assert sheet["E5"].data_type == "f"
    assert sheet["B7"].value == "Score"
    assert all(cell.value is None for column in ("A", "D") for cell in sheet[column])
    assert all(cell.value is None for row in (2, 6) for cell in sheet[row])
    assert workbook["Request Review"]["A2"].hyperlink.target == "#'Schedule'!C5"


def test_xlsx_header_and_people_can_have_rows_between_them():
    payload = _display_count_spec()
    config = payload["export"]
    config.pop("extraRows")
    config["columns"][:2] = [{"type": "person id"}, {"type": "freeze"}]
    config["rows"] = [
        {"type": "header"},
        {"type": "freeze"},
        {"type": "count", "header": "Day staffing", "countDisplayValues": ["D"], "countPeople": ["ALL"]},
        {"type": "empty"},
        {"type": "people"},
    ]
    result = schedule(yaml.safe_dump(payload).encode(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    sheet = load_workbook(output).active
    assert sheet.freeze_panes == "B3"
    assert sheet.print_title_rows == "$1:$2"
    assert sheet.defined_names["RosterPeople"].attr_text == "'Schedule'!$A$5"
    assert sheet["A3"].value == "Day staffing"
    assert sheet["A5"].value == "P1"
    assert "B5:B7" in sheet["B3"].value.text


def test_background_none_clears_the_fill_and_keeps_the_font_color():
    pretty = schedule(NO_FILL_SPEC.encode(), forced_solution={(0, 0, 0): 1, (1, 0, 0): 1}, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    sheet = load_workbook(output).active
    assert [sheet.cell(row, 2).fill.start_color.rgb for row in (1, 2, 3)] == ["FF000000"] * 3
    assert [sheet.cell(row, 3).fill.fill_type for row in (1, 2, 3)] == [None] * 3
    assert [sheet[cell].font.color.rgb for cell in ("B3", "C3")] == ["FFDC2626"] * 2


@pytest.mark.parametrize(
    "rule",
    [
        {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "displayValues": ["D"], "backgroundColor": "none"},
        {
            "type": "cell",
            "people": ["ALL"],
            "dates": ["ALL"],
            "shiftTypes": ["ALL"],
            "backgroundColor": "none",
            "when": [{"type": "shiftRequest", "status": "unmet"}],
        },
    ],
)
def test_background_none_is_rejected_in_conditional_formats(rule):
    content = yaml.safe_load(NO_FILL_SPEC)
    content["export"]["formatting"] = [rule]
    with pytest.raises(ValueError, match="backgroundColor 'none' works only in fixed styles"):
        schedule(yaml.safe_dump(content).encode(), prettify=True)


@pytest.mark.parametrize(
    ("groups", "fills"),
    [
        # Friday 3 to Monday 6. Saturday and Sunday are shaded.
        ("[]", [None, "FFDBEAFE", "FFDBEAFE", None]),
        # FREEDAY and WORKDAY override the weekend shading, so the make-up workday on Sunday has no fill.
        (
            '[{id: FREEDAY, members: ["2025-01-04"]}, {id: WORKDAY, members: ["2025-01-05"]}]',
            [None, "FFDCFCE7", None, None],
        ),
    ],
)
def test_date_style_defaults_shade_weekends_and_let_freeday_and_workday_override(groups, fills):
    spec = f"""
apiVersion: alpha
dates:
  range: {{startDate: 2025-01-03, endDate: 2025-01-06}}
  groups: {groups}
people:
  items: [{{id: P1}}]
shiftTypes:
  items: [{{id: D}}]
preferences: [{{type: at most one shift per day}}]
"""
    pretty = schedule(spec.encode(), forced_solution={(day, 0, 0): 0 for day in range(4)}, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(pretty.dataframe, output, pretty.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.active

    # The fills cover both header rows and the roster. The border after Saturday ignores date groups.
    for row in (1, 2, 3):
        dates = sheet[row][1:5]
        assert [cell.fill.start_color.rgb if cell.fill.fill_type else None for cell in dates] == fills
        assert [
            cell.column_letter
            for cell in dates
            if (right := cell.border.right) and right.color is not None and right.color.rgb == "FF9CA3AF"
        ] == ["C"]
    workbook.close()


@pytest.mark.parametrize("prettify", [False, True])
def test_schedule_worksheet_sets_its_frozen_panes_once(prettify):
    result = schedule(_single_day_spec("P1", "['01']"), prettify=prettify)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    with ZipFile(output) as archive:
        view = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml")).find(f"{{{SHEET_MAIN}}}sheetViews")
    # SpreadsheetML allows at most four selections, one for each pane.
    assert len(view.findall(f".//{{{SHEET_MAIN}}}selection")) <= 4
    assert view.find(f".//{{{SHEET_MAIN}}}pane").get("topLeftCell") == "B3"


def test_legend_keeps_the_fill_below_a_dots_only_rule():
    fill = models.ExportCellFormattingRule(
        type="cell", people=["ALL"], dates=["ALL"], shiftTypes=["ALL"], backgroundColor="#ffff00"
    )
    dots = models.ExportCellFormattingRule(
        type="cell",
        people=["ALL"],
        dates=["ALL"],
        shiftTypes=["ALL"],
        when=[models.ExportShiftRequestCondition(type="shiftRequest", status="unmet")],
        patternColor="#ff0000",
    )
    style = exporter._combined_legend_style([fill, dots])
    assert (style["backgroundColor"], style["patternColor"]) == ("#ffff00", "#ff0000")
    style = exporter._combined_legend_style([dots, fill])
    assert (style["backgroundColor"], style["patternColor"]) == ("#ffff00", None)


def test_legend_samples_only_styled_rules_and_match_their_cell_borders():
    rules = [
        {
            "type": "cell",
            "people": ["ALL"],
            "dates": ["ALL"],
            "shiftTypes": ["ALL"],
            "when": [{"type": "shiftRequest", "status": "unmet"}],
            "alert": True,
            "description": "Watched request",
        },
        {
            "type": "cell",
            "people": ["ALL"],
            "dates": ["ALL"],
            "shiftTypes": ["ALL"],
            "when": [{"type": "shiftRequest"}],
            "bottomBorderColor": "#123456",
            "description": "Bottom marked",
        },
    ]
    layout = {"formatting": rules}
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": layout}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    sheet = load_workbook(output).active
    labels = {cell.value: cell for (cell,) in sheet.iter_rows(max_col=1) if isinstance(cell.value, str)}
    # A rule that only counts alerts adds no style, so the legend has nothing to show for it.
    assert "Watched request" not in labels
    roster = sheet.cell(labels["P1"].row, 2)
    sample = labels["Bottom marked"]
    assert (sample.border.bottom.style, sample.border.bottom.color.rgb) == (roster.border.bottom.style, "FF123456")
    assert sample.border.bottom.style != "thin"


@pytest.mark.parametrize("status", [None, "unmet"], ids=["fixed", "conditional"])
@pytest.mark.parametrize("outline_last", [False, True], ids=["side-colors-last", "outline-last"])
def test_request_outline_and_side_colors_follow_rule_order(status, outline_last):
    outline = {
        "type": "cell",
        "people": ["ALL"],
        "dates": ["ALL"],
        "shiftTypes": ["D"],
        "when": [{"type": "shiftRequest", "status": status}],
        "borderColor": "#2563eb",
    }
    sides = {"type": "column", "dates": ["ALL"], "rightBorderColor": "#9ca3af", "bottomBorderColor": "#008000"}
    layout = {
        "columns": [{"type": "person id"}, {"type": "dates"}],
        "rows": [{"type": "header"}, {"type": "people"}],
        "formatting": [sides, outline] if outline_last else [outline, sides],
    }
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": layout}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    try:
        sheet = workbook.active
        cell_border = sheet["B3"].border
        border = cell_border
        if status:
            [entry] = sheet.conditional_formatting
            border = entry.rules[0].dxf.border
        for side in (border.left, border.top):
            assert (side.style, side.color.rgb) == ("thick", "FF2563EB")
        if outline_last:
            for side in (border.right, border.bottom):
                assert (side.style, side.color.rgb) == ("thick", "FF2563EB")
        else:
            assert (border.right.style, border.right.color.rgb) == ("thick", "FF9CA3AF")
            assert (border.bottom.style, border.bottom.color.rgb) == ("thick", "FF008000")
            assert (cell_border.right.color.rgb, cell_border.bottom.color.rgb) == ("FF9CA3AF", "FF008000")
            assert "thin" not in (cell_border.right.style, cell_border.bottom.style)
    finally:
        workbook.close()


def test_later_fixed_font_override_clears_bold_and_keeps_omitted_underline():
    formatting = [
        {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["OFF"], "bold": True, "underline": True},
        {"type": "row", "people": ["P1"], "bold": False},
    ]
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"formatting": formatting}}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    try:
        assert (workbook.active["B3"].font.bold, workbook.active["B3"].font.underline) == (False, "single")
    finally:
        workbook.close()


@pytest.mark.parametrize(
    "condition",
    [
        {"displayValues": ["OFF"]},
        {"shiftTypes": ["D"], "when": [{"type": "shiftRequest", "status": "unmet"}]},
    ],
)
def test_conditional_font_override_writes_explicit_clears(condition):
    rule = {"type": "cell", "people": ["ALL"], "dates": ["ALL"], **condition}
    formatting = [
        {**rule, "bold": True, "underline": True, "fontColor": "#c00000"},
        {**rule, "bold": False, "underline": False},
    ]
    spec = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"formatting": formatting}}).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    with ZipFile(output) as archive:
        styles = ElementTree.fromstring(archive.read("xl/styles.xml"))
    [font] = styles.findall("./{*}dxfs/{*}dxf/{*}font")
    assert font.find("{*}b").attrib == {"val": "0"}
    assert font.find("{*}u").attrib == {"val": "none"}
    assert font.find("{*}color").attrib == {"rgb": "FFC00000"}


def test_request_formulas_split_long_display_values_into_short_text_constants():
    spec = b"""
apiVersion: alpha
dates: {range: {startDate: 2025-01-01, endDate: 2025-01-01}}
people: {items: [{id: P1}]}
shiftTypes: {items: [{id: D}]}
preferences:
  - {type: at most one shift per day}
  - {type: shift request, person: P1, date: '01', shiftType: D, weight: 5}
export:
  shiftDisplay: [{shiftTypes: [D], displayValue: %s}]
""" % ("D" * 300).encode()
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(output)
    formulas = [
        str(cell.value.text if isinstance(cell.value, ArrayFormula) else cell.value)
        for sheet in workbook.worksheets
        for row in sheet.iter_rows()
        for cell in row
        if cell.data_type == "f"
    ]
    formulas += [rule.formula[0] for rules in workbook.active.conditional_formatting for rule in rules.rules]
    assert any("D" * 127 in formula for formula in formulas)
    # Excel rejects a text constant longer than 255 characters.
    assert max(len(text) for formula in formulas for text in re.findall(r'"((?:[^"]|"")*)"', formula)) <= 255
    workbook.close()


def test_request_conditional_format_checks_the_complete_formula_length():
    # Each comparison fits on its own. The combined formula exceeds 8,192 UTF-16 units.
    style = exporter.ConditionalCellStyle(
        ranges=((1, 1, 1, 1),),
        requests=((("D" * 4200,), True), (("🩺" * 2000,), True)),
        status="unmet",
        font_color="#c00000",
    )
    output = BytesIO()
    with pytest.raises(InputValidationError, match="Schedule A1 conditional format.*Excel formula length limit"):
        exporter.export_to_excel(pd.DataFrame([["D"]]), output, {"conditional_styles": [style]})
    assert output.getvalue() == b""


def test_request_review_and_conditional_format_accept_a_group_of_256_shifts():
    shift_ids = [f"S{i:03}" for i in range(256)]
    payload = {
        "apiVersion": "alpha",
        "dates": {"range": {"startDate": "2025-01-01", "endDate": "2025-01-01"}},
        "people": {"items": [{"id": "P1"}]},
        "shiftTypes": {
            "items": [{"id": shift_id} for shift_id in shift_ids],
            "groups": [{"id": "Working", "members": shift_ids}],
        },
        "preferences": [
            {"type": "at most one shift per day"},
            {"type": "shift request", "person": "P1", "date": "01", "shiftType": "Working", "weight": 11_000_000_000},
        ],
        "export": {
            "columns": [{"type": "person id"}, {"type": "dates"}],
            "rows": [{"type": "header"}, {"type": "people"}],
        },
    }
    solution = {(0, shift, 0): int(shift == 255) for shift in range(len(shift_ids))}
    result = schedule(yaml.safe_dump(payload).encode(), prettify=True, forced_solution=solution)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)

    workbook = load_workbook(output)
    try:
        review_formula = workbook["Request Review"]["I2"].value
        [entry] = workbook["Schedule"].conditional_formatting
        [rule] = entry.rules
        for formula, cell in ((review_formula, "'Schedule'!B3"), (rule.formula[0], "B3")):
            assert formula.count("EXACT(") == 256
            assert "NOT(OR(OR(" in formula
            assert f'),EXACT({cell},"S255"))' in formula
    finally:
        workbook.close()


def test_conditional_format_accepts_256_request_conditions():
    style = exporter.ConditionalCellStyle(
        ranges=((3, 2, 3, 2),),
        requests=tuple(((f"S{i:03}",), False) for i in range(256)),
        status="unmet",
    )
    formula = exporter._conditional_formula(style, "B3")
    assert formula.startswith("OR(OR(")
    assert formula.count("EXACT(") == 256
    assert formula.endswith('),EXACT(B3,"S255"))')


@pytest.mark.parametrize(
    ("rule", "message"),
    [
        (
            {"shiftTypes": ["D"], "displayValues": ["D"], "fontColor": "#000000"},
            "either 'shiftTypes' or 'displayValues'",
        ),
        ({"fontColor": "#000000"}, "either 'shiftTypes' or 'displayValues'"),
        ({"displayValues": [], "fontColor": "#000000"}, "at least 1 item"),
        ({"displayValues": [" "], "fontColor": "#000000"}, "nonblank, single-line"),
        ({"displayValues": ["D" * 256], "fontColor": "#000000"}, "at most 255 characters"),
        ({"displayValues": ["D"]}, "needs backgroundColor, fontColor, bold or underline"),
        ({"displayValues": ["D"], "fontColor": "#000000", "rightBorderColor": "#000000"}, "supports only"),
    ],
)
def test_display_value_rules_reject_invalid_fields(rule, message):
    from nurse_scheduling.loader import load_schedule_spec

    rule = {"type": "cell", "people": ["ALL"], "dates": ["ALL"], **rule}
    content = _single_day_spec("P1", "['01']") + yaml.safe_dump({"export": {"formatting": [rule]}}).encode()
    with pytest.raises(ValueError, match=message):
        load_schedule_spec(content)


@pytest.mark.parametrize(
    ("text", "values", "wanted", "expected"),
    [
        ("D", ("D", "E"), True, "Met"),
        ("D", ("D", "E"), False, "Unmet"),
        ("", ("D", "E"), False, "Met"),
        ("", ("",), True, "Met"),
        ("D", ("",), False, "Met"),
        ("d", ("D",), True, "Unmet"),
    ],
)
def test_shift_request_status_uses_any_requested_display_value_then_weight_sign(text, values, wanted, expected):
    assert exporter._request_status(text, values, wanted) == expected


def test_shift_request_status_formula_marks_a_cell_when_any_request_is_unmet():
    style = exporter.ConditionalCellStyle(
        ((3, 2, 3, 2),), requests=((("D", "E"), True), (('N"',), False)), status="unmet"
    )
    unmet = 'OR(NOT(OR(EXACT(B3,"D"),EXACT(B3,"E"))),EXACT(B3,"N"""))'
    assert exporter._conditional_formula(style, "B3") == unmet
    assert exporter._conditional_formula(replace(style, status="met"), "B3") == f"NOT({unmet})"

    # A rule with a font color and bold keeps both in the conditional format.
    output = BytesIO()
    exporter.export_to_excel(
        pd.DataFrame([["x"]]),
        output,
        {"conditional_styles": [replace(style, ranges=((1, 1, 1, 1),), font_color="#c00000", bold=True)]},
    )
    (entry,) = load_workbook(output).active.conditional_formatting
    font = entry.rules[0].dxf.font
    assert (font.color.rgb, font.b) == ("FFC00000", True)


def test_export_to_csv_writes_utf8_bom():
    df = pd.DataFrame([["A", "B"], ["C", "D"]])
    output = BytesIO()

    exporter.export_to_csv(df, output)

    payload = output.getvalue()
    assert payload.startswith(b"\xef\xbb\xbf")
    assert payload.decode("utf-8-sig") == "A,B\nC,D\n"


@pytest.mark.parametrize("text", ["=1+1", "+SUM(1,1)", "-SUM(1,1)", "@SUM(1,1)", "{=SUM(1,1)}", "#REF!", "\t=1+1"])
def test_export_to_excel_preserves_user_text_in_schedule_and_review(text):
    output = BytesIO()
    request = {
        "cell": (1, 1),
        "person_col": 1,
        "date": "2025-01-01",
        "description": text,
        "wanted": True,
        "requested": "D",
        "display_values": ("D",),
        "weight": 5,
    }
    exporter.export_to_excel(pd.DataFrame([[text]]), output, {"request_review": [request]})

    workbook = load_workbook(output)
    review = workbook["Request Review"]
    for cell in (workbook.active["A1"], review["D2"]):
        assert cell.value == text
        assert cell.data_type == "s"
    assert review["H2"].value == "='Schedule'!A1&\"\""
    assert load_workbook(output, data_only=True)["Request Review"]["H2"].value == text
    assert workbook.active["A1"].hyperlink is None
    assert review["A2"].hyperlink.target == "#'Schedule'!A1"


def test_export_to_excel_preserves_numbers_booleans_and_dates():
    output = BytesIO()
    timestamp = date(2026, 1, 2)
    exporter.export_to_excel(pd.DataFrame([[17, -2.5, True, timestamp]]), output, None)

    cells = list(load_workbook(output).active[1])
    assert [cell.value for cell in cells[:3]] == [17, -2.5, True]
    assert cells[3].value.date() == timestamp
    assert [cell.data_type for cell in cells] == ["n", "n", "b", "d"]


def test_export_to_excel_rejects_legacy_comment_info_shape():
    df = pd.DataFrame([["x"]])
    output = BytesIO()

    with pytest.raises(ValueError, match="cell_export_info must be a dictionary"):
        exporter.export_to_excel(df, output, {(1, 1): [3, 7]})


def test_export_to_excel_applies_only_the_explicit_fill_and_font_color():
    df = pd.DataFrame([["dark", "light"]])
    output = BytesIO()
    cell_export_info = {
        "styles": {
            (1, 1): {"backgroundColor": "#111111"},
            (1, 2): {
                "backgroundColor": "#f5f5f5",
                "bottomBorderColor": "#0ea5e9",
                "rightBorderColor": "#9ca3af",
                "fontColor": "#dc2626",
            },
        },
    }

    exporter.export_to_excel(df, output, cell_export_info)

    wb = load_workbook(output)
    ws = wb.active
    assert wb.sheetnames == ["Schedule"]
    assert ws["A1"].fill.fgColor.rgb == "FF111111"
    assert ws["A1"].font.color.type == "theme"
    assert ws["B1"].fill.fgColor.rgb == "FFF5F5F5"
    assert ws["B1"].font.color is not None
    assert ws["B1"].font.color.rgb == "FFDC2626"
    assert ws["B1"].border.bottom.color is not None
    assert ws["B1"].border.bottom.color.rgb == "FF0EA5E9"
    assert ws["B1"].border.bottom.style == "medium"
    assert ws["B1"].border.right.color is not None
    assert ws["B1"].border.right.color.rgb == "FF9CA3AF"
    assert ws["B1"].border.right.style == "medium"


def test_prettify_lists_requests_on_the_request_review_sheet_with_live_status():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-02
people:
  items:
    - id: n1
      history: [D]
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
    qualifiedPeople: ALL
    date: ALL
    weight: -1
  - type: shift request
    description: Family visit
    person: n1
    date: ["2025-01-01"]
    shiftType: D
    weight: -10
export:
  formatting:
    - type: cell
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL, OFF]
      bold: true
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-item]
    - type: cell
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL, OFF]
      fontColor: "#c00000"
      when:
        - type: shiftRequest
          status: unmet
"""

    df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)
    [entry] = cell_export_info["request_review"]
    first_target_cell = entry["cell"]
    output = BytesIO()
    exporter.export_to_excel(df, output, cell_export_info)

    wb = load_workbook(BytesIO(output.getvalue()))
    ws = wb.active
    row, col = first_target_cell
    schedule_cell = ws.cell(row=row, column=col)
    coordinate = schedule_cell.coordinate
    review = wb["Request Review"]
    assert schedule_cell.value == "D"
    assert schedule_cell.font.b
    assert schedule_cell.hyperlink is None
    with ZipFile(BytesIO(output.getvalue())) as package:
        assert not any("comment" in name or name.endswith(".vml") for name in package.namelist())
    assert [cell.value for cell in review[1]] == exporter.REQUEST_REVIEW_HEADERS
    assert review.freeze_panes == "B2"
    assert review.auto_filter.ref == "A1:K2"
    assert review["A2"].value == coordinate
    assert review["A2"].hyperlink.target == f"#'{ws.title}'!{coordinate}"
    assert [review.cell(2, column).value for column in (3, 4, 5, 6, 7, 10, 11)] == [
        "2025-01-01",
        "Family visit",
        "Avoid",
        "D",
        "D",
        "Soft",
        -10,
    ]
    assert review["K2"].number_format == "0"
    assert review.column_dimensions["K"].width >= len("-1000000000000")
    # Formulas read the roster, so restored names and edits appear on this sheet.
    assert review["B2"].value == f"='{ws.title}'!A{row}&\"\""
    assert review["H2"].value == f"='{ws.title}'!{coordinate}&\"\""
    assert review["I2"].value == f'=IF(EXACT(\'{ws.title}\'!{coordinate},"D"),"Unmet","Met")'
    cached = load_workbook(BytesIO(output.getvalue()), data_only=True)["Request Review"]
    assert [cached["B2"].value, cached["H2"].value, cached["I2"].value] == ["n1", "D", "Unmet"]
    rules = [(str(entry.sqref), rule) for entry in ws.conditional_formatting for rule in entry.rules]
    assert [(sqref, rule.formula, rule.dxf.font.color.rgb) for sqref, rule in rules] == [
        (coordinate, [f'EXACT({coordinate},"D")'], "FFC00000")
    ]
    # The key below the footer shows each shift request rule as its cells look. Unmet requests are also bold.
    key = [ws.cell(r, 1) for r in range(ws.max_row - 1, ws.max_row + 1)]
    assert [(cell.value, cell.font.b, cell.font.color and cell.font.color.rgb) for cell in key] == [
        ("Shift request", True, None),
        ("Unmet shift request", True, "FFC00000"),
    ]
    assert ws.print_area == f"'{ws.title}'!$A$1:$D${ws.max_row - 3}"


def test_request_rules_expand_compacted_shift_request_dates_before_matching_shape():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-02
  groups:
    - id: FREEDAY
      members: [2025-01-02]
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["01", FREEDAY]
    shiftType: D
    weight: -5
export:
  extraColumns: []
  extraRows: []
  formatting:
    - type: cell
      fontColor: "#111111"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-item]
    - type: cell
      fontColor: "#222222"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-group]
"""

    _styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)

    assert cell_export_info["styles"] == {(3, 2): {"fontColor": "#111111"}, (3, 3): {"fontColor": "#222222"}}


def test_request_rules_treat_multi_shift_type_request_shape_as_unknown():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: [D, E]
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["2025-01-01"]
    shiftType: [D, E]
    weight: 5
export:
  extraColumns: []
  extraRows: []
  formatting:
    - type: cell
      fontColor: "#111111"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL]
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-item]
          weightRange: [-.inf, .inf]
    - type: cell
      bold: true
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL]
      when:
        - type: shiftRequest
          requestShape: [ALL]
          weightRange: [-.inf, .inf]
"""

    _styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)

    assert cell_export_info["styles"] == {(3, 2): {"bold": True}}


def test_export_annotation_marks_assigned_negative_shift_type_group_as_unsatisfied():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: E
  groups:
    - id: DayOrEvening
      members: [D, E]
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
  - type: shift type requirement
    shiftType: E
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["2025-01-01"]
    shiftType: DayOrEvening
    weight: -5
export:
  formatting:
    - type: cell
      fontColor: "#c00000"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL]
      when:
        - type: shiftRequest
          status: unmet
"""

    styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)

    assert styled_df.data.iloc[2, 1] == "D"
    # Avoiding the group is unmet when the cell shows any of its display values.
    [style] = cell_export_info["conditional_styles"]
    assert (style.ranges, style.requests, style.status) == (((3, 2, 3, 2),), ((("D", "E"), False),), "unmet")
    output = BytesIO()
    exporter.export_to_excel(styled_df, output, cell_export_info)
    review = load_workbook(BytesIO(output.getvalue()), data_only=True)["Request Review"]
    assert review["I2"].value == "Unmet"


def test_export_annotation_rejects_reversed_weight_range():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["2025-01-01"]
    shiftType: D
    weight: -5
export:
  formatting:
    - type: cell
      bold: true
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        - type: shiftRequest
          weightRange: [10, -10]
"""

    with pytest.raises(ValueError, match="weightRange minimum"):
        schedule(yaml_content, prettify=True)

    wrong_cardinality_yaml = yaml_content.replace(b"weightRange: [10, -10]", b"weightRange: [10]")
    with pytest.raises(ValueError, match="weightRange must contain exactly two values"):
        schedule(wrong_cardinality_yaml, prettify=True)


def test_export_annotation_rejects_unknown_conditions():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
export:
  formatting:
    - type: cell
      bold: true
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        shiftCount: {}
"""

    with pytest.raises(ValueError, match="Extra inputs are not permitted"):
        schedule(yaml_content, prettify=True)


@pytest.mark.parametrize(
    ("extra_field", "message"),
    [
        ("      when:\n        - type: shiftRequest", "'when' is only supported for rules with type 'cell'"),
        ("      alert: true", "alerts are only supported for rules with type 'cell'"),
    ],
)
def test_export_formatting_rejects_when_and_alert_on_non_cell_rules(extra_field, message):
    yaml_content = f"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
export:
  formatting:
    - type: row
      people: [n1]
      backgroundColor: "#22c55e"
{extra_field}
"""

    with pytest.raises(ValueError, match=message):
        schedule(yaml_content.encode(), prettify=False)


def test_request_rules_match_unknown_request_shape_with_all_but_not_specific_shape():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
    - id: n2
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
  - type: shift request
    person: [n1, n2]
    date: ["2025-01-01"]
    shiftType: D
    weight: -5
export:
  extraColumns: []
  extraRows: []
  formatting:
    - type: cell
      fontColor: "#111111"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-item]
    - type: cell
      bold: true
      people: [ALL]
      dates: [ALL]
      shiftTypes: [D]
      when:
        - type: shiftRequest
          requestShape: [ALL]
"""

    _styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)

    assert cell_export_info["styles"] == {(3, 2): {"bold": True}, (4, 2): {"bold": True}}


def test_invalid_row_target_in_export_formatting_raises():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
    qualifiedPeople: ALL
    date: ALL
    weight: -1
export:
  formatting:
    - type: row
      people: [unknown_person]
      backgroundColor: "#22c55e"
"""

    with pytest.raises(ValueError, match="Invalid person identifier"):
        schedule(yaml_content, prettify=False)


def test_invalid_cell_target_in_export_formatting_raises():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-01
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
    qualifiedPeople: ALL
    date: ALL
    weight: -1
export:
  formatting:
    - type: cell
      people: [ALL]
      dates: [ALL]
      shiftTypes: [UNKNOWN_SHIFT]
      backgroundColor: "#ef4444"
"""

    with pytest.raises(ValueError, match="Invalid shift type identifier"):
        schedule(yaml_content, prettify=False)


def test_date_headers_format_with_year_boundary():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2024-12-31
    endDate: 2025-01-02
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
"""

    df, _solution, _score, _status, _cell_export_info = schedule(yaml_content, prettify=False)
    assert df.iloc[0, 1] == "2024/12/31"
    assert df.iloc[0, 2] == "2025/1/1"
    assert df.iloc[0, 3] == "2025/1/2"


def test_default_layout_marks_off_requests_without_filling_blank_cells():
    second_shift = "E"
    payload = yaml.safe_load(f"""
apiVersion: alpha
dates:
  range: {{startDate: 2025-01-01, endDate: 2025-01-03}}
people:
  items: [{{id: n1}}]
shiftTypes:
  items: [{{id: D}}, {{id: {second_shift}}}]
preferences:
  - {{type: at most one shift per day}}
  - {{type: shift type requirement, shiftType: D, date: "01", requiredNumPeople: 1}}
  - {{type: shift type requirement, shiftType: D, date: ["02", "03"], requiredNumPeople: 0}}
  - {{type: shift type requirement, shiftType: {second_shift}, requiredNumPeople: 0}}
  - {{type: shift request, person: n1, date: ["01", "02"], shiftType: "OFF", weight: 5}}
""")
    df, _, _, _, info = schedule(yaml.safe_dump(payload).encode(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(df, output, info)

    workbook = load_workbook(output)
    sheet = workbook.worksheets[0]
    assert [sheet.cell(3, col).value for col in (2, 3, 4)] == ["D", None, None]
    # A blank cell meets a request for a day off. The format adds no fill.
    (marking,) = [
        (str(entry.sqref), rule.formula, rule.dxf.font.b, rule.dxf.border.left.color.rgb, rule.dxf.fill)
        for entry in sheet.conditional_formatting
        for rule in entry.rules
    ]
    assert marking == ("B3:C3", ['NOT(EXACT(B3,""))'], True, "FF2563EB", None)
    assert [_shown_bold(sheet, sheet.cell(3, col)) for col in (2, 3, 4)] == [True, False, False]
    assert all(sheet.cell(3, col).comment is None for col in (2, 3, 4))
    review = load_workbook(output, data_only=True)["Request Review"]
    assert [row[8] for row in review.iter_rows(min_row=2, values_only=True)] == ["Unmet", "Met"]


def test_request_labels_select_style_rules_apart_from_request_shape():
    yaml_content = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: n1}, {id: n2}]
  groups: [{id: G, members: [n2]}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: D, requiredNumPeople: 0}
  - {type: shift request, person: n1, date: "01", shiftType: D, weight: 5}
  - {type: shift request, person: n1, date: "02", shiftType: D, weight: 5, labels: [vacation]}
  - {type: shift request, person: G, date: "01", shiftType: D, weight: -5, labels: [ward, primary shift]}
export:
  extraColumns: []
  extraRows: []
  formatting:
    - {type: defaults}
    - type: cell
      fontColor: "#123456"
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL]
      when: [{type: shiftRequest, labels: [primary shift, vacation]}]
"""

    _df, _solution, _score, _status, info = schedule(yaml_content, prettify=True)

    # Labels do not change the request shape, so the default bold rule for unmet requests and
    # Request Review still select each request for one person on one date.
    bold = {
        (row, col)
        for style in info["conditional_styles"]
        if style.bold
        for top, left, bottom, right in style.ranges
        for row in range(top, bottom + 1)
        for col in range(left, right + 1)
    }
    assert bold == {(3, 2), (3, 3)}
    assert [entry["cell"] for entry in info["request_review"]] == [(3, 2), (3, 3)]
    assert {cell for cell, style in info["styles"].items() if style.get("fontColor") == "#123456"} == {
        (3, 3),
        (4, 2),
    }


@pytest.mark.parametrize("labels", [[""], [" vacation"], ["a,b"], ["a\nb"], ["vacation", "vacation"]])
def test_shift_request_labels_reject_values_the_web_app_cannot_edit(labels):
    with pytest.raises(ValidationError):
        models.ShiftRequestPreference(person="n1", date="01", shiftType="D", labels=labels)


def _conditional_underlines(sheet):
    return [
        (str(entry.sqref), rule.formula)
        for entry in sheet.conditional_formatting
        for rule in entry.rules
        if rule.dxf.font is not None and rule.dxf.font.u == "single"
    ]


def test_primary_shift_exceptions_use_assigned_ids_and_keep_ambiguous_labels_live(tmp_path):
    payload = _display_count_spec()
    payload["export"]["template"] = "nurse-ward-compact"
    payload["preferences"] += [
        {
            "type": "shift request",
            "person": "ALL",
            "date": "ALL",
            "shiftType": "D+",
            "weight": -5,
            "labels": ["primary shift"],
        },
        # The exact D request does not cover the exported D+, although both show D.
        {"type": "shift request", "person": "P1", "date": "02", "shiftType": "D", "weight": 1},
        # The group covers the assigned D+.
        {"type": "shift request", "person": "P2", "date": "03", "shiftType": "Day", "weight": 1},
        # A people group does not qualify as a personal exception.
        {"type": "shift request", "person": "Seniors", "date": "01", "shiftType": "D+", "weight": 1},
    ]
    path = tmp_path / "primary.xlsx"
    result = _export_display_count_spec(payload, path)
    assert [(entry["person"], entry["date"]) for entry in result.cell_export_info["alerts"]] == [
        ("P1", "2025-01-02"),
        ("P3", "2025-01-01"),
    ]
    underlines = {
        (row, col): style.display_values
        for style in result.cell_export_info["conditional_styles"]
        if style.underline
        for first_row, first_col, last_row, last_col in style.ranges
        for row in range(first_row, last_row + 1)
        for col in range(first_col, last_col + 1)
    }
    assert underlines[(3, 4)] == ("D",)
    assert (4, 5) not in underlines
    assert underlines[(5, 3)] == ("D",)
    # Originally there is no shift. Typing the ambiguous D should underline it.
    assert underlines[(3, 5)] == ("D",)
    # The exported D at this location was the regular D and did not violate the avoid request.
    assert (3, 3) not in underlines
    assert _conditional_underlines(load_workbook(path).active)


def test_nurse_ward_template_underlines_unmet_primary_shift_requests():
    yaml_content = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: n1}]
  groups: [{id: Day People, members: [n1]}]
shiftTypes:
  items: [{id: D}, {id: E}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: E, date: "01", requiredNumPeople: 1}
  - {type: shift type requirement, shiftType: D, date: "02", requiredNumPeople: 1}
  - {type: shift request, person: Day People, date: ALL, shiftType: E, weight: -5, labels: [primary shift]}
export:
  template: nurse-ward-compact
  formatting:
    - {type: defaults}
    - {type: cell, underline: true, people: [n1], dates: ["02"], shiftTypes: [D]}
"""

    def export(content):
        df, _, _, _, info = schedule(content, prettify=True)
        output = BytesIO()
        exporter.export_to_excel(df, output, info)
        return load_workbook(output).active

    sheet = export(yaml_content)

    # The Shift column comes before the dates.
    assert [sheet.cell(3, col).value for col in (2, 3, 4)] == ["D", "E", "D"]
    # The rule follows edits, so it underlines a cell when it shows the avoided shift.
    # D3 is left out because the later fixed rule already underlines it.
    assert _conditional_underlines(sheet) == [("C3", ['EXACT(C3,"E")'])]
    # A fixed style underlines its cell without a condition.
    assert sheet.cell(3, 4).font.u == "single"
    assert not any(sheet.cell(3, col).font.b for col in (3, 4))
    # The key lists only the request rules that mark a cell.
    key = [row for row in sheet.iter_rows(min_row=sheet.max_row - 1) if row[0].value]
    assert [(row[0].value, row[0].font.u) for row in key] == [("Unmet primary shift", "single")]

    # The standard template does not underline primary shift requests.
    standard = export(yaml_content.replace(b"  template: nurse-ward-compact\n", b""))
    assert _conditional_underlines(standard) == []


@pytest.mark.parametrize(
    ("template", "day", "fill", "initial", "edited", "weight"),
    [
        ("standard", "03", None, "D", "E", 11000000000),
        ("standard", "04", "#dbeafe", "E", "D", 11000000000),
        ("standard", "05", "#dbeafe", "E", "D", 11000000000),
        ("standard", "06", "#dcfce7", "D", "E", 11000000000),
        ("nurse-ward-compact", "04", None, "E", "D", 11000000000),
        ("standard", "03", None, "D", "E", 5),
        ("nurse-ward-compact", "04", None, "E", "D", 5),
    ],
    ids=["weekday", "saturday", "sunday", "freeday", "compact", "routine", "compact-routine"],
)
def test_request_styles_follow_roster_edits_in_calc(tmp_path, soffice, template, day, fill, initial, edited, weight):
    # A one-cell roster keeps the request and assignment formats on the same range in Calc.
    compact = template == "nurse-ward-compact"
    pdftoppm = shutil.which("pdftoppm")
    if not pdftoppm:
        pytest.skip("requires pdftoppm to check Calc's printed border")
    freeday_group = '  groups: [{id: FREEDAY, members: ["2025-01-06"]}]' if day == "06" else ""
    content = f"""
apiVersion: alpha
dates:
  range: {{startDate: 2025-01-{day}, endDate: 2025-01-{day}}}
{freeday_group}
people:
  items: [{{id: StyleProbe}}]
shiftTypes:
  items: [{{id: D}}, {{id: E}}]
preferences:
  - {{type: at most one shift per day}}
  - {{type: shift request, person: StyleProbe, date: "{day}", shiftType: D, weight: {weight}}}
export: {{template: {template}}}
"""
    assignment = {(0, shift, 0): int(initial == label) for shift, label in enumerate(("D", "E"))}
    result = schedule(content.encode(), prettify=True, forced_solution=assignment)
    original_path = tmp_path / "original.xlsx"
    changed_path = tmp_path / "edited.xlsx"
    with original_path.open("wb") as output:
        exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    workbook = load_workbook(original_path)
    workbook.active["B3"] = edited
    workbook.save(changed_path)
    workbook.close()

    # Render the print area to check which outlines Calc draws.
    directory = _convert_with_calc(soffice, tmp_path, [original_path, changed_path], "pdf")
    for name, label in [("original", initial), ("edited", edited)]:
        path = directory / f"{name}.pdf"
        ppm = subprocess.check_output(
            [pdftoppm, "-scale-to", "1600", "-singlefile", str(path)],
            timeout=15,
        )
        pixels = ppm.split(b"\n", maxsplit=3)[3]
        # Only an unmet request has a border. Red replaces blue for a critical weight.
        critical = weight >= 11000000000
        assert (pixels.count(bytes.fromhex("dc2626")) > 100) == (label == "E" and critical)
        assert (pixels.count(bytes.fromhex("2563eb")) > 100) == (label == "E" and not critical)
        if compact:
            # Calc can render the requested shift's plain fill in place of the dots.
            fills = [SHIFT_FILL_COLORS[0]]
            if label == "E":
                fills.append(SHIFT_REQUEST_FILL_COLORS[0])
            assert any(pixels.count(bytes.fromhex(fill[1:])) > 100 for fill in fills)
        elif fill:
            assert pixels.count(bytes.fromhex(fill[1:])) > 100


def test_critical_request_format_keeps_the_fill_it_shares_with_a_routine_request():
    content = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-04, endDate: 2025-01-04}
people:
  items: [{id: Critical}, {id: Routine}]
shiftTypes:
  items: [{id: D}, {id: E}]
preferences:
  - {type: at most one shift per day}
  - {type: shift request, person: Critical, date: "04", shiftType: D, weight: 11000000000}
  - {type: shift request, person: Routine, date: "04", shiftType: D, weight: 5}
export: {template: nurse-ward-compact}
"""
    # Both people work E, so both cells show the requested D fill.
    assignments = {(0, shift, person): int(shift == 1) for shift in range(2) for person in range(2)}
    result = schedule(content, prettify=True, forced_solution=assignments)
    unmet = [style for style in result.cell_export_info["conditional_styles"] if style.status == "unmet"]
    assert [(style.ranges, style.background_color, style.border_color) for style in unmet] == [
        (((3, 2, 3, 2),), SHIFT_REQUEST_FILL_COLORS[0], "#dc2626"),
        (((4, 2, 4, 2),), SHIFT_REQUEST_FILL_COLORS[0], "#2563eb"),
    ]


@pytest.mark.parametrize("primary_shift", [False, True])
def test_nurse_ward_template_marks_unmet_requests_with_a_blue_border_and_dotted_fills(primary_shift):
    yaml_content = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-01, endDate: 2025-01-02}
people:
  items: [{id: P1}]
shiftTypes:
  items: [{id: D}, {id: N}]
  groups: [{id: Day, members: [D]}, {id: Night, members: [N]}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: N, date: "01", requiredNumPeople: 1}
  - {type: shift type requirement, shiftType: D, date: "02", requiredNumPeople: 0}
  - {type: shift request, person: P1, date: "01", shiftType: D, weight: 5}
  - {type: shift request, person: P1, date: "02", shiftType: "OFF", weight: 5}
export: {template: nurse-ward-compact}
"""
    if primary_shift:
        yaml_content = yaml_content.replace(
            b"export:",
            b'  - {type: shift request, person: ALL, date: "01", shiftType: N, weight: -5, '
            b"labels: [primary shift]}\nexport:",
        )
    df, _, _, _, info = schedule(yaml_content, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(df, output, info)
    sheet = load_workbook(output).active

    assert [sheet.cell(3, col).value for col in (2, 3)] == ["N", "O"]
    markings = {
        str(entry.sqref): (
            rule.formula,
            rule.dxf.fill.patternType,
            rule.dxf.fill.fgColor.rgb,
            rule.dxf.fill.bgColor.rgb,
            rule.dxf.font and rule.dxf.font.color,
            rule.dxf.font and rule.dxf.font.b,
            rule.dxf.border.left.color.rgb,
        )
        for entry in sheet.conditional_formatting
        for rule in entry.rules
        if rule.dxf.fill is not None and rule.dxf.fill.patternType == "lightGray"
    }
    # The fill, bold text and border follow edits. One format per cell lets LibreOffice show all three.
    assert not any(getattr(sheet[cell].border.left, "style", None) or sheet[cell].font.b for cell in ("B3", "C3"))
    assert markings == {
        "B3": (['NOT(EXACT(B3,"D"))'], "lightGray", "FFFFFFFF", "FFFEF7AF", None, True, "FF2563EB"),
        "C3": (['NOT(EXACT(C3,"O"))'], "lightGray", "FFFFFFFF", "FFF8F8F8", None, True, "FF2563EB"),
    }
    if primary_shift:
        assert _conditional_underlines(sheet)

    # The key shows the blue border and the requested shift's dotted fill.
    key = {
        cell.value: (
            cell.font.b,
            cell.border.left.color and cell.border.left.color.rgb,
            cell.fill.patternType,
            cell.fill.bgColor.rgb,
        )
        for (cell,) in sheet.iter_rows(min_row=6, max_col=1)
        if cell.value == "Unmet personal request" or str(cell.value).startswith("Unmet request for ")
    }
    assert key == {
        "Unmet personal request": (True, "FF2563EB", None, "00000000"),
        "Unmet request for D": (True, "FF2563EB", "lightGray", "FFFEF7AF"),
        "Unmet request for O": (True, "FF2563EB", "lightGray", "FFF8F8F8"),
    }
    assert [cell.value for cell in sheet["A"] if cell.font.u == "single"] == (
        ["Unmet primary shift"] if primary_shift else []
    )


def _request_formula_is_true(formula, text):
    """Evaluate a request status formula made of OR, NOT and EXACT for the text of its cell."""
    if formula.startswith("NOT("):
        return not _request_formula_is_true(formula[4:-1], text)
    if formula.startswith("OR("):
        # Split at the top-level commas. The test values hold no commas or parentheses.
        args, depth, start = [], 0, 3
        for index, char in enumerate(formula[3:-1], start=3):
            depth += {"(": 1, ")": -1}.get(char, 0)
            if char == "," and depth == 0:
                args.append(formula[start:index])
                start = index + 1
        args.append(formula[start:-1])
        return any(_request_formula_is_true(arg, text) for arg in args)
    (value,) = re.fullmatch(r'EXACT\([A-Z]+\d+,"(.*)"\)', formula).groups()
    # EXACT reads a blank cell as empty text.
    return ("" if text is None else text) == value


def _true_conditional_rules(sheet, cell):
    """Return the conditional formats that are true for a cell, highest priority first."""
    rules = sorted(
        (rule for entry in sheet.conditional_formatting if cell.coordinate in entry.sqref for rule in entry.rules),
        key=lambda rule: rule.priority,
    )
    return [rule for rule in rules if _request_formula_is_true(rule.formula[0], cell.value)]


def _shown_bold(sheet, cell):
    """Return whether Excel shows a cell in bold from its true conditional formats or its own font."""
    for rule in _true_conditional_rules(sheet, cell):
        if rule.dxf.font is not None and rule.dxf.font.b is not None:
            return rule.dxf.font.b
    return bool(cell.font.b)


def _shown_conditional_style(sheet, cell):
    """Return the fill and border color that Excel shows from the true conditional formats of a cell."""
    pattern = foreground = background = border = None
    for rule in _true_conditional_rules(sheet, cell):
        # Excel takes each property from the true format with the highest priority, including each part of a fill.
        if rule.dxf.fill is not None:
            pattern = pattern or rule.dxf.fill.patternType
            foreground = foreground or rule.dxf.fill.fgColor.rgb
            background = background or rule.dxf.fill.bgColor.rgb
        if rule.dxf.border is not None and rule.dxf.border.left is not None:
            border = border or (rule.dxf.border.left.style, rule.dxf.border.left.color.rgb)
    if border is None and getattr(cell.border.left, "style", None):
        border = (cell.border.left.style, cell.border.left.color.rgb)
    return pattern, foreground, background, border


@pytest.mark.parametrize("template", ["standard", "nurse-ward-compact"])
def test_both_templates_outline_critical_personal_misses_at_the_inclusive_threshold(template):
    content = f"""
apiVersion: alpha
dates:
  range: {{startDate: 2025-01-01, endDate: 2025-01-05}}
people:
  items: [{{id: P1}}]
shiftTypes:
  items: [{{id: D}}, {{id: E}}]
preferences:
  - {{type: at most one shift per day}}
  - {{type: shift request, person: P1, date: "01", shiftType: E, weight: 10999999999}}
  - {{type: shift request, person: P1, date: "02", shiftType: E, weight: 11000000000}}
  - {{type: shift request, person: P1, date: "03", shiftType: D, weight: -11000000000}}
  - {{type: shift request, person: P1, date: "04", shiftType: D, weight: 11000000000}}
  - {{type: shift request, person: P1, date: "04", shiftType: E, weight: 5}}
export: {{template: {template}}}
"""
    assignment = {(d, shift, 0): int(shift == 0) for d in range(5) for shift in range(2)}
    result = schedule(content.encode(), prettify=True, forced_solution=assignment)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    sheet = load_workbook(output).active
    assert [_shown_conditional_style(sheet, sheet[cell])[-1] for cell in ("B3", "C3", "D3", "E3")] == [
        ("thick", "FF2563EB"),
        ("thick", "FFDC2626"),
        ("thick", "FFDC2626"),
        ("thick", "FF2563EB"),
    ]
    assert all(_shown_bold(sheet, sheet[cell]) for cell in ("B3", "C3", "D3", "E3"))
    assert not _shown_bold(sheet, sheet["F3"]) and not getattr(sheet["F3"].border.left, "style", None)
    assert not any(
        rule.dxf.font is not None and rule.dxf.font.color is not None
        for entry in sheet.conditional_formatting
        for rule in entry.rules
    )
    legend = [cell for cell in sheet["A"] if cell.value == "Unmet critical personal request"]
    assert [(cell.border.left.style, cell.border.left.color.rgb) for cell in legend] == [("thick", "FFDC2626")]


def test_nurse_ward_template_marks_each_cell_of_the_unmet_request_matrix():
    path = os.path.join(
        os.path.dirname(__file__), "testcases/basics/03_6nurses_5shifts_6days_nurse_ward_unmet_request_matrix.yaml"
    )
    with open(path, "rb") as file:
        df, _, _, _, info = schedule(file.read(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(df, output, info)
    sheet = load_workbook(output).active

    shifts = ["D", "E", "N", "O", "A", "K"]
    fills = dict(zip(["D", "E", "N", "A", "K", "O"], [*SHIFT_FILL_COLORS[:4], "#c7f4f2", OFF_FILL_COLOR], strict=True))
    request_fills = dict(
        zip(
            ["D", "E", "N", "A", "K", "O"],
            [*SHIFT_REQUEST_FILL_COLORS[:4], "#b4f0ee", OFF_REQUEST_FILL_COLOR],
            strict=True,
        )
    )

    def argb(color):
        return f"FF{color[1:].upper()}"

    # Row r asks for shifts[r] on every date, and column c assigns shifts[c] to everyone.
    for r, asked in enumerate(shifts):
        assert sheet.cell(3 + r, 1).value == f"Asks {asked}"
        for c, assigned in enumerate(shifts):
            cell = sheet.cell(3 + r, 2 + c)
            assert cell.value == assigned
            # Only unmet requests are bold with a blue border.
            assert _shown_bold(sheet, cell) == (asked != assigned)
            if asked == assigned:
                expected = ("solid", argb(fills[assigned]), argb(fills[assigned]), None)
            else:
                expected = ("lightGray", "FFFFFFFF", argb(request_fills[asked]), ("thick", "FF2563EB"))
            assert _shown_conditional_style(sheet, cell) == expected, (asked, assigned)


def test_ward_request_fills_average_with_their_dots_to_the_shift_fills():
    def channels(color):
        return [int(color[i : i + 2], 16) for i in (1, 3, 5)]

    pairs = [
        *zip(SHIFT_FILL_COLORS, SHIFT_REQUEST_FILL_COLORS, strict=True),
        (OFF_FILL_COLOR, OFF_REQUEST_FILL_COLOR),
        (K_FILL_COLOR, K_REQUEST_FILL_COLOR),
    ]
    for fill, request_fill in pairs:
        # The 25% gray pattern draws white over a quarter of the cell.
        assert [round(0.25 * 255 + 0.75 * value) for value in channels(request_fill)] == channels(fill)


@pytest.mark.parametrize(
    ("name", "condition"), [("borderColor", "shiftRequest condition"), ("patternColor", "shiftRequest status")]
)
def test_border_and_pattern_colors_require_a_shift_request(name, condition):
    with pytest.raises(ValidationError, match=f"{name} needs a {condition} in 'when'"):
        models.ExportCellFormattingRule(
            type="cell", people=["ALL"], dates=["ALL"], shiftTypes=["ALL"], **{name: "#dc2626"}
        )


def test_export_defaults_expand_in_place_after_schedule_spec_entities_change():
    payload = yaml.safe_load("""
apiVersion: alpha
dates:
  range: {startDate: 2025-01-04, endDate: 2025-01-05}
people:
  items: [{id: n1}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: ALL, requiredNumPeople: 0}
export:
  formatting:
    - {type: defaults}
    - {type: column, dates: [SATURDAY], backgroundColor: "#ede9fe"}
  extraColumns:
    - {type: count, header: Custom off total, countDisplayValues: [""], countDates: [ALL]}
    - {type: defaults}
  extraRows:
    - {type: defaults}
    - {type: count, header: People off, countDisplayValues: [""], countPeople: [ALL]}
""")
    first = schedule(yaml.safe_dump(payload).encode(), prettify=True)
    assert list(first.dataframe.data.iloc[1, -2:]) == ["OFF (Weekend)", "D Count"]
    assert list(first.dataframe.data.iloc[-2:, 0]) == ["D Count", "People off"]

    payload["people"]["items"].append({"id": "n2"})
    payload["shiftTypes"] = {"items": [{"id": "N"}], "groups": [{"id": "WORK", "members": ["N"]}]}
    payload["dates"]["groups"] = [{"id": "FREEDAY", "members": ["2025-01-05"]}]
    second = schedule(yaml.safe_dump(payload).encode(), prettify=True)
    output = BytesIO()
    exporter.export_to_excel(second.dataframe, output, second.cell_export_info)
    workbook = load_workbook(output)
    sheet = workbook.worksheets[0]

    assert [cell.value for cell in sheet[2]][-7:] == [
        "Custom off total",
        "OFF (Total)",
        "OFF (FREEDAY)",
        "OFF (Weekday)",
        "OFF (Weekend)",
        "N Count",
        "WORK Count",
    ]
    labels = [sheet.cell(row, 1).value for row in range(1, sheet.max_row + 1)]
    footer = labels.index("People off") + 1
    assert labels[footer - 3 : footer] == ["N Count", "WORK Count", "People off"]
    assert sheet.cell(footer, 2).value == "=COUNTBLANK(B3:B4)"
    assert sheet["B3"].fill.fgColor.rgb == "FFEDE9FE"
    assert sheet["C1"].fill.fgColor.rgb == "FFDCFCE7"
    assert sheet["C3"].fill.fgColor.rgb == "FFDCFCE7"


def test_prettify_off_request_markings_and_workday_freeday_headers():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-03
  groups:
    - id: WORKDAY
      members: [2025-01-02, 2025-01-03]
    - id: FREEDAY
      members: [2025-01-01]
people:
  items:
    - id: n1
      history: [D]
    - id: n2
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["2025-01-01"]
    shiftType: [D]
    weight: 0
  - type: shift request
    person: n1
    date: ["2025-01-01"]
    shiftType: [OFF]
    weight: -5
export:
  formatting:
    - type: cell
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL, OFF]
      when:
        - type: shiftRequest
          requestShape: [person-item-to-date-item]
          weightRange: [-.inf, .inf]
      bold: true
  extraColumns:
    - type: count
      header: OFF (WORKDAY)
      countDisplayValues: [""]
      countDates: [WORKDAY]
    - type: count
      header: OFF (FREEDAY)
      countDisplayValues: [""]
      countDates: [FREEDAY]
  extraRows:
    - type: count
      header: OFF Count
      countDisplayValues: [""]
      countPeople: [ALL]
"""
    styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)
    df = styled_df.data

    # Markings and the review ignore the weight-0 shift request and describe the OFF request.
    assert cell_export_info["styles"] == {(3, 3): {"bold": True}}
    assert [entry["requested"] for entry in cell_export_info["request_review"]] == ["OFF"]

    # History fallback branch for person without history.
    assert df.iloc[3, 1] == ""

    # Workday/freeday summary headers should be present when both groups are found.
    headers = list(df.iloc[1, :])
    assert "OFF (WORKDAY)" in headers
    assert "OFF (FREEDAY)" in headers
    # Markings leave the roster text unchanged, so the unmet request of n1 still counts as OFF.
    assert df.iloc[7, 0] == "OFF Count"
    assert df.iloc[7, 2] == 2


def test_export_extra_column_counts_shift_type_coefficient_scores():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-02
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
    - id: A
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
    date: 2025-01-01
  - type: shift type requirement
    shiftType: A
    requiredNumPeople: 1
    date: 2025-01-02
export:
  extraColumns:
    - type: count
      header: Weighted Score
      countDisplayValues: [D, A]
      countDisplayValueCoefficients:
        - [D, 2]
        - [A, 3]
      countDates: [ALL]
"""
    styled_df, _solution, _score, _status, cell_export_info = schedule(yaml_content, prettify=True)
    df = styled_df.data

    assert df.iloc[1, 4] == "Weighted Score"
    assert df.iloc[2, 4] == 5

    output = BytesIO()
    exporter.export_to_excel(styled_df, output, cell_export_info)
    workbook = load_workbook(output)
    assert workbook.active.cell(row=3, column=5).data_type == "f"


def test_export_extra_column_defaults_to_one_and_scores_off_coefficients():
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-01
    endDate: 2025-01-02
people:
  items:
    - id: n1
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 1
    date: 2025-01-01
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
    date: 2025-01-02
export:
  extraColumns:
    - type: count
      header: Default Count
      countDisplayValues: [D, ""]
      countDates: [ALL]
    - type: count
      header: Weighted Count
      countDisplayValues: [D, ""]
      countDisplayValueCoefficients:
        - [D, 2]
        - ["", 4]
      countDates: [ALL]
"""
    styled_df, _solution, _score, _status, _cell_export_info = schedule(yaml_content, prettify=True)
    df = styled_df.data

    assert df.iloc[2, 4] == 2
    assert df.iloc[2, 5] == 6


def test_build_custom_export_style_info_ignores_out_of_bounds_targets():
    row_rule = SimpleNamespace(
        type="row",
        people=["n1"],
        backgroundColor="#22c55e",
        bottomBorderColor=None,
        rightBorderColor=None,
        fontColor=None,
    )
    compiled_rule = SimpleNamespace(rule=row_rule, people=(0,), dates=(), shift_types=())
    ctx = SimpleNamespace(compiled_schedule_spec=SimpleNamespace(export=SimpleNamespace(formatting=[compiled_rule])))

    # n_rows=0 forces set_style to hit out-of-bounds guard and skip writes.
    style_map, conditional_styles = exporter._build_custom_export_style_info(
        ctx,
        n_rows=0,
        n_cols=1,
        layout=exporter.ScheduleSheetLayout(1, 1, 2),
        first_date_col=1,
        person_id_cols=(0,),
        history_cols=(),
        shift_display={},
        request_matches={},
    )
    assert style_map == {}
    assert conditional_styles == []


def test_dataframe_generation_supports_multiple_assigned_shift_types():
    class DummySolver:
        def get_value(self, var):
            return 1 if var in {"v_d", "v_e"} else 0

        def get_objective_value(self):
            return 0

    date = SimpleNamespace(
        year=2025,
        month=1,
        day=1,
        weekday=lambda: 2,
        strftime=lambda fmt: "Wed" if fmt == "%a" else "1",
    )
    scenario = SimpleNamespace(
        appVersion=None,
        shiftTypes=SimpleNamespace(
            items=[SimpleNamespace(id="D"), SimpleNamespace(id="E")],
            groups=[],
        ),
        people=SimpleNamespace(items=[SimpleNamespace(id="n1", history=None)]),
        preferences=[],
    )
    ctx = SimpleNamespace(
        scenario=scenario,
        compiled_schedule_spec=SimpleNamespace(
            dates=(date,),
            export=SimpleNamespace(formatting=(), extra_columns=(), extra_rows=(), default_shift_display={}),
        ),
        n_days=1,
        n_shift_types=2,
        n_people=1,
        shifts={(0, 0, 0): "v_d", (0, 1, 0): "v_e"},
        offs={(0, 0): "v_off"},
        solver=DummySolver(),
        solver_status="OPTIMAL",
    )

    df, info = exporter.get_people_versus_date_dataframe(ctx, prettify=False)
    assert df.iloc[2, 1] == "D, E"
    assert info["styles"] == {}


@pytest.mark.parametrize(
    ("export", "has_styles", "has_columns", "has_rows"),
    [
        ({}, True, True, True),
        ({"formatting": [], "extraRows": []}, False, True, False),
        ({"extraColumns": []}, True, False, True),
    ],
)
def test_omitted_export_lists_use_defaults_and_empty_lists_disable_them(export, has_styles, has_columns, has_rows):
    yaml_content = b"""
apiVersion: alpha
dates:
  range:
    startDate: 2025-01-03
    endDate: 2025-01-05
  groups:
    - id: WORKDAY
      members: [2025-01-03]
    - id: FREEDAY
      members: [2025-01-05]
people:
  items:
    - id: n1
      history: [D]
shiftTypes:
  items:
    - id: D
preferences:
  - type: at most one shift per day
  - type: shift type requirement
    shiftType: D
    requiredNumPeople: 0
  - type: shift request
    person: n1
    date: ["2025-01-03"]
    shiftType: [OFF]
    weight: -5
"""
    yaml_content += yaml.safe_dump({"export": export}).encode()
    styled_df, _solution, _score, _status, info = schedule(yaml_content, prettify=True)
    assert "text-align: center" in styled_df.to_html()
    assert any("backgroundColor" in style for style in info["styles"].values()) == has_styles
    assert ("OFF (Total)" in styled_df.data.iloc[1].tolist()) == has_columns
    assert ("D Count" in styled_df.data.iloc[:, 0].tolist()) == has_rows


@pytest.fixture
def month_workbook(tmp_path):
    payload = yaml.safe_load("""
apiVersion: alpha
dates:
  range: {startDate: 2025-12-01, endDate: 2025-12-31}
people:
  items: [{id: 林小華楊, history: [D, D, D, D, D]}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
  - {type: shift type requirement, shiftType: D, date: ["01", "02", "31"], requiredNumPeople: 1}
  - {type: shift type requirement, shiftType: D, date: "03~30", requiredNumPeople: 0}
  - {type: shift request, person: 林小華楊, date: "01", shiftType: "OFF", weight: 5}
  - {type: shift request, person: 林小華楊, date: "02", shiftType: D, weight: 123456789012}
""")
    payload["export"] = {
        # Keep a long single-cell history in this print-fit regression.
        "columns": [
            {"type": "person id"},
            {"type": "freeze"},
            {"type": "history", "displayFormat": "comma-separated"},
            {"type": "dates"},
            {"type": "empty"},
            {"type": "default counts"},
        ],
        "extraRows": [
            {
                "type": "count",
                "header": "A long summary label below the roster",
                "countDisplayValues": ["D"],
                "countPeople": ["ALL"],
            }
        ],
        "formatting": [
            {"type": "defaults"},
            {
                "type": "cell",
                "people": ["ALL"],
                "dates": ["01"],
                "shiftTypes": ["OFF"],
                "backgroundColor": "#fee2e2",
                "when": [{"type": "shiftRequest", "status": "unmet"}],
            },
        ],
    }
    result = schedule(yaml.safe_dump(payload, allow_unicode=True).encode(), prettify=True)
    path = tmp_path / "month.xlsx"
    with path.open("wb") as output:
        exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    return path


def test_schedule_print_area_excludes_summary_columns(month_workbook):
    workbook = load_workbook(month_workbook)
    sheet = workbook.worksheets[0]

    assert sheet["AG1"].value == 31
    assert sheet["AI2"].value == "OFF (Total)"
    footer = [sheet.cell(row, 1).value for row in range(1, sheet.max_row + 1)].index(
        "A long summary label below the roster"
    ) + 1
    assert sheet.print_area.endswith(f"!$A$1:$AG${footer}")
    # The key of shift request markings stays below the footer, outside the print area.
    assert [sheet.cell(row, 1).value for row in range(footer + 1, sheet.max_row + 1)] == [
        None,
        "Unmet personal request",
        "Unmet critical personal request",
        "Unmet shift request",
    ]
    assert sheet.print_title_rows == "$1:$2"
    assert sheet.page_setup.paperSize == int(sheet.PAPERSIZE_A4)
    assert sheet.page_setup.orientation == "landscape"
    assert sheet.sheet_properties.pageSetUpPr.fitToPage
    assert sheet.page_setup.fitToWidth == 1
    assert sheet.page_setup.fitToHeight == 0
    margins = sheet.page_margins
    assert (margins.left, margins.right, margins.top, margins.bottom) == pytest.approx((5 / 25.4,) * 4)
    for col in range(1, 34):
        assert sheet.cell(1, col).border.top.color.rgb == "FF000000"
        assert sheet.cell(footer, col).border.bottom.color.rgb == "FF000000"
    for row in range(1, footer + 1):
        assert sheet.cell(row, 1).border.left.color.rgb == "FF000000"
        assert sheet.cell(row, 33).border.right.color.rgb == "FF000000"
    assert getattr(sheet["AI1"].border.top, "style", None) is None
    assert sheet["B3"].value == "D,D,D,D,D"
    assert sheet.column_dimensions["A"].width == 42
    assert {sheet.column_dimensions[get_column_letter(col)].width for col in range(3, 34)} == {4.5}
    assert sheet["A7"].value == "A long summary label below the roster"
    for row in sheet.iter_rows(max_row=footer, max_col=33):
        for cell in row:
            assert not cell.alignment.wrap_text
            assert not cell.alignment.indent
            if cell.value is not None:
                assert cell.alignment.shrink_to_fit
    assert all(row.height is None for row in sheet.row_dimensions.values())
    assert sheet["C3"].value == "D"
    assert sheet["C4"].value == 123456789012
    assert sheet["C3"].hyperlink is None
    assert workbook["Request Review"]["A2"].hyperlink.target == "#'Schedule'!C3"


def test_compact_date_width_fits_the_longest_date_across_a_year_boundary():
    spec = b"""
apiVersion: alpha
dates:
  range: {startDate: 2025-12-31, endDate: 2026-01-01}
people:
  items: [{id: P1}]
shiftTypes:
  items: [{id: D}]
preferences:
  - {type: at most one shift per day}
export:
  template: nurse-ward-compact
  columns: [{type: person id}, {type: empty}, {type: dates}]
  rows: [{type: header}, {type: people}]
"""
    result = schedule(spec, prettify=True)
    output = BytesIO()
    exporter.export_to_excel(result.dataframe, output, result.cell_export_info)
    sheet = load_workbook(output).active
    assert [sheet["C1"].value, sheet["D1"].value] == ["2025/12/31", "2026/1/1"]
    assert sheet.column_dimensions["C"].width == sheet.column_dimensions["D"].width == 10.5
    assert sheet.column_dimensions["A"].width == 4
    assert sheet.column_dimensions["B"].width == 2


def test_schedule_month_prints_on_one_a4_page_wide(month_workbook):
    soffice = shutil.which("soffice")
    if not soffice or not shutil.which("pdfinfo") or not shutil.which("pdftotext"):
        pytest.skip("requires LibreOffice Calc and Poppler")

    # Render only the first worksheet, keeping its workbook print settings.
    workbook = load_workbook(month_workbook)
    for sheet in workbook.worksheets[1:]:
        workbook.remove(sheet)
    workbook.save(month_workbook)
    profile = month_workbook.parent / "lo-profile"
    rendered = subprocess.run(
        [
            soffice,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--convert-to",
            "pdf",
            "--outdir",
            str(month_workbook.parent),
            str(month_workbook),
        ],
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        env=_soffice_env(),
    )
    pdf = month_workbook.with_suffix(".pdf")
    assert rendered.returncode == 0 and pdf.is_file(), rendered.stderr
    metadata = subprocess.check_output(["pdfinfo", "-enc", "UTF-8", str(pdf)], encoding="utf-8", timeout=10)
    assert re.search(r"^Pages:\s+1$", metadata, re.MULTILINE)
    assert re.search(r"^Page size:.*\(A4\)", metadata, re.MULTILINE)
    page = subprocess.check_output(
        ["pdftotext", "-enc", "UTF-8", "-layout", str(pdf), "-"], encoding="utf-8", timeout=10
    )
    assert "林小華楊" in page
    assert "D,D,D,D,D" in page
    assert re.search(r"\b1\s+2\s+3.*\b30\s+31\b", page)
    # Require every annotation fragment to stay in the first date column. The
    # second date also contains an assignment, so overflow would overlap it.
    box = subprocess.check_output(["pdftotext", "-enc", "UTF-8", "-bbox", str(pdf), "-"], encoding="utf-8", timeout=10)
    words = ElementTree.fromstring(box).findall(".//{*}word")
    first = next(word for word in words if word.text == "1")
    second = next(word for word in words if word.text == "2")
    weekday = next(word for word in words if word.text == "Mon")
    score = next(word for word in words if word.text == "Score")
    column_width = float(second.attrib["xMin"]) - float(first.attrib["xMin"])
    center = (float(first.attrib["xMin"]) + float(first.attrib["xMax"])) / 2
    line_fragments = [
        word
        for word in words
        if center - column_width / 2 <= float(word.attrib["xMin"])
        and float(word.attrib["xMax"]) <= center + column_width / 2
        and float(weekday.attrib["yMax"]) <= float(word.attrib["yMin"]) < float(score.attrib["yMin"])
    ]
    line_fragments.sort(key=lambda word: (float(word.attrib["yMin"]), float(word.attrib["xMin"])))
    assert "".join(word.text or "" for word in line_fragments) == "D"
    assert len({word.attrib["yMin"] for word in line_fragments}) == 1
    name = next(word for word in words if word.text == "林小華楊")
    assert float(name.attrib["yMax"]) - float(name.attrib["yMin"]) >= 8
    assert "123456789012" in page
    assert "OFF (Total)" not in page
    assert "Shift request" not in page


def _single_day_spec(person_id: str, request_dates: str) -> bytes:
    return (
        "apiVersion: alpha\n"
        "dates:\n"
        "  range:\n"
        "    startDate: '2026-10-01'\n"
        "    endDate: '2026-10-01'\n"
        "people:\n"
        "  items:\n"
        f'    - id: "{person_id}"\n'
        "shiftTypes:\n"
        "  items:\n"
        "    - id: D\n"
        "preferences:\n"
        "  - type: at most one shift per day\n"
        "  - type: shift request\n"
        f'    person: ["{person_id}"]\n'
        "    date: ['01']\n"
        "    shiftType: [OFF]\n"
        "    weight: .inf\n"
        "  - type: shift request\n"
        f'    person: ["{person_id}"]\n'
        f"    date: {request_dates}\n"
        "    shiftType: [D]\n"
        "    weight: 5\n"
    ).encode()


def test_exporter_lists_a_repeated_request_date_once():
    # The objective counts the request once, so the review must list it once.
    res = schedule(_single_day_spec("P1", "['01', '01']"), solver="ortools/cp-sat", prettify=True)
    assert [(entry["requested"], entry["weight"]) for entry in res.cell_export_info["request_review"]] == [
        ("OFF", math.inf),
        ("D", 5),
    ]


@pytest.mark.parametrize("prettify", [True, False], ids=["styled", "plain"])
def test_exporter_removes_control_characters_that_worksheets_reject(prettify):
    from nurse_scheduling.exporter import export_to_excel

    res = schedule(_single_day_spec("P1", "['01']"), solver="ortools/cp-sat", prettify=prettify)
    # Display values and request descriptions put user-written text in the schedule and review.
    dataframe = res.dataframe.data if prettify else res.dataframe
    dataframe.iloc[2, 1] = "Bell\x07 label"
    if prettify:
        res.cell_export_info["request_review"][0]["description"] = "Bell\x07 description"
    out = BytesIO()
    export_to_excel(res.dataframe, out, res.cell_export_info)
    wb = load_workbook(BytesIO(out.getvalue()))
    try:
        assert wb.active["B3"].value == "Bell label"
        if prettify:
            assert wb["Request Review"]["D2"].value == "Bell description"
    finally:
        wb.close()
