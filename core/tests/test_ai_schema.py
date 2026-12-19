"""Tests for model-readable frontend schedule schema guidance."""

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

import inspect
from copy import deepcopy
from dataclasses import dataclass

import pytest
from pydantic import BaseModel

from nurse_scheduling import models
from nurse_scheduling.ai.pi.bash import DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES
from nurse_scheduling.ai.schema import (
    SCHEMA_REFERENCE_FILES,
    TAIWAN_HOLIDAYS_SOURCE,
    USER_GUIDE_DIRECTORY,
    load_schedule_spec_reference,
    load_taiwan_holidays_reference,
    load_user_guide_references,
)
from nurse_scheduling.ai.validation import validate_frontend_schedule_spec_yaml
from nurse_scheduling.loader import _load_yaml

from .ai_test_helper import SCHEDULE_BYTE_LIMIT, base_schedule_payload, schedule_spec_yaml


@dataclass(frozen=True)
class ReferenceTopic:
    fields: tuple[str, ...]
    rules: tuple[str, ...]
    example: str | None


def _list_below(section: str, heading: str) -> tuple[str, ...]:
    if heading == "Fields" and "Fields for a configured range:\n" in section:
        heading = "Fields for a configured range"
    marker = f"{heading}:\n"
    if marker not in section:
        return ()
    value = section.split(marker, 1)[1].split("\n\n", 1)[0]
    return tuple(line.removeprefix("- ") for line in value.splitlines())


def _parse_topics(reference: str) -> dict[str, ReferenceTopic]:
    topics = {}
    for section in reference.split("\n\n---\n\n"):
        if not section.startswith("Path: "):
            continue
        path = section.splitlines()[0].removeprefix("Path: ")
        example = None
        marker = "Minimal frontend-compatible YAML:\n\n"
        if marker in section:
            example = section.split(marker, 1)[1].split(
                "\n\nThis example is validated and authoritative for this shape.", 1
            )[0]
        topics[path] = ReferenceTopic(_list_below(section, "Fields"), _list_below(section, "Rules"), example)
    return topics


SCHEMA_REFERENCES = {
    group: reference
    for group in SCHEMA_REFERENCE_FILES
    if (reference := load_schedule_spec_reference(group)) is not None
}
assert SCHEMA_REFERENCES.keys() == SCHEMA_REFERENCE_FILES.keys()
SCHEMA_TOPICS = {
    path: topic for reference in SCHEMA_REFERENCES.values() for path, topic in _parse_topics(reference).items()
}
SCHEMA_PATHS = tuple(SCHEMA_TOPICS)
SCHEMA_REFERENCE_GROUPS = {group: tuple(_parse_topics(reference)) for group, reference in SCHEMA_REFERENCES.items()}
EXAMPLE_PATHS = tuple(path for path, topic in SCHEMA_TOPICS.items() if topic.example is not None)
MODEL_TOPIC_COVERAGE = {
    models.ScheduleSpec: ("schedule_spec",),
    models.DateContainer: ("dates",),
    models.DateRange: ("dates.range",),
    models.DateGroup: ("dates.groups",),
    models.PeopleContainer: ("people",),
    models.Person: ("people.items",),
    models.PeopleGroup: ("people.groups",),
    models.ShiftTypesContainer: ("shiftTypes",),
    models.ShiftType: ("shiftTypes.items",),
    models.ShiftTypeGroup: ("shiftTypes.groups",),
    models.MaxOneShiftPerDayPreference: ("preferences.at most one shift per day",),
    models.ShiftRequestPreference: ("preferences.shift request",),
    models.ShiftTypeSuccessionsPreference: ("preferences.shift type successions",),
    models.ShiftTypeRequirementsPreference: ("preferences.shift type requirement",),
    models.ShiftCountPreference: ("preferences.shift count",),
    models.ShiftAffinityPreference: ("preferences.shift affinity",),
    models.ExportConfig: ("export",),
    models.ExportShiftDisplayRule: ("export.shiftDisplay",),
    models.ExportPersonIdColumn: ("export.columns.person id",),
    models.ExportPeopleDisplayColumn: ("export.columns.people display",),
    models.ExportHistoryColumn: ("export.columns.history",),
    models.ExportFreezeColumn: ("export.columns.freeze",),
    models.ExportDatesColumn: ("export.columns.dates",),
    models.ExportEmptyColumn: ("export.columns.empty",),
    models.ExportDefaultCounts: ("export.columns.default counts",),
    models.ExportPeopleDisplayRule: ("export.columns.peopleDisplay",),
    models.ExportDefaults: ("export.defaults",),
    models.BaseExportFormattingRule: ("export.formatting",),
    models.ExportPersonFormattingRule: ("export.formatting", "export.formatting.row"),
    models.ExportCountCondition: ("export.formatting.condition.count",),
    models.ExportDateFormattingRule: ("export.formatting", "export.formatting.column"),
    models.ExportHistoryHeaderFormattingRule: ("export.formatting", "export.formatting.history header"),
    models.ExportShiftRequestCondition: ("export.formatting.condition.shiftRequest",),
    models.ExportCellFormattingRule: ("export.formatting", "export.formatting.cell"),
    models.ExportExtraColumn: ("export.columns.count",),
    models.ExportExtraRow: ("export.rows",),
    models.ExportCountColumnValues: ("export.rows.countColumnValues",),
    models.ExportRowBlock: ("export.rows",),
}
BACKEND_FIELD_REQUIREMENTS = {
    "schedule_spec": {
        "required": ("apiVersion", "dates", "people", "shiftTypes", "preferences"),
        "optional": ("appVersion", "description", "export"),
    },
    "dates": {"required": ("range",), "optional": ("items", "groups")},
    "dates.range": {"required": ("startDate", "endDate")},
    "dates.groups": {"required": ("id", "description", "members")},
    "people": {"required": ("items",), "optional": ("groups",)},
    "people.items": {"required": ("id", "description"), "optional": ("history",)},
    "people.groups": {"required": ("id", "description", "members")},
    "shiftTypes": {"required": ("items",), "optional": ("groups",)},
    "shiftTypes.items": {"required": ("id", "description")},
    "shiftTypes.groups": {"required": ("id", "description", "members")},
    "preferences.at most one shift per day": {"write": ("type",), "optional": ("description",)},
    "preferences.shift request": {
        "write": ("type",),
        "required": ("person", "date", "shiftType"),
        "optional": ("description", "weight", "labels"),
    },
    "preferences.shift type successions": {
        "write": ("type",),
        "required": ("person", "pattern", "date"),
        "optional": ("description", "weight"),
    },
    "preferences.shift type requirement": {
        "write": ("type",),
        "required": ("shiftType", "requiredNumPeople", "qualifiedPeople", "date"),
        "optional": ("description", "shiftTypeCoefficients", "preferredNumPeople", "weight", "labels"),
    },
    "preferences.shift count": {
        "write": ("type",),
        "required": ("person", "countDates", "countShiftTypes", "expression", "target"),
        "optional": ("description", "countShiftTypeCoefficients", "weight", "labels"),
    },
    "preferences.shift affinity": {
        "write": ("type",),
        "required": ("date", "people1", "people2", "shiftTypes"),
        "optional": ("description", "weight"),
    },
    "export": {
        "optional": (
            "template",
            "shiftDisplay",
            "columns",
            "leadingColumns",
            "formatting",
            "extraColumns",
            "rows",
            "extraRows",
        )
    },
    "export.columns.dates": {"required": ("type",), "optional": ("weekdayLabels",)},
    "export.columns.empty": {"required": ("type",)},
    "export.columns.history": {"required": ("type",), "optional": ("header", "description", "displayFormat")},
    "export.columns.default counts": {"required": ("type",)},
    "export.shiftDisplay": {"required": ("shiftTypes", "displayValue"), "optional": ("description",)},
    "export.columns.person id": {"required": ("type",), "optional": ("header", "description")},
    "export.columns.people display": {
        "required": ("type", "header", "peopleDisplay"),
        "optional": ("description",),
    },
    "export.columns.peopleDisplay": {"required": ("people", "displayValue"), "optional": ("description",)},
    "export.columns.freeze": {"required": ("type",)},
    "export.defaults": {"required": ("type",)},
    "export.formatting": {
        "optional": (
            "description",
            "backgroundColor",
            "bottomBorderColor",
            "rightBorderColor",
            "fontColor",
            "bold",
            "underline",
        )
    },
    "export.formatting.row": {
        "required": ("type",),
        "optional": ("people", "matchHeader", "when", "borderColor", "alert"),
    },
    "export.formatting.people header": {"required": ("type", "people")},
    "export.formatting.history": {"required": ("type", "people")},
    "export.formatting.column": {
        "required": ("type",),
        "optional": ("dates", "matchHeader", "when", "borderColor", "alert"),
    },
    "export.formatting.date header": {"required": ("type", "dates")},
    "export.formatting.history header": {"required": ("type",)},
    "export.formatting.cell": {
        "required": ("type", "people", "dates"),
        "optional": ("shiftTypes", "displayValues", "when", "borderColor", "patternColor", "alert"),
    },
    "export.formatting.condition.shiftRequest": {
        "required": ("type",),
        "optional": ("labels", "requestShape", "status", "weightRange", "matchShift", "presence"),
    },
    "export.formatting.condition.count": {
        "required": ("type", "labels", "compare"),
        "optional": ("compareTo", "reduction"),
    },
    "export.columns.count": {
        "required": ("type", "header", "countDates"),
        "optional": (
            "description",
            "rightBorderColor",
            "countShiftTypes",
            "countDisplayValues",
            "countDisplayValueCoefficients",
            "countShiftTypeCoefficients",
        ),
    },
    "export.rows": {
        "required": ("type", "header", "countPeople"),
        "optional": (
            "description",
            "bottomBorderColor",
            "countShiftTypes",
            "countDisplayValues",
            "countDisplayValueCoefficients",
            "countColumnValues",
        ),
    },
    "export.rows.countColumnValues": {"required": ("header", "values")},
}
FRONTEND_FLAT_LIST_FIELDS = {
    "export.shiftDisplay": ("shiftTypes",),
    "export.columns.peopleDisplay": ("people",),
    "dates.groups": ("members",),
    "people.items": ("history",),
    "people.groups": ("members",),
    "shiftTypes.groups": ("members",),
    "preferences.shift request": ("person", "date", "shiftType"),
    "preferences.shift type successions": ("person", "pattern", "date"),
    "preferences.shift type requirement": ("shiftType", "qualifiedPeople", "date"),
    "preferences.shift count": ("person", "countDates", "countShiftTypes"),
    "preferences.shift affinity": ("date", "people1", "people2", "shiftTypes"),
    "export.formatting.row": ("people",),
    "export.formatting.people header": ("people",),
    "export.formatting.history": ("people",),
    "export.formatting.column": ("dates",),
    "export.formatting.date header": ("dates",),
    "export.formatting.cell": ("people", "dates", "shiftTypes", "displayValues"),
    "export.columns.count": ("countShiftTypes", "countDisplayValues", "countDates"),
    "export.rows": ("countShiftTypes", "countDisplayValues", "countPeople"),
    "export.rows.countColumnValues": ("values",),
}


def _field_guidance(path: str, field: str) -> str:
    return " ".join(item for item in SCHEMA_TOPICS[path].fields if f"`{field}`" in item)


def test_schema_paths_are_unique():
    assert len(SCHEMA_PATHS) == len(set(SCHEMA_PATHS))
    assert set(SCHEMA_PATHS) == set(SCHEMA_TOPICS)
    assert EXAMPLE_PATHS


def test_taiwan_holiday_reference_is_the_frontend_source():
    assert load_taiwan_holidays_reference() == TAIWAN_HOLIDAYS_SOURCE.read_text(encoding="utf-8")
    assert "SPECIAL_DATE_INFO" in load_taiwan_holidays_reference()


def test_user_guide_references_are_the_published_user_guide_markdown():
    references = load_user_guide_references()

    assert set(references) == {
        path.relative_to(USER_GUIDE_DIRECTORY).as_posix() for path in USER_GUIDE_DIRECTORY.rglob("*.md")
    }
    assert references["ai-assistant.md"] == (USER_GUIDE_DIRECTORY / "ai-assistant.md").read_text(encoding="utf-8")
    assert "developer-guide" not in references


def test_task_sized_references_cover_every_topic_once_and_fit_one_bash_result():
    grouped_paths = [path for paths in SCHEMA_REFERENCE_GROUPS.values() for path in paths]

    assert sorted(grouped_paths) == sorted(SCHEMA_PATHS)
    assert len(grouped_paths) == len(set(grouped_paths))
    for group, paths in SCHEMA_REFERENCE_GROUPS.items():
        reference = load_schedule_spec_reference(group)
        assert reference is not None
        assert len(reference.encode("utf-8")) <= DEFAULT_MAX_BYTES
        assert len(reference.splitlines()) <= DEFAULT_MAX_LINES
        assert all(f"Path: {path}\n" in reference for path in paths)
        assert reference.count("Selector fidelity:") == 1


def test_export_reference_includes_common_fields_and_nested_condition_shape():
    reference = load_schedule_spec_reference("export")

    assert reference is not None
    for field in ("backgroundColor", "bottomBorderColor", "rightBorderColor", "fontColor", "bold"):
        assert f"`{field}`" in reference
    assert "requestShape" in reference
    assert "status: unmet" in reference
    assert "weightRange" in reference


def test_export_column_guidance_preserves_day_of_month_selector():
    topic = SCHEMA_TOPICS["export.formatting.column"]

    assert "day-of-month request" in " ".join(topic.rules)
    assert "quoted two-digit selector `01`" in " ".join(topic.rules)
    assert "dates: ['01']" in (topic.example or "")


def test_every_concrete_yaml_pydantic_model_is_mapped_to_reference_topics():
    yaml_models = {
        model
        for _, model in inspect.getmembers(models, inspect.isclass)
        if issubclass(model, BaseModel) and model.__module__ == models.__name__
    }

    assert yaml_models == {
        *MODEL_TOPIC_COVERAGE,
        models.BasePreference,
        models.BaseExportCount,
        models.ExportCountTargetFormattingRule,
    }


@pytest.mark.parametrize("model", MODEL_TOPIC_COVERAGE, ids=lambda model: model.__name__)
def test_reference_topics_name_every_authoritative_pydantic_field(model: type[BaseModel]):
    paths = MODEL_TOPIC_COVERAGE[model]
    guidance = " ".join(text for path in paths for text in (*SCHEMA_TOPICS[path].fields, *SCHEMA_TOPICS[path].rules))
    classified_fields = {
        field for path in paths for fields in BACKEND_FIELD_REQUIREMENTS[path].values() for field in fields
    }

    assert all(f"`{field}`" in guidance for field in model.model_fields)
    if model is models.ExportRowBlock:
        assert model.model_fields.keys() <= classified_fields
    else:
        assert classified_fields == model.model_fields.keys()


@pytest.mark.parametrize("path", BACKEND_FIELD_REQUIREMENTS)
def test_reference_marks_every_backend_field_required_or_optional(path: str):
    for status, fields in BACKEND_FIELD_REQUIREMENTS[path].items():
        for field in fields:
            assert status in _field_guidance(path, field), f"{path}.{field} should be marked {status}"


@pytest.mark.parametrize(
    ("path", "field"),
    tuple((path, field) for path, fields in FRONTEND_FLAT_LIST_FIELDS.items() for field in fields),
)
def test_frontend_flat_list_restrictions_are_documented(path: str, field: str):
    assert "flat" in _field_guidance(path, field)


@pytest.mark.parametrize(
    "path", ("dates.groups", "people.items", "people.groups", "shiftTypes.items", "shiftTypes.groups")
)
def test_frontend_required_descriptions_are_documented(path: str):
    assert "required `description`" in _field_guidance(path, "description")


def test_frontend_singleton_and_scalar_restrictions_are_documented():
    shift_request = SCHEMA_TOPICS["preferences.shift request"]
    shift_count = SCHEMA_TOPICS["preferences.shift count"]

    assert "exactly one" in _field_guidance("preferences.shift request", "person")
    assert "exactly one" in _field_guidance("preferences.shift request", "shiftType")
    assert "scalar" in _field_guidance("preferences.shift count", "expression")
    assert "scalar" in _field_guidance("preferences.shift count", "target")
    assert shift_request.example is not None
    assert shift_count.example is not None


def test_schema_separates_the_two_counting_preferences():
    """Staffing per shift and shifts per person read alike until the schema says otherwise."""
    reference = load_schedule_spec_reference("preferences")

    assert reference is not None
    assert "counts how many people a shift type needs on a date" in reference
    assert "counts how many shifts one person works across dates" in reference
    assert "number of people a shift type needs on a date" in reference
    assert "Do not express this as a `shift count` preference" in reference
    assert "Without `preferredNumPeople`, staffing must equal `requiredNumPeople`" in reference
    assert "between `requiredNumPeople` and `preferredNumPeople`, inclusive" in reference
    assert "Both bounds are hard constraints" in reference
    assert "requires a finite `weight`" in reference
    assert "not the people needed on a shift" in reference
    assert "use `shift type requirement` instead" in reference
    assert "map directly to `shiftType`, `requiredNumPeople`, `qualifiedPeople`, and `date`" in reference
    assert "Do not inspect unrelated shift requests or expand group members" in reference


def test_schema_documents_soft_affinity_default():
    reference = load_schedule_spec_reference("preferences")

    assert reference is not None
    assert "omit `weight` to use the soft default 1" in reference
    assert "Do not infer a stronger weight from unrelated preferences" in reference
    assert "only when the user explicitly asks to require or forbid" in reference
    assert "does not require the two people to have identical schedules" in reference


def test_schema_documents_soft_shift_request_default():
    reference = load_schedule_spec_reference("preferences")

    assert reference is not None
    assert "map directly to `person`, `date`, and `shiftType`" in reference
    assert "ordinary language such as wants or prefers" in reference
    assert "omit `weight` to use the soft default 1" in reference
    assert "Do not infer a stronger weight from unrelated requests" in reference
    assert "Use the user's exact weight when provided" in reference


def test_schema_guidance_preserves_selectors_and_defines_coefficient_pairs():
    core = load_schedule_spec_reference("core")
    preferences = load_schedule_spec_reference("preferences")
    export = load_schedule_spec_reference("export")

    assert core is not None
    assert preferences is not None
    assert export is not None
    assert "Keep reserved selectors such as `ALL` literal" in core
    assert "shift type `D` is not group `Day`" in core
    assert "Quote a YAML string containing `: `" in core
    assert "[[D, 1], [N, 2]]" in preferences
    assert "not a mapping or a list of strings" in preferences
    assert "Preserve explicitly selected concrete shift IDs" in preferences
    assert "Do not broaden an explicitly concrete selector" in preferences
    assert "define and reference shift-type groups instead of enumerating member combinations" in preferences
    assert "Use ALL to count every person" in export
    assert "countPeople: [ALL]" in export
    assert "same coordinated file edit" in core
    assert "every group membership" in core


def test_range_shrink_guidance_covers_date_scopes_in_one_search():
    reference = load_schedule_spec_reference("core")

    assert reference is not None
    for field in (
        "`dates.groups[].members`",
        "preference `date` or `countDates`",
        "export formatting `dates`",
        "export count column `countDates`",
    ):
        assert field in reference
    assert "Search once with `rg`" in reference
    assert "Do not repeat that search by section" in reference
    assert "loses its entire date scope, delete that entry" in reference


@pytest.mark.parametrize("path", EXAMPLE_PATHS, ids=EXAMPLE_PATHS)
def test_every_returned_yaml_example_is_frontend_compatible(path: str):
    topic = SCHEMA_TOPICS[path]
    assert topic.example is not None
    fragment = _load_yaml(topic.example.encode("utf-8"))
    payload = deepcopy(base_schedule_payload())

    if "preferences" in fragment:
        preferences = fragment["preferences"]
        if path == "preferences.at most one shift per day":
            payload["preferences"] = preferences
        else:
            payload["preferences"] = [{"type": "at most one shift per day"}, *preferences]
    else:
        section = next(iter(fragment))
        if section == "export":
            if "columns" in fragment[section]:
                payload[section].pop("extraColumns", None)
            if "rows" in fragment[section]:
                payload[section].pop("extraRows", None)
        payload[section].update(fragment[section])

    result = validate_frontend_schedule_spec_yaml(schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert result.valid, result.render()


def test_shift_count_schema_example_enforces_exact_target_count():
    from nurse_scheduling.scheduler import schedule

    topic = SCHEMA_TOPICS["preferences.shift count"]
    assert topic.example is not None
    fragment = _load_yaml(topic.example.encode("utf-8"))
    payload = deepcopy(base_schedule_payload())
    payload["dates"] = {"range": {"startDate": "2026-10-01", "endDate": "2026-10-05"}}
    payload["people"]["items"] = [{"id": "P1", "description": "", "history": []}]
    payload["people"].pop("groups", None)
    payload["shiftTypes"]["items"] = [{"id": "N", "description": ""}]
    payload["shiftTypes"].pop("groups", None)
    payload["preferences"] = [{"type": "at most one shift per day"}, *fragment["preferences"]]
    payload.pop("export", None)

    solved = schedule(schedule_spec_yaml(payload).encode("utf-8"), solver="ortools/cp-sat")
    assignments = list(solved.dataframe.iloc[2, 1:6])
    assert assignments.count("N") == 4
