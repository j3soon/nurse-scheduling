"""Validate normalized web frontend state rather than raw import compatibility."""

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
from datetime import date
from typing import Any, LiteralString, cast, get_args

from pydantic import ValidationError, model_validator
from pydantic_core import ErrorDetails, InitErrorDetails, PydanticCustomError
from pydantic_core.core_schema import ErrorType
from typing_extensions import Self

from .compat import discard_legacy_export_layout
from .loader import _load_yaml
from .models import (
    CompiledShiftRequest,
    ExportDefaults,
    Person,
    ScheduleSpec,
    ShiftAffinityPreference,
    ShiftCountPreference,
    ShiftRequestPreference,
    ShiftTypeRequirementsPreference,
    ShiftTypeSuccessionsPreference,
)
from .utils import DATE_RANGE_SELECTOR_PATTERN, is_date_selector_shape

FRONTEND_DATE_REFERENCE_ERROR = "frontend_date_reference"


FRONTEND_SUBSET_ERROR = "frontend_subset"


def _subset_error(path: str, message: str) -> InitErrorDetails:
    """Locate one frontend subset problem at its Schedule Spec path."""
    loc = tuple(int(part) if part.isdigit() else part for part in re.findall(r"[^.\[\]]+", path))
    return InitErrorDetails(
        type=PydanticCustomError(FRONTEND_SUBSET_ERROR, "{message}", {"message": message}), loc=loc, input=None
    )


class _FrontendScheduleSpec(ScheduleSpec):
    """Backend Schedule Spec format constrained to shapes editable by the web UI."""

    @model_validator(mode="after")
    def validate_frontend_subset(self) -> Self:
        # Report every problem at its own path. AI edits compare the problems before and after a
        # change, so reporting only the first one would blame an edit for an existing problem.
        errors: list[InitErrorDetails] = []

        def require(condition: bool, path: str, message: str) -> bool:
            if not condition:
                errors.append(_subset_error(path, message))
            return condition

        def string(value: object, path: str) -> bool:
            """Require an ID shape that the web frontend preserves exactly."""
            return require(isinstance(value, str), path, f"{path} must be a string for the web frontend")

        def strings(value: object, path: str) -> list[str] | None:
            """Require a flat string-reference list and check every member, not only the first invalid one."""
            if not require(isinstance(value, list), path, f"{path} must be a list for the web frontend"):
                return None
            valid = True
            for index, item in enumerate(cast(list[object], value)):
                item_path = f"{path}[{index}]"
                if isinstance(item, list):
                    errors.append(
                        _subset_error(item_path, f"{item_path} must not contain nested references for the web frontend")
                    )
                    valid = False
                elif not string(item, item_path):
                    valid = False
            return cast(list[str], value) if valid else None

        for container_name, container in (("people", self.people), ("shiftTypes", self.shiftTypes)):
            for item_index, item in enumerate(container.items):
                path = f"{container_name}.items[{item_index}]"
                string(item.id, f"{path}.id")
                require(
                    item.description is not None,
                    f"{path}.description",
                    f"{path}.description is required by the web frontend",
                )
                if isinstance(item, Person) and item.history is not None:
                    strings(item.history, f"{path}.history")
            for group_index, group in enumerate(container.groups):
                path = f"{container_name}.groups[{group_index}]"
                string(group.id, f"{path}.id")
                strings(group.members, f"{path}.members")
                require(
                    group.description is not None,
                    f"{path}.description",
                    f"{path}.description is required by the web frontend",
                )

        for group_index, group in enumerate(self.dates.groups):
            path = f"dates.groups[{group_index}]"
            string(group.id, f"{path}.id")
            strings(group.members, f"{path}.members")
            require(
                group.description is not None,
                f"{path}.description",
                f"{path}.description is required by the web frontend",
            )

        for preference_index, preference in enumerate(self.preferences):
            path = f"preferences[{preference_index}]"
            if isinstance(preference, ShiftRequestPreference):
                people = strings(preference.person, f"{path}.person")
                strings(preference.date, f"{path}.date")
                shifts = strings(preference.shiftType, f"{path}.shiftType")
                if people is not None:
                    require(
                        len(people) == 1,
                        f"{path}.person",
                        f"{path}.person must contain exactly one person for the web frontend",
                    )
                if shifts is not None:
                    require(
                        len(shifts) == 1,
                        f"{path}.shiftType",
                        f"{path}.shiftType must contain exactly one shift type for the web frontend",
                    )
                # The matrix shows a request in one date group column or in the columns of its dates.
                compiled = self.compiled_schedule_spec.preferences[preference_index]
                assert isinstance(compiled, CompiledShiftRequest)
                date_targets = compiled.date_targets
                require(
                    len(date_targets) == 1
                    or not any(target.request_shape.endswith("date-group") for target in date_targets),
                    f"{path}.date",
                    f"{path}.date must contain one date group or only dates for the web frontend",
                )
            elif isinstance(preference, ShiftTypeSuccessionsPreference):
                strings(preference.person, f"{path}.person")
                strings(preference.pattern, f"{path}.pattern")
                strings(preference.date, f"{path}.date")
            elif isinstance(preference, ShiftTypeRequirementsPreference):
                strings(preference.shiftType, f"{path}.shiftType")
                strings(preference.qualifiedPeople, f"{path}.qualifiedPeople")
                strings(preference.date, f"{path}.date")
            elif isinstance(preference, ShiftCountPreference):
                strings(preference.person, f"{path}.person")
                strings(preference.countDates, f"{path}.countDates")
                strings(preference.countShiftTypes, f"{path}.countShiftTypes")
                require(
                    not isinstance(preference.expression, list),
                    f"{path}.expression",
                    f"{path}.expression must be a scalar for the web frontend",
                )
                require(
                    not isinstance(preference.target, list),
                    f"{path}.target",
                    f"{path}.target must be a scalar for the web frontend",
                )
            elif isinstance(preference, ShiftAffinityPreference):
                strings(preference.date, f"{path}.date")
                strings(preference.people1, f"{path}.people1")
                strings(preference.people2, f"{path}.people2")
                strings(preference.shiftTypes, f"{path}.shiftTypes")

        for rule_index, rule in enumerate(self.export.shiftDisplay or []):
            if isinstance(rule, ExportDefaults):
                continue
            strings(rule.shiftTypes, f"export.shiftDisplay[{rule_index}].shiftTypes")
        column_path = "columns" if self.export.columns is not None else "leadingColumns"
        for column_index, column in enumerate(getattr(self.export, column_path) or []):
            for rule_index, rule in enumerate(getattr(column, "peopleDisplay", [])):
                strings(rule.people, f"export.{column_path}[{column_index}].peopleDisplay[{rule_index}].people")
        for rule_index, rule in enumerate(self.export.formatting):
            for field_name in ("people", "dates", "shiftTypes"):
                if getattr(rule, field_name, None) is not None:
                    strings(getattr(rule, field_name), f"export.formatting[{rule_index}].{field_name}")
        count_column_path = "columns" if self.export.columns is not None else "extraColumns"
        for rule_index, rule in enumerate(getattr(self.export, count_column_path)):
            if rule.type != "count":
                continue
            if rule.countShiftTypes is not None:
                strings(rule.countShiftTypes, f"export.{count_column_path}[{rule_index}].countShiftTypes")
            strings(rule.countDates, f"export.{count_column_path}[{rule_index}].countDates")
        rows_path = "rows" if self.export.rows is not None else "extraRows"
        for rule_index, rule in enumerate(getattr(self.export, rows_path)):
            if rule.type != "count":
                continue
            if rule.countShiftTypes is not None:
                strings(rule.countShiftTypes, f"export.{rows_path}[{rule_index}].countShiftTypes")
            strings(rule.countPeople, f"export.{rows_path}[{rule_index}].countPeople")
        if errors:
            raise ValidationError.from_exception_data(type(self).__name__, errors)
        return self


def _find_date_reference_error(data: dict[str, Any]) -> InitErrorDetails | None:
    """Find the first unsupported date reference, even in an incomplete payload."""

    def issue(value: Any, path: tuple[str | int, ...], message: LiteralString) -> InitErrorDetails:
        return InitErrorDetails(
            type=PydanticCustomError(FRONTEND_DATE_REFERENCE_ERROR, message),
            loc=path,
            input=value,
        )

    def find(value: Any, path: tuple[str | int, ...]) -> InitErrorDetails | None:
        if isinstance(value, list):
            for index, selector in enumerate(value):
                if error := find(selector, (*path, index)):
                    return error
        elif isinstance(value, str):
            if not value.isascii() and is_date_selector_shape(value):
                return issue(value, path, "Use ASCII digits (0-9) in dates")
            if DATE_RANGE_SELECTOR_PATTERN.match(value):
                return issue(
                    value, path, "Use individual dates or a named date group instead of a date range expression"
                )
        return None

    dates = data.get("dates")
    export = data.get("export")
    bounds = dates.get("range") if isinstance(dates, dict) else None
    if isinstance(bounds, dict):
        for field in ("startDate", "endDate"):
            value = bounds.get(field)
            if isinstance(value, str) and not value.isascii() and is_date_selector_shape(value):
                return issue(value, ("dates", "range", field), "Use ASCII digits (0-9) in dates")

    sections = (
        (("dates", "groups"), dates.get("groups") if isinstance(dates, dict) else None, ("members",)),
        (("preferences",), data.get("preferences"), ("date", "countDates")),
        (("export", "formatting"), export.get("formatting") if isinstance(export, dict) else None, ("dates",)),
        (("export", "extraColumns"), export.get("extraColumns") if isinstance(export, dict) else None, ("countDates",)),
        (("export", "columns"), export.get("columns") if isinstance(export, dict) else None, ("countDates",)),
    )
    for path, entries, fields in sections:
        if not isinstance(entries, list):
            continue
        for index, entry in enumerate(entries):
            if not isinstance(entry, dict):
                continue
            if path == ("dates", "groups"):
                group_id = entry.get("id")
                if isinstance(group_id, (str, int, date)) and is_date_selector_shape(str(group_id)):
                    return issue(
                        group_id,
                        (*path, index, "id"),
                        "Date group IDs cannot look like dates or date range expressions",
                    )
            for field in fields:
                if error := find(entry.get(field), (*path, index, field)):
                    return error
    return None


_BUILT_IN_ERROR_TYPES = frozenset(get_args(ErrorType))


def _rebuild_error(details: ErrorDetails) -> InitErrorDetails:
    """Rebuild a reported error so that it can be raised again together with other errors."""
    if details["type"] not in _BUILT_IN_ERROR_TYPES:
        # Pydantic cannot rebuild a custom error type from its name. Keep its rendered message.
        custom = PydanticCustomError(cast(LiteralString, details["type"]), "{message}", {"message": details["msg"]})
        return InitErrorDetails(type=custom, loc=details["loc"], input=details["input"])
    rebuilt = InitErrorDetails(type=cast(ErrorType, details["type"]), loc=details["loc"], input=details["input"])
    if "ctx" in details:
        rebuilt["ctx"] = details["ctx"]
    return rebuilt


def _validate_frontend_payload(data: dict[str, Any]) -> ScheduleSpec:
    # Like the browser, check dates only in the Export Layout that the Schedule Spec keeps.
    data = discard_legacy_export_layout(data)
    date_error = _find_date_reference_error(data)
    try:
        spec = _FrontendScheduleSpec.model_validate(data)
    except ValidationError as error:
        if date_error is None:
            raise
        # AI edits compare validation errors before and after a repair.
        # Keep preexisting errors visible alongside the date reference error.
        errors = [date_error, *(_rebuild_error(details) for details in error.errors(include_url=False))]
        raise ValidationError.from_exception_data(error.title, errors) from error
    if date_error is not None:
        raise ValidationError.from_exception_data(_FrontendScheduleSpec.__name__, [date_error])
    return spec


def load_frontend_data(content: bytes) -> ScheduleSpec:
    """Parse YAML with backend Schedule Spec validation and the frontend subset policy."""
    return _validate_frontend_payload(_load_yaml(content, reject_aliases=True))


def validate_frontend_data(data: ScheduleSpec) -> ScheduleSpec:
    """Apply the frontend subset policy to an already validated Schedule Spec."""
    return _validate_frontend_payload(data.model_dump(mode="python"))
