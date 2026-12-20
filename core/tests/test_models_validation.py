"""Validation-focused tests for Pydantic scheduling models."""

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

import copy
import datetime
import os
import pickle
import sys

import pytest
from pydantic import ValidationError

# Add the project root to the Python path so imports work when running directly.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from nurse_scheduling.context import Context
from nurse_scheduling.models import (
    CompiledExportExtraRow,
    CompiledShiftTypeRequirements,
    ExportDateFormattingRule,
    ExportPersonFormattingRule,
    ScheduleSpec,
)


def _base_payload() -> dict:
    return {
        "apiVersion": "alpha",
        "dates": {"range": {"startDate": datetime.date(2025, 1, 1), "endDate": datetime.date(2025, 1, 1)}},
        "people": {"items": [{"id": "n1"}]},
        "shiftTypes": {"items": [{"id": "D"}]},
        "preferences": [
            {"type": "at most one shift per day"},
            {"type": "shift type requirement", "shiftType": "D", "requiredNumPeople": 1},
        ],
    }


def test_model_compiles_reusable_schedule_indices_for_runtime_phases():
    payload = _base_payload()
    payload["dates"] = {
        "range": {"startDate": "2025-01-01", "endDate": "2025-01-03"},
        "groups": [
            {"id": "firstTwo", "members": ["2025-01-01", "2025-01-02"]},
            {"id": "allThree", "members": ["firstTwo", "2025-01-03"]},
        ],
    }
    payload["people"] = {
        "items": [{"id": "n1", "history": ["OFF", "E"]}, {"id": "n2"}],
        "groups": [
            {"id": "team", "members": ["n1"]},
            {"id": "allPeople", "members": ["team", "n2"]},
        ],
    }
    payload["shiftTypes"] = {
        "items": [{"id": "D"}, {"id": "E"}],
        "groups": [
            {"id": "day", "members": ["D"]},
            {"id": "work", "members": ["day", "E"]},
        ],
    }
    payload["preferences"][1].update(
        shiftType="work",
        date="allThree",
        qualifiedPeople="allPeople",
    )
    payload["export"] = {
        "formatting": [{"type": "row", "people": ["allPeople"], "backgroundColor": "#ffffff"}],
        "extraColumns": [
            {
                "type": "count",
                "header": "Work",
                "countShiftTypes": ["work"],
                "countDates": ["firstTwo"],
            }
        ],
    }

    data = ScheduleSpec.model_validate(payload)
    compiled = data.compiled_schedule_spec
    requirement = compiled.preferences[1]

    assert compiled.map_sid_s["work"] == (0, 1)
    assert compiled.map_pid_p["allPeople"] == (0, 1)
    assert compiled.map_did_d["allThree"] == (0, 1, 2)
    assert compiled.histories == ((-1, 1), None)
    assert isinstance(requirement, CompiledShiftTypeRequirements)
    assert requirement.shift_type_groups == ((0, 1),)
    assert requirement.dates == (0, 1, 2)
    assert requirement.qualified_people == (0, 1)
    assert compiled.export.formatting[0].people == (0, 1)
    assert compiled.export.columns[-1].dates == (0, 1)

    ctx = Context.from_validated(data)

    assert ctx.scenario is data
    assert ctx.compiled_schedule_spec is compiled
    assert ctx.n_days == len(compiled.dates)
    assert ctx.n_shift_types == len(data.shiftTypes.items)
    assert ctx.n_people == len(data.people.items)
    assert data.dates.items == []
    assert "compiled_schedule_spec" not in data.model_dump()
    copied = data.model_copy(deep=True)
    assert copied.compiled_schedule_spec is compiled
    with pytest.raises(TypeError, match="does not support item assignment"):
        compiled.map_sid_s["work"] = (0,)


def test_omitted_export_matches_explicit_defaults_without_materializing_rules():
    payload = _base_payload()
    omitted = ScheduleSpec.model_validate(payload)
    defaults = [{"type": "defaults"}]
    payload["export"] = {"formatting": defaults, "extraColumns": defaults, "extraRows": defaults}
    explicit = ScheduleSpec.model_validate(payload)

    assert "export" not in omitted.model_dump(exclude_unset=True)
    assert explicit.model_dump(exclude_unset=True)["export"] == payload["export"]
    assert omitted.compiled_schedule_spec.export == explicit.compiled_schedule_spec.export
    first_count = explicit.compiled_schedule_spec.export.rows[5]
    assert isinstance(first_count, CompiledExportExtraRow)
    assert first_count.rule.header == "D Count"


@pytest.mark.parametrize(
    "layout",
    [
        {"rows": []},
        {"rows": [{"type": "people"}]},
        {"rows": [{"type": "header"}, {"type": "header"}, {"type": "people"}]},
        {"rows": [{"type": "defaults"}, {"type": "people"}]},
        {"rows": [{"type": "defaults"}, {"type": "header"}]},
        {"rows": [{"type": "header"}, {"type": "people"}, {"type": "legends"}, {"type": "legends"}]},
        {"rows": [{"type": "defaults"}, {"type": "default counts"}]},
        {"rows": [{"type": "defaults"}, {"type": "optimization results"}, {"type": "optimization results"}]},
        {"rows": [{"type": "header"}, {"type": "people"}, {"type": "freeze"}, {"type": "freeze"}]},
        {"rows": [{"type": "header"}, {"type": "people"}], "extraRows": []},
    ],
)
def test_export_rejects_ambiguous_row_layouts(layout):
    with pytest.raises(ValidationError, match="rows"):
        ScheduleSpec.model_validate({**_base_payload(), "export": layout})


@pytest.mark.parametrize("template", ["standard", "nurse-ward-compact"])
def test_explicit_optimization_results_replaces_the_default_block(template):
    rows = [{"type": "defaults"}, {"type": "optimization results"}]
    result = ScheduleSpec.model_validate({**_base_payload(), "export": {"template": template, "rows": rows}})
    types = [getattr(row, "type", None) for row in result.compiled_schedule_spec.export.rows]
    assert types.count("optimization results") == 1
    assert types[-1] == "optimization results"


@pytest.mark.parametrize("section", ["columns", "leadingColumns"])
def test_export_rejects_a_freeze_column_description(section):
    columns = [{"type": "freeze", "description": "Keep IDs visible"}]
    if section == "columns":
        columns.append({"type": "dates"})
    with pytest.raises(ValidationError, match="description"):
        ScheduleSpec.model_validate({**_base_payload(), "export": {section: columns}})


def test_export_expands_default_rows_in_place():
    payload = _base_payload()
    count = {"type": "count", "header": "Custom", "countPeople": ["ALL"], "countDisplayValues": ["D"]}
    rows = [count, {"type": "defaults"}]
    result = ScheduleSpec.model_validate({**payload, "export": {"rows": rows}})
    assert result.model_dump(exclude_unset=True)["export"] == {"rows": rows}
    assert [
        row.rule.header if isinstance(row, CompiledExportExtraRow) else row.type
        for row in result.compiled_schedule_spec.export.rows
    ] == [
        "Custom",
        "header",
        "freeze",
        "people",
        "optimization results",
        "empty",
        "D Count",
        "empty",
        "legends",
    ]


def _compiled_row_names(spec: ScheduleSpec) -> list[str]:
    return [
        row.rule.header if isinstance(row, CompiledExportExtraRow) else row.type
        for row in spec.compiled_schedule_spec.export.rows
    ]


def test_compact_default_counts_add_senior_rows_only_with_a_role_column():
    payload = _base_payload()
    payload["people"] = {"items": [{"id": "n1"}], "groups": [{"id": "Senior Nurses", "members": ["n1"]}]}
    payload["export"] = {"template": "nurse-ward-compact"}
    spec = ScheduleSpec.model_validate(payload)
    assert _compiled_row_names(spec) == [
        "header",
        "freeze",
        "people",
        "empty",
        "D Count",
        "empty",
        "Senior D",
        "empty",
        "legends",
    ]
    senior = spec.compiled_schedule_spec.export.rows[6]
    assert isinstance(senior, CompiledExportExtraRow)
    assert senior.rule.countColumnValues.model_dump() == {"header": "Role", "values": ["Senior"]}

    payload["export"]["columns"] = [{"type": "person id"}, {"type": "dates"}, {"type": "default counts"}]
    assert "Senior D" not in _compiled_row_names(ScheduleSpec.model_validate(payload))


_ROLE_COLUMN = {"type": "people display", "header": "Role", "peopleDisplay": [{"people": ["ALL"], "displayValue": "A"}]}


@pytest.mark.parametrize(
    ("columns", "condition", "message"),
    [
        ([{"type": "defaults"}], {"header": "Role", "values": ["A"]}, "no People Display column has this header"),
        ([_ROLE_COLUMN, _ROLE_COLUMN, {"type": "defaults"}], {"header": "Role", "values": ["A"]}, "2 People Display"),
        ([_ROLE_COLUMN, {"type": "defaults"}], {"header": " ", "values": ["A"]}, "Name the People Display column"),
        ([_ROLE_COLUMN, {"type": "defaults"}], {"header": "Role", "values": []}, "at least 1 item"),
        ([_ROLE_COLUMN, {"type": "defaults"}], {"header": "Role", "values": [" "]}, "nonblank"),
    ],
)
def test_export_rejects_a_count_row_without_one_matched_column(columns, condition, message):
    row = {
        "type": "count",
        "header": "Senior D",
        "countPeople": ["ALL"],
        "countDisplayValues": ["D"],
        "countColumnValues": condition,
    }
    payload = {**_base_payload(), "export": {"columns": columns, "rows": [{"type": "defaults"}, row]}}
    with pytest.raises(ValidationError, match=message):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize("section", ["formatting", "extraColumns", "extraRows"])
def test_export_rejects_duplicate_defaults_entries(section):
    payload = _base_payload()
    payload["export"] = {section: [{"type": "defaults"}, {"type": "defaults"}]}
    with pytest.raises(ValidationError, match="only one defaults entry"):
        ScheduleSpec.model_validate(payload)


def test_compiled_schedule_spec_supports_pickle_and_context_deepcopy():
    data = ScheduleSpec.model_validate(_base_payload())
    compiled = data.compiled_schedule_spec

    restored = pickle.loads(pickle.dumps(data))
    assert restored.model_dump() == data.model_dump()
    assert restored.compiled_schedule_spec == compiled
    with pytest.raises(TypeError, match="does not support item assignment"):
        restored.compiled_schedule_spec.map_sid_s["D"] = (1,)

    ctx = Context.from_validated(data)
    deepcopied_ctx = copy.deepcopy(ctx)
    assert deepcopied_ctx.compiled_schedule_spec is compiled
    assert deepcopied_ctx.scenario is not data
    assert deepcopied_ctx.scenario.model_dump() == data.model_dump()
    assert deepcopied_ctx.scenario.compiled_schedule_spec is compiled


def test_model_requires_at_most_one_shift_preference():
    payload = _base_payload()
    payload["preferences"] = [payload["preferences"][1]]

    with pytest.raises(ValueError, match="Missing required preferences"):
        ScheduleSpec.model_validate(payload)


def test_model_accepts_nested_shift_type_requirement_groups():
    payload = _base_payload()
    payload["shiftTypes"]["items"] = [{"id": "D"}, {"id": "E"}]
    payload["preferences"][1]["shiftType"] = [["D", "E"]]
    payload["preferences"][1]["shiftTypeCoefficients"] = [["D", 2]]

    data = ScheduleSpec.model_validate(payload)

    assert data.preferences[1].shiftType == [["D", "E"]]
    assert data.preferences[1].shiftTypeCoefficients == [("D", 2)]


def test_model_rejects_off_requirement_with_zero_shift_guidance():
    payload = _base_payload()
    payload["preferences"][1]["shiftType"] = "OFF"

    with pytest.raises(ValueError, match="To specify a zero-shift day, define an ALL shift type"):
        ScheduleSpec.model_validate(payload)


def test_model_accepts_zero_float_weight():
    payload = _base_payload()
    payload["preferences"].append(
        {"type": "shift request", "person": "n1", "date": "2025-01-01", "shiftType": "D", "weight": 0}
    )

    data = ScheduleSpec.model_validate(payload)

    assert data.preferences[2].weight == 0


def test_model_rejects_invalid_date_range():
    payload = _base_payload()
    payload["dates"]["range"]["startDate"] = datetime.date(2025, 1, 2)
    payload["dates"]["range"]["endDate"] = datetime.date(2025, 1, 1)

    with pytest.raises(ValueError, match="enddate must be after or equal to startdate"):
        ScheduleSpec.model_validate(payload)


def test_model_rejects_duplicate_or_reserved_shift_type_ids():
    payload = _base_payload()
    payload["shiftTypes"]["items"] = [{"id": "D"}, {"id": "D"}]
    with pytest.raises(ValueError, match="Duplicated shift type ID: 'D'"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["shiftTypes"]["items"] = [{"id": "ALL"}]
    payload["preferences"][1]["shiftType"] = "ALL"
    with pytest.raises(ValueError, match="Shift type ID 'ALL' cannot be one of the reserved values"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["shiftTypes"]["groups"] = [{"id": "D", "members": ["D"]}]
    with pytest.raises(ValueError, match="Duplicated shift type group .*'D'"):
        ScheduleSpec.model_validate(payload)


def test_model_rejects_duplicate_or_reserved_people_ids():
    payload = _base_payload()
    payload["people"]["items"] = [{"id": "n1"}, {"id": "n1"}]
    with pytest.raises(ValueError, match="Duplicated person ID: 'n1'"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["people"]["items"] = [{"id": "ALL"}]
    with pytest.raises(ValueError, match="Person ID 'ALL' cannot be one of the reserved values"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["people"]["groups"] = [{"id": "n1", "members": ["n1"]}]
    with pytest.raises(ValueError, match="Duplicated people group .*'n1'"):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize("container", ["people", "shiftTypes"])
def test_model_rejects_ids_that_collide_after_yaml_quoting(container):
    payload = _base_payload()
    payload[container]["items"] = [{"id": 7}, {"id": "7"}]

    with pytest.raises(ValueError, match="Duplicated"):
        ScheduleSpec.model_validate(payload)


def test_model_rejects_invalid_dates_items_and_group_ids():
    payload = _base_payload()
    payload["dates"]["items"] = [datetime.date(2025, 1, 1)]
    with pytest.raises(ValueError, match="dates.items is not allowed"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["dates"]["groups"] = [{"id": "g1", "members": ["2025-01-01"]}, {"id": "g1", "members": ["2025-01-01"]}]
    with pytest.raises(ValueError, match="Duplicated date group ID: 'g1'"):
        ScheduleSpec.model_validate(payload)

    payload = _base_payload()
    payload["dates"]["groups"] = [{"id": "WEEKDAY", "members": ["2025-01-01"]}]
    with pytest.raises(ValueError, match="Date group ID 'WEEKDAY' cannot be one of the reserved values"):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize("group_id", ["3", "03", "01-03", "2025-01-03", "3~4", "01-03~01-04", "３~４"])
def test_model_rejects_date_shaped_group_ids(group_id):
    payload = _base_payload()
    payload["dates"]["groups"] = [{"id": group_id, "members": ["2025-01-01"]}]
    with pytest.raises(ValueError, match="Date group ID .* cannot look like a date or date range expression"):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize("field_name", ["people1", "people2", "shiftTypes"])
def test_model_rejects_scalar_shift_affinity_selections(field_name):
    payload = _base_payload()
    affinity = {
        "type": "shift affinity",
        "date": "ALL",
        "people1": ["n1"],
        "people2": ["n1"],
        "shiftTypes": ["D"],
    }
    affinity[field_name] = affinity[field_name][0]
    payload["preferences"].append(affinity)

    with pytest.raises(ValidationError) as exc_info:
        ScheduleSpec.model_validate(payload)

    assert any(
        error["loc"][-2:] == ("ShiftAffinityPreference", field_name) and error["msg"] == "Input should be a valid list"
        for error in exc_info.value.errors(include_url=False)
    )


def test_model_rejects_nested_history_with_field_path():
    payload = _base_payload()
    payload["people"]["items"][0]["history"] = [["D"]]

    with pytest.raises(ValidationError) as exc_info:
        ScheduleSpec.model_validate(payload)

    assert any(
        error["loc"] == ("people", "items", 0, "history", 0) and error["msg"] == "Input should be a valid string"
        for error in exc_info.value.errors(include_url=False)
    )


def test_model_rejects_scalar_succession_pattern_with_field_path():
    payload = _base_payload()
    payload["preferences"].append(
        {
            "type": "shift type successions",
            "person": "n1",
            "pattern": "D",
        }
    )

    with pytest.raises(ValidationError) as exc_info:
        ScheduleSpec.model_validate(payload)

    assert any(
        error["loc"][-2:] == ("ShiftTypeSuccessionsPreference", "pattern")
        and error["msg"] == "Input should be a valid list"
        for error in exc_info.value.errors(include_url=False)
    )


@pytest.mark.parametrize(
    ("mutate", "message"),
    [
        (lambda payload: payload.update(apiVersion="future"), "Unsupported API version"),
        (lambda payload: payload.update(country="US"), "country"),
        (
            lambda payload: payload["people"].update(groups=[{"id": "g", "members": ["missing"]}]),
            "Unknown person ID: missing",
        ),
        (
            lambda payload: payload["preferences"].append(
                {
                    "type": "shift count",
                    "person": "n1",
                    "countDates": "ALL",
                    "countShiftTypes": "D",
                    "expression": "arbitrary",
                    "target": 1,
                }
            ),
            "Unsupported expression",
        ),
    ],
)
def test_model_rejects_unsupported_backend_semantics(mutate, message):
    payload = _base_payload()
    mutate(payload)

    with pytest.raises(ValueError, match=message):
        ScheduleSpec.model_validate(payload)


def _weight_range_payload(weight_range: list[int | float]) -> dict:
    payload = _base_payload()
    payload["export"] = {
        "formatting": [
            {
                "type": "cell",
                "people": ["ALL"],
                "dates": ["ALL"],
                "shiftTypes": ["ALL"],
                "backgroundColor": "#ffffff",
                "when": [{"type": "shiftRequest", "weightRange": weight_range}],
            }
        ]
    }
    return payload


def _request_rule(**fields) -> dict:
    return {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "shiftTypes": ["ALL"], **fields}


@pytest.mark.parametrize(
    "legacy_rule",
    [
        _request_rule(appendText=" [{shiftType}]"),
        _request_rule(bold=True, note={"text": "Requested: {shiftType}"}),
        _request_rule(fontColor="#c00000", when={"preference": {"types": ["shift request"], "satisfied": False}}),
        _request_rule(fontColor="#c00000", when={"shiftRequest": {"status": "unmet"}}),
    ],
    ids=["appendText", "note", "when.preference", "when.shiftRequest"],
)
def test_export_layout_uses_defaults_when_any_style_is_retired(legacy_rule):
    payload = _base_payload()
    current_rule = _request_rule(bold=True, when=[{"type": "shiftRequest", "status": "unmet"}])
    count = {"type": "count", "header": "Days", "countDates": ["ALL"], "countShiftTypes": ["D"]}
    payload["export"] = {
        "template": "nurse-ward-compact",
        "formatting": [current_rule, legacy_rule],
        "extraColumns": [count],
        "extraRows": [],
    }
    spec = ScheduleSpec.model_validate(payload)
    assert spec.export == ScheduleSpec.model_validate(_base_payload()).export
    assert spec.people.items[0].id == payload["people"]["items"][0]["id"]
    assert payload["export"]["formatting"][1] == legacy_rule


def test_export_layout_keeps_current_request_condition_lists():
    rule = _request_rule(bold=True, when=[{"type": "shiftRequest"}])
    payload = _base_payload()
    payload["export"] = {"formatting": [rule]}
    spec = ScheduleSpec.model_validate(payload)
    assert spec.model_dump(exclude_unset=True)["export"]["formatting"] == [rule]


@pytest.mark.parametrize("field", ["labels", "requestShape"])
def test_shift_request_conditions_reject_empty_filter_lists(field):
    # An omitted filter matches any request, so an empty list would be a second, opposite spelling.
    payload = _base_payload()
    payload["export"] = {"formatting": [_request_rule(bold=True, when=[{"type": "shiftRequest", field: []}])]}
    with pytest.raises(ValidationError, match="at least 1 item"):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"bottomBorderColor": "#000000", "fontColor": "#c00000"}, "supports only"),
        ({}, "needs backgroundColor, fontColor, bold, underline, borderColor, patternColor or alert"),
    ],
)
def test_shift_request_status_rules_allow_only_conditional_styles(fields, message):
    payload = _base_payload()
    payload["export"] = {"formatting": [_request_rule(when=[{"type": "shiftRequest", "status": "unmet"}], **fields)]}
    with pytest.raises(ValidationError, match=message):
        ScheduleSpec.model_validate(payload)


def test_shift_request_rules_accept_bold_and_status_styles():
    payload = _base_payload()
    payload["export"] = {
        "formatting": [
            _request_rule(bold=True, when=[{"type": "shiftRequest"}]),
            _request_rule(bold=True, backgroundColor="#ffffff", when=[{"type": "shiftRequest", "status": "met"}]),
            {"type": "cell", "people": ["ALL"], "dates": ["ALL"], "displayValues": ["D"], "bold": True},
        ]
    }
    rules = ScheduleSpec.model_validate(payload).export.formatting
    assert [rule.bold for rule in rules] == [True, True, True]


def test_alerts_need_an_unmet_shift_request_status():
    payload = _base_payload()
    payload["export"] = {"formatting": [_request_rule(alert=True, when=[{"type": "shiftRequest", "status": "unmet"}])]}
    assert ScheduleSpec.model_validate(payload).export.formatting[0].alert is True

    for when in ([{"type": "shiftRequest"}], [{"type": "shiftRequest", "status": "met"}]):
        payload["export"] = {"formatting": [_request_rule(alert=True, bold=True, when=when)]}
        with pytest.raises(ValidationError, match="alerts need"):
            ScheduleSpec.model_validate(payload)
    payload["export"] = {"formatting": [{"type": "row", "people": ["ALL"], "alert": True}]}
    with pytest.raises(ValidationError, match="alerts are only supported"):
        ScheduleSpec.model_validate(payload)


def test_export_weight_range_rejects_nan():
    with pytest.raises(ValueError, match="weightRange"):
        ScheduleSpec.model_validate(_weight_range_payload([float("nan"), 10]))


def test_export_weight_range_accepts_integer_bounds_beyond_float_range():
    # math.isnan converts an int to float, which overflows for bounds like this one.
    ScheduleSpec.model_validate(_weight_range_payload([0, 10**400]))


@pytest.mark.parametrize("section", ["people", "shiftTypes"])
@pytest.mark.parametrize("character", ["\x07", "\uffff"], ids=["control", "noncharacter"])
def test_schedule_spec_rejects_item_ids_that_cannot_be_written_to_xlsx(section, character):
    payload = _base_payload()
    payload[section]["items"].append({"id": payload[section]["items"][0]["id"] + character})
    with pytest.raises(ValidationError, match="XLSX cannot store"):
        ScheduleSpec.model_validate(payload)


@pytest.mark.parametrize(
    ("model", "fields"),
    [
        (ExportDateFormattingRule, {"type": "column", "dates": ["ALL"]}),
        (ExportPersonFormattingRule, {"type": "row", "people": ["ALL"]}),
    ],
)
def test_count_style_cannot_select_a_header_and_a_roster_axis(model, fields):
    with pytest.raises(ValidationError, match="selects a .* by itself"):
        model(matchHeader="Existing count", **fields)
