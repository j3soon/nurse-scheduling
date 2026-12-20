"""Pydantic data models for the nurse scheduling schema."""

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

import datetime
import math
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    PrivateAttr,
    TypeAdapter,
    field_validator,
    model_serializer,
    model_validator,
)
from typing_extensions import Self

from . import utils
from .compat import discard_legacy_export_layout, resolve_legacy_export_count
from .constants import ALL, MAP_DATE_KEYWORD_TO_FILTER, MAP_WEEKDAY_TO_STR, OFF, OFF_sid
from .export_defaults import (
    COUNT_ALERT_DESCRIPTION,
    COUNT_ALERT_FONT_COLOR,
    NURSE_WARD_COMPACT,
    STANDARD,
    WARD_ROLE_HEADER,
    generate_default_leading_columns,
    generate_default_shift_display,
    generate_export_defaults,
)

AT_MOST_ONE_SHIFT_PER_DAY = "at most one shift per day"
SHIFT_TYPE_REQUIREMENT = "shift type requirement"
SHIFT_REQUEST = "shift request"
SHIFT_TYPE_SUCCESSIONS = "shift type successions"
SHIFT_COUNT = "shift count"
SHIFT_AFFINITY = "shift affinity"
SUPPORTED_SHIFT_COUNT_EXPRESSIONS = frozenset({"|x - T|^2", "x >= T", "x <= T", "x > T", "x < T", "x = T"})


def validate_weight(weight: float) -> int | float:
    """Validate that float weights can only be positive or negative infinity."""
    if isinstance(weight, float) and weight != math.inf and weight != -math.inf:
        raise ValueError("Float weights can only be positive infinity or negative infinity.")
    return weight


_INVALID_XLSX_ID_CHARACTER = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _validate_workbook_id(value: int | str) -> int | str:
    if isinstance(value, str) and _INVALID_XLSX_ID_CHARACTER.search(value):
        raise ValueError("Remove characters that XLSX cannot store from this ID.")
    return value


WorkbookId = Annotated[int | str, AfterValidator(_validate_workbook_id)]


# Base models
class Person(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: WorkbookId
    description: str | None = None
    history: list[str] | None = None


class DateRange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    startDate: datetime.date
    endDate: datetime.date


class PeopleGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    description: str | None = None
    members: list[int | str]  # Can reference person IDs or other group IDs


class ShiftType(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: WorkbookId
    description: str | None = None


class ShiftTypeGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    description: str | None = None
    members: list[int | str]  # Can reference shift type IDs or other group IDs


class DateGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    description: str | None = None
    members: list[int | str | datetime.date]  # Can reference date IDs, group IDs, or date objects


class PeopleContainer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Person]
    groups: list[PeopleGroup] = Field(default_factory=list)


class ShiftTypesContainer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[ShiftType]
    groups: list[ShiftTypeGroup] = Field(default_factory=list)


class DateContainer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    range: DateRange
    items: list[datetime.date] = Field(default_factory=list)  # Automatically generated from range
    groups: list[DateGroup] = Field(default_factory=list)


class BaseExportFormattingRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    # "none" removes a fill that an earlier rule set.
    backgroundColor: Annotated[str, Field(pattern=r"^(#[0-9a-fA-F]{6}|none)$")] | None = None
    bottomBorderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    rightBorderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    fontColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    bold: bool | None = None
    underline: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def validate_cell_only_fields(cls, data):
        """Keep cell-only field errors actionable before extra-field rejection."""
        if isinstance(data, dict) and data.get("type") != "cell" and not data.get("matchHeader"):
            if data.get("when") is not None:
                raise ValueError("export formatting 'when' is only supported for rules with type 'cell'")
            if data.get("alert") is not None:
                raise ValueError("export formatting alerts are only supported for rules with type 'cell'")
        return data


class ExportCountCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["shiftCount", "shiftTypeRequirement"]
    labels: Annotated[list[str], Field(min_length=1)]
    compare: Literal["below", "above"]
    # A preferred staffing target falls back to the required count when the preference has no preferred count.
    compareTo: Literal["required", "preferred"] | None = None
    # Sum the targets that apply to one count cell. Without it, each cell takes at most one target.
    reduction: Literal["sum"] | None = None


class ExportCountTargetFormattingRule(BaseExportFormattingRule):
    matchHeader: Annotated[str, Field(min_length=1)] | None = None
    when: Annotated[list[ExportCountCondition], Field(min_length=1, max_length=1)] | None = None
    borderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    alert: bool | None = None

    def validate_target(self, selector, rule_type: str, axis: str, condition_type: str) -> None:
        if self.matchHeader is None:
            if selector is None:
                raise ValueError(f"A {axis} style needs a roster selector or 'matchHeader'")
            if self.when or self.borderColor or self.alert:
                raise ValueError("A count style needs 'matchHeader'")
            return
        if rule_type != axis or selector is not None:
            raise ValueError(f"'matchHeader' selects a {axis} by itself")
        if not self.matchHeader.strip():
            raise ValueError("'matchHeader' must name a count")
        if self.backgroundColor == "none":
            raise ValueError("Conditional count styles cannot remove a fill")
        if self.when is None or self.when[0].type != condition_type:
            raise ValueError(f"A count {axis} style needs a {condition_type} condition")
        if (self.when[0].compareTo is None) != (condition_type == "shiftCount"):
            raise ValueError("'compareTo' is required for staffing targets and omitted for shift counts")
        if not any(
            (
                self.borderColor,
                self.backgroundColor,
                self.fontColor,
                self.bold is not None,
                self.underline is not None,
                self.rightBorderColor,
                self.bottomBorderColor,
                self.alert,
            )
        ):
            raise ValueError("A count style needs a format or an alert")


class ExportPersonFormattingRule(ExportCountTargetFormattingRule):
    type: Literal["row", "people header", "history"]
    people: list[int | str] | None = None

    @model_validator(mode="after")
    def validate_people_target(self) -> Self:
        self.validate_target(self.people, self.type, "row", "shiftTypeRequirement")
        return self


class ExportDateFormattingRule(ExportCountTargetFormattingRule):
    type: Literal["column", "date header"]
    dates: list[int | str] | None = None

    @model_validator(mode="after")
    def validate_date_target(self) -> Self:
        self.validate_target(self.dates, self.type, "column", "shiftCount")
        return self


class ExportHistoryHeaderFormattingRule(BaseExportFormattingRule):
    type: Literal["history header"]


# Labels are free text. The web app edits them as a comma-separated list, so a label has no
# comma and no surrounding whitespace.
ShiftRequestLabel = Annotated[str, Field(min_length=1, pattern=r"^[^,\s](?:[^,\r\n]*[^,\s])?$")]


class ExportShiftRequestCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["shiftRequest"]
    presence: Literal["present", "absent"] = "present"
    matchShift: Literal["assigned"] | None = None
    # An omitted filter matches any request, so an empty list is rejected.
    requestShape: (
        Annotated[
            list[
                Literal[
                    "person-item-to-date-item",
                    "people-group-to-date-item",
                    "person-item-to-date-group",
                    "people-group-to-date-group",
                    "ALL",
                ]
            ],
            Field(min_length=1),
        ]
        | None
    ) = None
    # A request matches when it has any of these labels.
    labels: Annotated[list[ShiftRequestLabel], Field(min_length=1)] | None = None
    # The workbook checks the status against the displayed cell text, so it follows edits.
    status: Literal["met", "unmet"] | None = None
    weightRange: list[int | float] | None = None


class ExportCellFormattingRule(BaseExportFormattingRule):
    type: Literal["cell"]
    people: list[int | str]
    dates: list[int | str]
    shiftTypes: list[int | str] | None = None
    # Match the displayed text, so the color follows edits in the workbook.
    displayValues: Annotated[list[str], Field(min_length=1)] | None = None
    when: Annotated[list[ExportShiftRequestCondition], Field(min_length=1)] | None = None
    # Outline a shift request with a thick border.
    borderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    # Cover 25% of the cell with dots in this color, over backgroundColor or the fill below. Needs a shift request
    # status, because only conditional formats use it.
    patternColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    # Count each unmet request that the rule matches in the solved assignments, so progress shows the misses.
    alert: bool | None = None

    @property
    def request_condition(self) -> ExportShiftRequestCondition | None:
        return next((condition for condition in self.when or () if condition.presence == "present"), None)

    @field_validator("displayValues")
    @classmethod
    def validate_display_values(cls, values: list[str] | None) -> list[str] | None:
        for value in values or ():
            # Excel limits each formula string to 255 characters.
            if not value.strip() or "\n" in value or "\r" in value or len(value) > 255:
                raise ValueError("Use nonblank, single-line display values of at most 255 characters.")
            _validate_workbook_id(value)
        return values

    @model_validator(mode="after")
    def validate_cell_target(self) -> Self:
        trigger = self.request_condition
        if self.when:
            if trigger is None or sum(condition.presence == "present" for condition in self.when) != 1:
                raise ValueError("A cell rule needs exactly one present shift request condition")
            if trigger.matchShift is not None:
                raise ValueError("'matchShift' is only supported on absent shift request conditions")
            if len(self.when) > 1 and (
                trigger.status != "unmet"
                or trigger.weightRange is None
                or len(trigger.weightRange) != 2
                or trigger.weightRange[1] >= 0
                or any(test.matchShift != "assigned" for test in self.when if test.presence == "absent")
            ):
                raise ValueError("An absent condition needs 'matchShift: assigned' and an unmet avoid request trigger")
        if (self.shiftTypes is None) == (self.displayValues is None):
            raise ValueError("Export cell formatting needs either 'shiftTypes' or 'displayValues'")
        # Excel conditional formats can add a fill but cannot remove a fixed one.
        if self.backgroundColor == "none" and (
            self.displayValues is not None or (trigger and trigger.status is not None)
        ):
            raise ValueError(
                "backgroundColor 'none' works only in fixed styles, not with 'displayValues' or a shift request status"
            )
        if self.displayValues is not None:
            if self.when or self.bottomBorderColor or self.rightBorderColor:
                raise ValueError(
                    "Export cell formatting with 'displayValues' supports only backgroundColor, fontColor, bold and "
                    "underline"
                )
            if not self.backgroundColor and not self.fontColor and self.bold is None and self.underline is None:
                raise ValueError(
                    "Export cell formatting with 'displayValues' needs backgroundColor, fontColor, bold or underline"
                )
        if self.borderColor and self.when is None:
            raise ValueError("Export cell formatting borderColor needs when.shiftRequest")
        if self.patternColor and (trigger is None or trigger.status is None):
            raise ValueError("Export cell formatting patternColor needs when.shiftRequest.status")
        if self.alert and (trigger is None or trigger.status != "unmet"):
            raise ValueError("Export cell formatting alerts need when.shiftRequest.status 'unmet'")
        if trigger and trigger.status is not None:
            if self.bottomBorderColor or self.rightBorderColor:
                raise ValueError(
                    "Export cell formatting with a shift request status supports only backgroundColor, fontColor, "
                    "bold, underline, borderColor, patternColor and alert"
                )
            if not (
                self.backgroundColor
                or self.fontColor
                or self.bold is not None
                or self.underline is not None
                or self.borderColor
                or self.patternColor
                or self.alert
            ):
                raise ValueError(
                    "Export cell formatting with a shift request status needs backgroundColor, fontColor, bold, "
                    "underline, borderColor, patternColor or alert"
                )
        return self


ExportFormattingRule = Annotated[
    ExportPersonFormattingRule
    | ExportDateFormattingRule
    | ExportHistoryHeaderFormattingRule
    | ExportCellFormattingRule,
    Field(discriminator="type"),
]


class BaseExportCount(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    type: Annotated[str, Field(pattern=r"^count$")]
    header: str
    countShiftTypes: list[int | str] | None = None
    countDisplayValues: Annotated[list[str], Field(min_length=1)] | None = None
    countDisplayValueCoefficients: list[tuple[str, Annotated[int, Field(ge=1)]]] | None = None

    @field_validator("countDisplayValues")
    @classmethod
    def validate_count_display_values(cls, values: list[str] | None) -> list[str] | None:
        for value in values or ():
            _validate_workbook_id(value)
            if (value and not value.strip()) or "\n" in value or "\r" in value or len(value) > 32767:
                raise ValueError("Use blank or single-line count display values of at most 32767 characters.")
        return values

    @model_validator(mode="after")
    def validate_count_target(self) -> Self:
        if (self.countShiftTypes is None) == (self.countDisplayValues is None):
            raise ValueError("Export counts need either 'countShiftTypes' or 'countDisplayValues'")
        if self.countDisplayValueCoefficients is not None:
            selected = set(self.countDisplayValues or ())
            seen = set()
            for label, _ in self.countDisplayValueCoefficients:
                if label not in selected or label in seen:
                    raise ValueError("Display value coefficients must target distinct selected display values")
                seen.add(label)
        return self


class ExportExtraColumn(BaseExportCount):
    rightBorderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    countShiftTypeCoefficients: list[tuple[str, int]] | None = None
    countDates: list[int | str]

    @model_validator(mode="after")
    def validate_count_coefficients(self) -> Self:
        if self.countDisplayValues is not None and self.countShiftTypeCoefficients is not None:
            raise ValueError("'countShiftTypeCoefficients' needs 'countShiftTypes'")
        return self


class ExportCountColumnValues(BaseModel):
    """Count only the people whose cell in a People Display column shows one of these values."""

    model_config = ConfigDict(extra="forbid")
    header: Annotated[str, AfterValidator(_validate_workbook_id)]
    values: Annotated[list[Annotated[str, AfterValidator(_validate_workbook_id)]], Field(min_length=1)]

    @field_validator("header")
    @classmethod
    def validate_header(cls, header: str) -> str:
        if not header.strip():
            raise ValueError("Name the People Display column that the count matches.")
        return header

    @field_validator("values")
    @classmethod
    def validate_values(cls, values: list[str]) -> list[str]:
        for value in values:
            if not value.strip() or "\n" in value or "\r" in value or len(value) > 32767:
                raise ValueError("Use nonblank, single-line column values of at most 32767 characters.")
        return list(dict.fromkeys(values))


class ExportExtraRow(BaseExportCount):
    bottomBorderColor: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    countPeople: list[int | str]
    countColumnValues: ExportCountColumnValues | None = None


class ExportDefaults(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["defaults"]


class ExportShiftDisplayRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    shiftTypes: Annotated[list[int | str], Field(min_length=1)]
    displayValue: Annotated[str, Field(max_length=32767)]

    @field_validator("displayValue")
    @classmethod
    def validate_display_value(cls, value: str) -> str:
        # An empty value shows a blank cell. A value of only spaces looks blank but is not empty.
        if (value and not value.strip()) or "\n" in value or "\r" in value:
            raise ValueError("Use single-line text for the shift display value, or leave it empty for a blank cell.")
        _validate_workbook_id(value)
        return value


# Plain workbooks show days off as blank cells.
DEFAULT_SHIFT_DISPLAY = (ExportShiftDisplayRule(shiftTypes=[OFF], displayValue=""),)


class ExportPeopleDisplayRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    people: Annotated[list[int | str], Field(min_length=1)]
    displayValue: Annotated[str, Field(max_length=32767)]

    @field_validator("displayValue")
    @classmethod
    def validate_display_value(cls, value: str) -> str:
        if not value.strip() or "\n" in value or "\r" in value:
            raise ValueError("Use nonblank, single-line text for the people display value.")
        _validate_workbook_id(value)
        return value


class ExportPersonIdColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    type: Literal["person id"]
    header: Annotated[str, AfterValidator(_validate_workbook_id)] = ""


class ExportPeopleDisplayColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    type: Literal["people display"]
    header: Annotated[str, AfterValidator(_validate_workbook_id)]
    peopleDisplay: list[ExportPeopleDisplayRule]


class ExportHistoryColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str | None = None
    type: Literal["history"]
    header: Annotated[str, AfterValidator(_validate_workbook_id)] = "History"
    displayFormat: Literal["comma-separated", "compact", "per-day"] = "per-day"


class ExportFreezeColumn(BaseModel):
    """Freeze the leading columns listed before this entry while the dates scroll."""

    model_config = ConfigDict(extra="forbid")
    type: Literal["freeze"]


ExportLeadingColumn = Annotated[
    ExportPersonIdColumn | ExportPeopleDisplayColumn | ExportHistoryColumn | ExportFreezeColumn,
    Field(discriminator="type"),
]

_LEADING_COLUMN_ADAPTER = TypeAdapter(ExportLeadingColumn)

# Plain workbooks use these columns. Person IDs stay visible while the dates scroll. History follows when present.
DEFAULT_LEADING_COLUMNS = (
    ExportPersonIdColumn(type="person id"),
    ExportFreezeColumn(type="freeze"),
    ExportHistoryColumn(type="history"),
)


class ExportDatesColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["dates"]
    weekdayLabels: Literal["en", "zh-TW"] = "en"


class ExportDefaultCounts(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["default counts"]


class ExportEmptyColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["empty"]


ExportColumn = (
    ExportLeadingColumn
    | ExportDatesColumn
    | ExportEmptyColumn
    | ExportExtraColumn
    | ExportDefaultCounts
    | ExportDefaults
)


class ExportRowBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["header", "people", "optimization results", "alert total", "legends", "empty", "freeze"]


ExportRow = ExportExtraRow | ExportRowBlock | ExportDefaultCounts | ExportDefaults

_HEADER_ROWS = ExportRowBlock(type="header")
_PEOPLE_ROWS = ExportRowBlock(type="people")
_OPTIMIZATION_RESULTS_ROWS = ExportRowBlock(type="optimization results")
_DEFAULT_COUNT_ROWS = ExportDefaultCounts(type="default counts")
_LEGEND_ROWS = ExportRowBlock(type="legends")
_EMPTY_ROW = ExportRowBlock(type="empty")
_FREEZE_ROWS = ExportRowBlock(type="freeze")
# Default Counts can separate groups of count rows with empty rows.
_DEFAULT_ROWS_ADAPTER = TypeAdapter(list[ExportExtraRow | ExportRowBlock])
PLAIN_EXPORT_ROWS = (_HEADER_ROWS, _FREEZE_ROWS, _PEOPLE_ROWS, _OPTIMIZATION_RESULTS_ROWS)


class ExportConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # The template chooses what each Defaults entry stands for.
    template: Literal["standard", "nurse-ward-compact"] = STANDARD
    # None uses the Defaults entry of the template.
    shiftDisplay: list[ExportShiftDisplayRule | ExportDefaults] | None = None
    columns: list[ExportColumn] | None = None
    leadingColumns: list[ExportLeadingColumn | ExportDefaults] | None = None
    formatting: list[ExportFormattingRule | ExportDefaults] = [ExportDefaults(type="defaults")]
    extraColumns: list[ExportExtraColumn | ExportDefaults] = [ExportDefaults(type="defaults")]
    rows: list[ExportRow] | None = None
    extraRows: list[ExportExtraRow | ExportDefaults] = [ExportDefaults(type="defaults")]

    @model_validator(mode="after")
    def validate_columns(self) -> Self:
        if self.columns is None:
            return self
        if self.model_fields_set & {"leadingColumns", "extraColumns"}:
            raise ValueError("Use columns without leadingColumns or extraColumns")
        types = [column.type for column in self.columns]
        if types.count("dates") + types.count("defaults") != 1:
            raise ValueError("columns must contain exactly one Dates block, either directly or in Defaults")
        if types.count("default counts") + types.count("defaults") > 1:
            raise ValueError("columns can contain only one set of default counts")
        if types.count("freeze") > 1:
            raise ValueError("columns can contain only one 'freeze' entry")
        return self

    @model_validator(mode="after")
    def validate_rows(self) -> Self:
        if self.rows is None:
            return self
        if "extraRows" in self.model_fields_set:
            raise ValueError("Use rows without extraRows")
        types = [row.type for row in self.rows]
        if types.count("people") + types.count("defaults") != 1:
            raise ValueError("rows must contain exactly one People block, either directly or in Defaults")
        if types.count("header") + types.count("defaults") != 1:
            raise ValueError("rows must contain exactly one Header block, either directly or in Defaults")
        if types.count("freeze") > 1:
            raise ValueError("rows can contain only one 'freeze' entry")
        for entry in ("optimization results", "alert total"):
            if types.count(entry) > 1:
                raise ValueError(f"rows can contain only one '{entry}' block")
        for entry in ("default counts", "legends"):
            if types.count(entry) + types.count("defaults") > 1:
                raise ValueError(f"rows can contain only one '{entry}' block")
        return self

    @model_serializer(mode="wrap")
    def serialize_layout(self, handler):
        data = handler(self)
        if self.columns is None:
            data.pop("columns", None)
        else:
            data.pop("leadingColumns", None)
            data.pop("extraColumns", None)
        if self.rows is None:
            data.pop("rows", None)
        else:
            data.pop("extraRows", None)
        return data

    @field_validator("leadingColumns")
    @classmethod
    def validate_leading_columns(cls, columns):
        if columns is None:
            return columns
        types = [column.type for column in columns]
        if types.count("freeze") > 1:
            raise ValueError("leadingColumns can contain only one 'freeze' entry")
        return columns

    @field_validator("shiftDisplay", "leadingColumns", "formatting", "extraColumns", "extraRows")
    @classmethod
    def validate_single_defaults_entry(cls, entries):
        if entries is not None and sum(isinstance(entry, ExportDefaults) for entry in entries) > 1:
            raise ValueError("Each export section can contain only one defaults entry")
        return entries


class BasePreference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: str


class ShiftRequestPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{SHIFT_REQUEST}$")] = SHIFT_REQUEST
    description: str | None = None
    person: (int | str) | list[int | str]  # Single person/group ID or list
    date: (int | str | datetime.date) | list[int | str | datetime.date]  # Single date or list of dates
    shiftType: str | list[str]  # Single shift type ID or list
    weight: int | float = Field(default=1)  # For float can only be .inf or -.inf
    labels: list[ShiftRequestLabel] | None = None

    @field_validator("weight")
    @classmethod
    def validate_weight_field(cls, v):
        return validate_weight(v)

    @field_validator("labels")
    @classmethod
    def validate_labels_field(cls, v):
        if v is not None and len(set(v)) != len(v):
            raise ValueError("Shift request labels must be unique")
        return v


class ShiftTypeSuccessionsPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{SHIFT_TYPE_SUCCESSIONS}$")] = SHIFT_TYPE_SUCCESSIONS
    description: str | None = None
    person: (int | str) | list[int | str]  # Single person/group ID or list
    pattern: list[str | list[str]]  # List of shift type IDs or nested patterns
    date: (int | str | datetime.date) | list[int | str | datetime.date] | None = None  # Single date or list of dates
    weight: int | float = Field(default=1)  # For float can only be .inf or -.inf

    @field_validator("weight")
    @classmethod
    def validate_weight_field(cls, v):
        return validate_weight(v)


class MaxOneShiftPerDayPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{AT_MOST_ONE_SHIFT_PER_DAY}$")] = AT_MOST_ONE_SHIFT_PER_DAY
    description: str | None = None


class ShiftTypeRequirementsPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{SHIFT_TYPE_REQUIREMENT}$")] = SHIFT_TYPE_REQUIREMENT
    description: str | None = None
    labels: list[ShiftRequestLabel] | None = None
    # Single shift type ID, a flat list of independent shift type IDs, or
    # nested aggregate groups of shift type IDs.
    shiftType: str | list[str | list[str]]
    shiftTypeCoefficients: list[tuple[str, int]] | None = None
    requiredNumPeople: int
    # None and the reserved "ALL" selector both mean all people. The frontend
    # intentionally normalizes implicit all-people values to explicit "ALL".
    qualifiedPeople: (int | str) | list[int | str] | None = None
    preferredNumPeople: int | None = None  # Preferred number of people for each shift type
    # None and the reserved "ALL" selector both mean all dates. The frontend
    # intentionally normalizes implicit all-date values to explicit "ALL".
    date: (int | str | datetime.date) | list[int | str | datetime.date] | None = None  # Single date or list of dates
    weight: int | float = Field(default=-1)  # For float can only be .inf or -.inf

    @field_validator("weight")
    @classmethod
    def validate_weight_field(cls, v):
        return validate_weight(v)


class ShiftCountPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{SHIFT_COUNT}$")] = SHIFT_COUNT
    description: str | None = None
    labels: list[ShiftRequestLabel] | None = None
    person: (int | str) | list[int | str]  # Single person/group ID or list
    countDates: (int | str | datetime.date) | list[int | str | datetime.date]  # Single date or list of dates
    countShiftTypes: str | list[str]  # Single shift type ID or list
    countShiftTypeCoefficients: list[tuple[str, int]] | None = None
    expression: str | list[str]  # Single mathematical expression or list of mathematical expressions
    target: int | list[int]  # Single target value or list of target values
    weight: int | float = Field(default=-1)  # For float can only be .inf or -.inf

    @field_validator("weight")
    @classmethod
    def validate_weight_field(cls, v):
        return validate_weight(v)


class ShiftAffinityPreference(BasePreference):
    model_config = ConfigDict(extra="forbid")
    type: Annotated[str, Field(pattern=f"^{SHIFT_AFFINITY}$")] = SHIFT_AFFINITY
    description: str | None = None
    date: (int | str | datetime.date) | list[int | str | datetime.date]  # Single date or list of dates
    people1: list[int | str | list[int | str]]  # First person ID list or nested
    people2: list[int | str | list[int | str]]  # Second person ID list or nested
    shiftTypes: list[str | list[str]]  # Shift type ID list or nested
    weight: int | float = Field(default=1)  # For float can only be .inf or -.inf

    @field_validator("weight")
    @classmethod
    def validate_weight_field(cls, v):
        return validate_weight(v)


class _FrozenMapping(Mapping):
    """Fast, pickle-safe mapping that rejects public mutation."""

    __slots__ = ("_data",)

    def __init__(self, data):
        object.__setattr__(self, "_data", MappingProxyType(dict(data)))

    def __setattr__(self, _name, _value):
        raise TypeError(f"{type(self).__name__} is immutable")

    def __delattr__(self, _name):
        raise TypeError(f"{type(self).__name__} is immutable")

    def __getitem__(self, key):
        return self._data[key]

    def __iter__(self):
        return iter(self._data)

    def __len__(self):
        return len(self._data)

    def copy(self):
        return self

    def __copy__(self):
        return self

    def __deepcopy__(self, _memo):
        return self

    def __reduce__(self):
        return type(self), (dict(self._data),)


@dataclass(frozen=True)
class CompiledShiftRequestDateTarget:
    """Concrete dates and original selector shape for one request target."""

    dates: tuple[int, ...]
    request_shape: str


@dataclass(frozen=True)
class CompiledShiftRequest:
    """Resolved selectors used to build and export a shift request."""

    people: tuple[int, ...]
    dates: tuple[int, ...]
    shift_types: tuple[int, ...]
    date_targets: tuple[CompiledShiftRequestDateTarget, ...]
    requested_shift_type: str


@dataclass(frozen=True)
class CompiledPatternElement:
    """One resolved succession pattern element."""

    shift_types: tuple[int, ...]
    matches_all_working_shifts: bool


@dataclass(frozen=True)
class CompiledShiftTypeSuccessions:
    """Resolved selectors used by a succession preference."""

    people: tuple[int, ...]
    dates: tuple[int, ...]
    date_set: frozenset[int]  # Same dates optimized for succession window membership checks.
    pattern: tuple[CompiledPatternElement, ...]


@dataclass(frozen=True)
class CompiledShiftTypeRequirements:
    """Resolved staffing equations and optional eligibility selector."""

    dates: tuple[int, ...]
    shift_type_groups: tuple[tuple[int, ...], ...]
    coefficients: tuple[tuple[int, int], ...]
    qualified_people: tuple[int, ...] | None


@dataclass(frozen=True)
class CompiledShiftCount:
    """Resolved inputs used by a shift count preference."""

    people: tuple[int, ...]
    dates: tuple[int, ...]
    shift_types: tuple[int, ...]
    coefficients: tuple[tuple[int, int], ...]
    expressions: tuple[str, ...]
    targets: tuple[int, ...]


@dataclass(frozen=True)
class CompiledShiftAffinity:
    """Resolved selector groups used by a shift affinity preference."""

    dates: tuple[int, ...]
    people1_groups: tuple[tuple[int, ...], ...]
    people2_groups: tuple[tuple[int, ...], ...]
    shift_type_groups: tuple[tuple[int, ...], ...]


CompiledPreference = (
    CompiledShiftRequest
    | CompiledShiftTypeSuccessions
    | CompiledShiftTypeRequirements
    | CompiledShiftCount
    | CompiledShiftAffinity
    | None
)


@dataclass(frozen=True)
class CompiledCountCheck:
    """A person or date measured against one scheduling preference."""

    preference_index: int
    index: int
    target: int
    staffing_group: tuple[int, ...] = ()


@dataclass(frozen=True)
class CompiledExportFormattingRule:
    """Resolved selectors for one export formatting rule."""

    rule: ExportFormattingRule
    people: tuple[int, ...] = ()
    dates: tuple[int, ...] = ()
    shift_types: tuple[int, ...] = ()
    count_checks: tuple[CompiledCountCheck, ...] = ()


@dataclass(frozen=True)
class CompiledExportExtraColumn:
    """Selected dates and weights for one count column."""

    rule: ExportExtraColumn
    dates: tuple[int, ...]
    display_counts: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class CompiledExportExtraRow:
    """Selected people and weights for one count row."""

    rule: ExportExtraRow
    people: tuple[int, ...]
    display_counts: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class CompiledExportLeadingColumn:
    """One column entry that is not a count, with its value for each person if applicable."""

    rule: (
        ExportPersonIdColumn
        | ExportPeopleDisplayColumn
        | ExportHistoryColumn
        | ExportFreezeColumn
        | ExportDatesColumn
        | ExportEmptyColumn
    )
    values: tuple[str, ...] = ()


@dataclass(frozen=True)
class CompiledExport:
    """Workbook rules in display order with their resolved selectors."""

    shift_display: Mapping[int, str]
    # Plain output ignores custom shift display rules and uses the default rules.
    default_shift_display: Mapping[int, str]
    columns: tuple[CompiledExportLeadingColumn | CompiledExportExtraColumn, ...]
    formatting: tuple[CompiledExportFormattingRule, ...]
    rows: tuple[CompiledExportExtraRow | ExportRowBlock, ...]


@dataclass(frozen=True)
class CompiledScheduleSpec:
    """Validated, index-based Schedule Spec shared by downstream phases."""

    dates: tuple[datetime.date, ...]
    map_sid_s: Mapping[str, tuple[int, ...]]
    map_pid_p: Mapping[str, tuple[int, ...]]
    map_did_d: Mapping[str, tuple[int, ...]]
    histories: tuple[tuple[int, ...] | None, ...]
    preferences: tuple[CompiledPreference, ...]
    export: CompiledExport

    def __deepcopy__(self, _memo):
        """Reuse this immutable snapshot when Pydantic deep-copies its model."""
        return self


class ScheduleSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    _compiled_schedule_spec: CompiledScheduleSpec = PrivateAttr()

    appVersion: str | None = None
    apiVersion: str
    description: str | None = None
    dates: DateContainer
    people: PeopleContainer
    shiftTypes: ShiftTypesContainer
    preferences: list[
        MaxOneShiftPerDayPreference
        | ShiftRequestPreference
        | ShiftTypeSuccessionsPreference
        | ShiftTypeRequirementsPreference
        | ShiftCountPreference
        | ShiftAffinityPreference
    ]
    export: ExportConfig = Field(default_factory=ExportConfig)

    @model_validator(mode="before")
    @classmethod
    def fall_back_to_default_export_layout(cls, data):
        return discard_legacy_export_layout(data)

    @model_validator(mode="after")
    def validate_model(self) -> Self:
        # Validate preferences
        required_prefs = {AT_MOST_ONE_SHIFT_PER_DAY}
        found_prefs = {pref.type for pref in self.preferences}
        missing = required_prefs - found_prefs
        if missing:
            raise ValueError(f"Missing required preferences: {missing}")

        # Validate dates
        if self.dates.range.endDate < self.dates.range.startDate:
            raise ValueError("enddate must be after or equal to startdate")

        # Validate duplicate IDs and reserved IDs
        shift_type_reserved_ids = {k.upper() for k in {ALL, OFF}}
        shift_type_ids = set()
        shift_type_group_ids = set()
        for shift_type in self.shiftTypes.items:
            if str(shift_type.id) in shift_type_ids:
                raise ValueError(f"Duplicated shift type ID: {shift_type.id!r}")
            if str(shift_type.id).upper() in shift_type_reserved_ids:
                raise ValueError(
                    f"Shift type ID {shift_type.id!r} cannot be one of the reserved values: {shift_type_reserved_ids}"
                )
            shift_type_ids.add(str(shift_type.id))
        for group in self.shiftTypes.groups:
            if group.id in shift_type_ids or group.id in shift_type_group_ids:
                raise ValueError(f"Duplicated shift type group (or shift type) ID: {group.id!r}")
            if str(group.id).upper() in shift_type_reserved_ids:
                raise ValueError(
                    f"Shift type group ID {group.id!r} cannot be one of the reserved values: {shift_type_reserved_ids}"
                )
            shift_type_group_ids.add(group.id)

        # Validate duplicate IDs and reserved IDs
        people_reserved_ids = {k.upper() for k in {ALL}}
        person_and_group_ids = set()
        for person in self.people.items:
            if str(person.id) in person_and_group_ids:
                raise ValueError(f"Duplicated person ID: {person.id!r}")
            if str(person.id).upper() in people_reserved_ids:
                raise ValueError(f"Person ID {person.id!r} cannot be one of the reserved values: {people_reserved_ids}")
            for history_shift_type_id in person.history or []:
                if history_shift_type_id == ALL:
                    raise ValueError(f"History must not include 'ALL', but got {history_shift_type_id!r}")
                if history_shift_type_id in shift_type_group_ids:
                    raise ValueError(f"History must not include group ID, but got {history_shift_type_id!r}")
                if history_shift_type_id != OFF and history_shift_type_id not in shift_type_ids:
                    raise ValueError(f"Unknown shift type ID in history: {history_shift_type_id!r}")
            person_and_group_ids.add(str(person.id))
        for group in self.people.groups:
            if group.id in person_and_group_ids:
                raise ValueError(f"Duplicated people group (or person) ID: {group.id!r}")
            if str(group.id).upper() in people_reserved_ids:
                raise ValueError(
                    f"People group ID {group.id!r} cannot be one of the reserved values: {people_reserved_ids}"
                )
            person_and_group_ids.add(group.id)

        # Validate dates
        if self.dates.items:
            raise ValueError("dates.items is not allowed since it is automatically generated from dates.range")
        date_reserved_ids = {k.upper() for k in MAP_WEEKDAY_TO_STR} | {k.upper() for k in MAP_DATE_KEYWORD_TO_FILTER}
        date_group_ids = set()
        for group in self.dates.groups:
            if group.id in date_group_ids:
                raise ValueError(f"Duplicated date group ID: {group.id!r}")
            if str(group.id).upper() in date_reserved_ids:
                raise ValueError(
                    f"Date group ID {group.id!r} cannot be one of the reserved values: {date_reserved_ids}"
                )
            if utils.is_date_selector_shape(group.id):
                raise ValueError(f"Date group ID {group.id!r} cannot look like a date or date range expression")
            date_group_ids.add(group.id)

        self._compiled_schedule_spec = _validate_and_compile_schedule_spec(self)
        return self

    @property
    def compiled_schedule_spec(self) -> CompiledScheduleSpec:
        """Return the compiled snapshot of the values seen during validation."""
        return self._compiled_schedule_spec


def _build_reference_index(
    item_ids: Iterable[int | str],
    groups: Sequence[PeopleGroup | ShiftTypeGroup],
    reserved: Mapping[str, tuple[int, ...]],
    reference_name: str,
) -> dict[str, tuple[int, ...]]:
    """Expand ordered item and group IDs into concrete index tuples.

    Item IDs map directly to their indices. The caller seeds reserved
    selectors such as ALL and OFF. Groups can reference items or earlier
    groups, and each group is flattened and deduplicated.
    """
    reference_map: dict[str, tuple[int, ...]] = {str(item_id): (index,) for index, item_id in enumerate(item_ids)}
    reference_map.update(reserved)
    for group in groups:
        expanded = set()
        for member in group.members:
            if str(member) not in reference_map:
                raise ValueError(f"Unknown {reference_name} ID: {member}")
            expanded.update(reference_map[str(member)])
        reference_map[group.id] = tuple(sorted(expanded))
    return reference_map


def _build_date_index(data: ScheduleSpec) -> tuple[tuple[datetime.date, ...], dict[str, tuple[int, ...]]]:
    """Generate dates and expand every supported date selector.

    Concrete YYYY-MM-DD values map to date indices. Keywords and weekdays are
    added before date groups so groups can reference and flatten them. Date
    groups are deduplicated by ``parse_dates``.
    """
    date_range = data.dates.range
    n_days = (date_range.endDate - date_range.startDate).days + 1
    dates = tuple(date_range.startDate + datetime.timedelta(days=index) for index in range(n_days))
    date_map: dict[str, tuple[int, ...]] = {str(date): (index,) for index, date in enumerate(dates)}
    for keyword, predicate in MAP_DATE_KEYWORD_TO_FILTER.items():
        date_map[keyword] = tuple(index for index, date in enumerate(dates) if predicate(date))
    for weekday_index, keyword in enumerate(MAP_WEEKDAY_TO_STR):
        date_map[keyword] = tuple(index for index, date in enumerate(dates) if date.weekday() == weekday_index)
    for group in data.dates.groups:
        date_map[group.id] = tuple(utils.parse_dates(group.members, date_map, date_range))
    return dates, date_map


def _compile_nested_groups(value, parser):
    """Resolve each top-level nested selector into one concrete group.

    Shift affinity treats every top-level people or shift selector as one
    group. Nested selectors combine multiple IDs within that group. The parser
    rejects unknown leaf IDs while preserving these supported shapes.
    """
    groups = []
    for selector in value:
        members = selector if isinstance(selector, list) else [selector]
        groups.append(tuple(parser(members)))
    return tuple(groups)


def _compile_shift_requirement_groups(value, shift_map):
    """Normalize requirement selectors into concrete staffing equations.

    Each inner tuple is one staffing equation. A group selector expands inside
    that equation, while separate top-level selectors create separate
    equations. Examples:

    - ``D`` or ``[D]`` becomes ``[[D]]``.
    - ``ALL``, ``[ALL]``, or ``[[ALL]]`` becomes ``[[D, E, N]]``.
    - ``Group(D, E)`` or ``[Group(D, E)]`` becomes ``[[D, E]]``.
    - ``[D, E]`` becomes ``[[D], [E]]``.
    - ``[[D, E]]`` becomes ``[[D, E]]``.
    """
    selectors = value if isinstance(value, list) else [value]
    return tuple(
        tuple(utils.parse_sids(selector if isinstance(selector, list) else [selector], shift_map))
        for selector in selectors
    )


def _compile_coefficients(entries, selected, shift_map, label, selection_name):
    """Validate and resolve coefficients for a selected shift set."""
    coefficients = dict.fromkeys(selected, 1)
    covered = set()
    for shift_type_id, coefficient in entries or []:
        if coefficient < 1:
            raise ValueError(f"{label} for '{shift_type_id}' must be at least 1.")
        if str(shift_type_id) not in shift_map:
            raise ValueError(f"Unknown shift type ID: {shift_type_id}")
        expanded = set(shift_map[str(shift_type_id)])
        if not expanded.issubset(selected):
            raise ValueError(f"{label} for '{shift_type_id}' must be covered by {selection_name}.")
        if covered.intersection(expanded):
            raise ValueError(f"Duplicate {label.lower()} for '{shift_type_id}'.")
        covered.update(expanded)
        for shift_type in expanded:
            coefficients[shift_type] = coefficient
    return tuple(sorted(coefficients.items()))


def _classify_shift_request_shape(data, dates, person_target, date_target, parsed_dates):
    """Classify a request using its original selector granularity."""
    person_item_ids = {str(person.id) for person in data.people.items}
    people_group_ids = {group.id for group in data.people.groups}
    date_item_ids = {str(date) for date in dates}
    date_group_ids = {group.id for group in data.dates.groups}
    date_keyword_ids = set(MAP_DATE_KEYWORD_TO_FILTER) | set(MAP_WEEKDAY_TO_STR)

    if str(person_target) in person_item_ids:
        person_shape = "person-item"
    elif str(person_target) in people_group_ids:
        person_shape = "people-group"
    else:
        return "unknown"

    date_id = str(date_target)
    if date_id in date_item_ids:
        date_shape = "date-item"
    elif date_id in date_group_ids or date_id in date_keyword_ids:
        date_shape = "date-group"
    else:
        date_shape = "date-item" if len(parsed_dates) == 1 else "date-group"
    return f"{person_shape}-to-{date_shape}"


def _compile_shift_request(data, preference, people_map, shift_map, date_map, dates):
    """Validate and resolve a shift request without losing target shape.

    Frontend edits compact real date items together, while date groups remain
    separate preferences so overlapping groups can stack. Older YAML can still
    mix targets in ``preference.date``. Each original target therefore retains
    its item or group shape before expansion to concrete schedule dates. Export
    formatting uses that original shape when matching request conditions.
    """
    people = tuple(utils.parse_pids(preference.person, people_map))
    shift_types = tuple(utils.parse_sids(preference.shiftType, shift_map))
    person_targets = utils.ensure_list(preference.person)
    date_targets = utils.ensure_list(preference.date)
    shift_type_targets = utils.ensure_list(preference.shiftType)
    compiled_date_targets = []
    for date_target in date_targets:
        parsed_dates = tuple(utils.parse_dates(date_target, date_map, data.dates.range))
        request_shape = "unknown"
        if len(person_targets) == 1 and len(shift_type_targets) == 1:
            request_shape = _classify_shift_request_shape(
                data,
                dates,
                person_targets[0],
                date_target,
                parsed_dates,
            )
        compiled_date_targets.append(CompiledShiftRequestDateTarget(parsed_dates, request_shape))
    resolved_dates = tuple(sorted({date for target in compiled_date_targets for date in target.dates}))
    return CompiledShiftRequest(
        people=people,
        dates=resolved_dates,
        shift_types=shift_types,
        date_targets=tuple(compiled_date_targets),
        requested_shift_type=", ".join(str(target) for target in shift_type_targets),
    )


def _compile_preference(data, preference, people_map, shift_map, date_map, dates):
    """Validate and resolve one preference into solver-ready indices."""
    all_dates = tuple(range(len(dates)))
    if isinstance(preference, MaxOneShiftPerDayPreference):
        return None
    if isinstance(preference, ShiftRequestPreference):
        return _compile_shift_request(data, preference, people_map, shift_map, date_map, dates)
    if isinstance(preference, ShiftTypeSuccessionsPreference):
        people = tuple(utils.parse_pids(preference.person, people_map))
        if not preference.pattern:
            raise ValueError("Pattern must not be empty")
        # Convert each possibly nested pattern element into concrete shift IDs.
        pattern = tuple(
            CompiledPatternElement(
                shift_types=shift_types,
                matches_all_working_shifts=utils.is_ss_equivalent_to_all(shift_types, len(data.shiftTypes.items)),
            )
            for shift_types in _compile_nested_groups(
                preference.pattern,
                lambda members: utils.parse_sids(members, shift_map),
            )
        )
        # An omitted date selector applies the pattern to the full date range.
        selected_dates = (
            tuple(utils.parse_dates(preference.date, date_map, data.dates.range))
            if preference.date is not None
            else all_dates
        )
        return CompiledShiftTypeSuccessions(
            people=people,
            dates=selected_dates,
            date_set=frozenset(selected_dates),
            pattern=pattern,
        )
    if isinstance(preference, ShiftTypeRequirementsPreference):
        shift_groups = _compile_shift_requirement_groups(preference.shiftType, shift_map)
        if not shift_groups or any(not group for group in shift_groups):
            raise ValueError(f"Non-empty shift types are required, but got {preference.shiftType}")
        if any(OFF_sid in group for group in shift_groups):
            raise ValueError(
                "'OFF' is not allowed in shift type requirement preferences. "
                "To specify a zero-shift day, define an ALL shift type for that date "
                "with requiredNumPeople set to 0."
            )
        if preference.shiftTypeCoefficients and len(shift_groups) != 1:
            raise ValueError(
                "Shift type requirement coefficients are only supported when shiftType normalizes to one "
                "requirement group."
            )
        selected_shift_types = set().union(*shift_groups)
        coefficients = _compile_coefficients(
            preference.shiftTypeCoefficients,
            selected_shift_types,
            shift_map,
            "Shift type requirement coefficient",
            "shiftType",
        )
        if preference.preferredNumPeople is not None and preference.weight in {math.inf, -math.inf}:
            raise ValueError(
                f"Infinity weights are not allowed for {SHIFT_TYPE_REQUIREMENT} with 'preferredNumPeople'. "
                "Use 'requiredNumPeople' instead to enforce hard constraints."
            )
        qualified_people = (
            tuple(utils.parse_pids(preference.qualifiedPeople, people_map))
            if preference.qualifiedPeople is not None
            else None
        )
        selected_dates = (
            tuple(utils.parse_dates(preference.date, date_map, data.dates.range))
            if preference.date is not None
            else all_dates
        )
        return CompiledShiftTypeRequirements(
            dates=selected_dates,
            shift_type_groups=shift_groups,
            coefficients=coefficients,
            qualified_people=qualified_people,
        )
    if isinstance(preference, ShiftCountPreference):
        people = tuple(utils.parse_pids(preference.person, people_map))
        selected_dates = tuple(utils.parse_dates(preference.countDates, date_map, data.dates.range))
        shift_types = tuple(utils.parse_sids(preference.countShiftTypes, shift_map))
        if not shift_types:
            raise ValueError(f"Non-empty count shift types are required, but got {preference.countShiftTypes}")
        coefficients = _compile_coefficients(
            preference.countShiftTypeCoefficients,
            set(shift_types),
            shift_map,
            "Shift count coefficient",
            "countShiftTypes",
        )
        expressions = tuple(utils.ensure_list(preference.expression))
        targets = tuple(utils.ensure_list(preference.target))
        if len(expressions) != len(targets):
            raise ValueError(
                f"Number of expressions ({len(expressions)}) must match number of targets ({len(targets)})"
            )
        if not expressions:
            raise ValueError("Expression must not be empty")
        for expression in expressions:
            if expression not in SUPPORTED_SHIFT_COUNT_EXPRESSIONS:
                raise ValueError(
                    f"Unsupported expression: {expression}. "
                    f"Supported expressions are: {sorted(SUPPORTED_SHIFT_COUNT_EXPRESSIONS)}"
                )
            if expression == "|x - T|^2":
                if preference.weight == math.inf:
                    raise ValueError(f"'.inf' weights are not allowed for shift count with '{expression}'.")
                if preference.weight != -math.inf and preference.weight > 0:
                    raise ValueError(f"Weight must be non-positive for shift count with '{expression}'.")
        for target in targets:
            if target < 0:
                raise ValueError(f"Target must be non-negative, but got {target}")
        return CompiledShiftCount(
            people=people,
            dates=selected_dates,
            shift_types=shift_types,
            coefficients=coefficients,
            expressions=expressions,
            targets=targets,
        )
    if isinstance(preference, ShiftAffinityPreference):
        selected_dates = tuple(utils.parse_dates(preference.date, date_map, data.dates.range))
        if not preference.people1 or not preference.people2:
            raise ValueError("Shift affinity people selections must not be empty")
        if not preference.shiftTypes:
            raise ValueError("Shift affinity shift types must not be empty")
        return CompiledShiftAffinity(
            dates=selected_dates,
            # Each people1 element becomes one resolved person group.
            people1_groups=_compile_nested_groups(
                preference.people1,
                lambda members: utils.parse_pids(members, people_map),
            ),
            # Each people2 element becomes one resolved person group.
            people2_groups=_compile_nested_groups(
                preference.people2,
                lambda members: utils.parse_pids(members, people_map),
            ),
            # Each shiftTypes element becomes one resolved shift group.
            shift_type_groups=_compile_nested_groups(
                preference.shiftTypes,
                lambda members: utils.parse_sids(members, shift_map),
            ),
        )
    raise TypeError(f"Unsupported preference model: {type(preference).__name__}")


def _expand_export_entries(entries, defaults):
    for entry in entries:
        if isinstance(entry, ExportDefaults):
            yield from defaults
        else:
            yield entry.model_copy(deep=True)


def resolve_leading_columns(
    columns: Sequence[ExportLeadingColumn | ExportDefaults] | None,
    defaults: Sequence[ExportLeadingColumn] = DEFAULT_LEADING_COLUMNS,
) -> tuple[ExportLeadingColumn, ...]:
    if columns is None:
        return tuple(defaults)
    has_explicit_freeze = any(isinstance(column, ExportFreezeColumn) for column in columns)
    defaults = tuple(column for column in defaults if column.type != "freeze" or not has_explicit_freeze)
    return tuple(_expand_export_entries(columns, defaults))


def _compile_shift_display(rules, shift_map):
    shift_display = {}
    for rule in rules:
        for shift in utils.parse_sids(rule.shiftTypes, shift_map):
            shift_display[shift] = rule.displayValue
    return _FrozenMapping(shift_display)


def _default_count_styles(preferences, columns, rows):
    """Tie generated Compact totals to the example's labeled preferences when present."""
    styles = []
    # D Count also shows senior shifts, so it compares with the sum of the regular and senior targets.
    # A style appears when its count exists and a preference has its first label.
    for axis, header, labels in (
        ("column", "OFF (Total)", ["total off target"]),
        ("column", "OFF (FREEDAY)", ["freeday off target"]),
        ("row", "Senior D", ["day senior staffing"]),
        ("row", "Senior E", ["evening senior staffing"]),
        ("row", "Senior N", ["night senior staffing"]),
        ("row", "D Count", ["day regular staffing", "day senior staffing"]),
        ("row", "E Count", ["evening regular staffing", "evening senior staffing"]),
        ("row", "N Count", ["night regular staffing", "night senior staffing"]),
    ):
        entries = columns if axis == "column" else rows
        preference_type = ShiftCountPreference if axis == "column" else ShiftTypeRequirementsPreference
        if sum(entry.rule.header == header for entry in entries) != 1 or not any(
            isinstance(pref, preference_type) and labels[0] in (pref.labels or ()) for pref in preferences
        ):
            continue
        condition = ExportCountCondition(
            type="shiftCount" if axis == "column" else "shiftTypeRequirement",
            labels=labels,
            compare="below",
            compareTo=None if axis == "column" else "preferred",
            reduction="sum" if len(labels) > 1 else None,
        )
        cls = ExportDateFormattingRule if axis == "column" else ExportPersonFormattingRule
        styles.append(
            cls.model_validate(
                {
                    "type": axis,
                    "description": COUNT_ALERT_DESCRIPTION,
                    "matchHeader": header,
                    "fontColor": COUNT_ALERT_FONT_COLOR,
                    "bold": True,
                    "alert": True,
                    "when": [condition],
                }
            )
        )
    return styles


def _compile_count_checks(rule, preferences, compiled_preferences, columns, rows, *, generated=False):
    header = rule.matchHeader
    condition = rule.when[0]
    # A Compact style comes from Defaults, so the error says where it comes from.
    style = f"The {'Nurse ward (compact) ' if generated else ''}style rule for the count {rule.type} '{header}'"
    kind = "shift count" if condition.type == "shiftCount" else "shift type requirement"

    def target(index):
        labels = [f"'{label}'" for label in condition.labels if label in (preferences[index].labels or ())]
        return (
            f"the {kind} with the label{'s' if len(labels) > 1 else ''} {' and '.join(labels)} (preferences[{index}])"
        )

    matches = [entry for entry in (columns if rule.type == "column" else rows) if entry.rule.header == header]
    if len(matches) != 1:
        raise ValueError(
            f"{style} needs exactly one count {rule.type} with that header. Found {len(matches)}. "
            "Change the Match Header of the style rule or the count headers."
        )
    entry = matches[0]
    checks = {}
    first_match = None
    for index, (pref, compiled) in enumerate(zip(preferences, compiled_preferences, strict=True)):
        if condition.type == "shiftCount" and isinstance(pref, ShiftCountPreference):
            if not set(condition.labels).intersection(pref.labels or ()):
                continue
            if set(compiled.dates) != set(entry.dates) or len(compiled.targets) != 1:
                raise ValueError(
                    f"{style} compares it with {target(index)}. That shift count must count the same dates as "
                    "the column and have one target. Change the shift count or remove the label."
                )
            check_indices = compiled.people
            count_target = compiled.targets[0]
            group = ()
        elif condition.type == "shiftTypeRequirement" and isinstance(pref, ShiftTypeRequirementsPreference):
            if not set(condition.labels).intersection(pref.labels or ()):
                continue
            if len(compiled.shift_type_groups) != 1:
                raise ValueError(
                    f"{style} compares it with {target(index)}. That requirement must name one shift type or one "
                    "aggregate group. Change the requirement or remove the label."
                )
            check_indices = compiled.dates
            count_target = pref.requiredNumPeople
            if condition.compareTo == "preferred" and pref.preferredNumPeople is not None:
                count_target = pref.preferredNumPeople
            group = compiled.shift_type_groups[0]
        else:
            continue
        if first_match is None:
            first_match = index
        for check_index in check_indices:
            if check_index in checks and condition.reduction is None:
                # A generated Compact style cannot be edited, so its fix changes the preferences.
                fix = "Remove the label from one of them."
                if not generated:
                    fix = f"Set 'reduction: sum' to add them, or {fix[0].lower()}{fix[1:]}"
                first = target(checks[check_index][0].preference_index)
                raise ValueError(
                    f"{style} finds several targets for one count cell: {first} and {target(index)}. {fix}"
                )
            checks.setdefault(check_index, []).append(CompiledCountCheck(index, check_index, count_target, group))
    if not checks:
        if first_match is not None:
            scope = "people" if condition.type == "shiftCount" else "dates"
            raise ValueError(
                f"{style} matches {target(first_match)}, but the matching {kind} selections contain no {scope}. "
                f"Select {scope} in a matching {kind} or change the style rule."
            )
        labels = " or ".join(f"'{label}'" for label in condition.labels)
        raise ValueError(
            f"{style} needs a {kind} with the label {labels}, but no {kind} has "
            f"{'any of them' if len(condition.labels) > 1 else 'it'}. Add the label to a {kind} or change the style rule."
        )
    return tuple(check for cell_checks in checks.values() for check in cell_checks)


def _compile_export(data, people_map, shift_map, date_map, preferences):
    """Expand defaults and resolve export references against the current Schedule Spec."""
    export = data.export
    shift_type_ids = [item.id for item in data.shiftTypes.items]
    shift_group_ids = [group.id for group in data.shiftTypes.groups]
    default_shift_display = _compile_shift_display(DEFAULT_SHIFT_DISPLAY, shift_map)
    template_shift_display = [
        ExportShiftDisplayRule.model_validate(rule)
        for rule in generate_default_shift_display(export.template, shift_type_ids, shift_group_ids)
    ]
    shift_display = _compile_shift_display(
        template_shift_display
        if export.shiftDisplay is None
        else _expand_export_entries(export.shiftDisplay, template_shift_display),
        shift_map,
    )
    leading_defaults = tuple(
        _LEADING_COLUMN_ADAPTER.validate_python(column)
        for column in generate_default_leading_columns(export.template, [group.id for group in data.people.groups])
    )
    original_ids = {s: str(item.id) for s, item in enumerate(data.shiftTypes.items)}
    original_ids[OFF_sid] = OFF
    labels = {s: shift_display.get(s, shift_id) for s, shift_id in original_ids.items()}
    # Expand the column Defaults except for the counts, which can depend on the Role column.
    column_entries = (
        resolve_leading_columns(export.leadingColumns, leading_defaults)
        if export.columns is None
        else [
            column
            for entry in export.columns
            for column in (leading_defaults if isinstance(entry, ExportDefaults) else (entry,))
        ]
    )
    role_columns = [
        column
        for column in column_entries
        if isinstance(column, ExportPeopleDisplayColumn) and column.header == WARD_ROLE_HEADER
    ]
    role_values = [rule.displayValue for rule in role_columns[0].peopleDisplay] if len(role_columns) == 1 else None
    defaults = ExportConfig(formatting=[], extraColumns=[], extraRows=[])
    default_rows: list[ExportExtraRow | ExportRowBlock] = []
    if any(
        isinstance(entry, ExportDefaults | ExportDefaultCounts)
        for section in (
            export.formatting,
            export.columns if export.columns is not None else export.extraColumns,
            export.rows if export.rows is not None else export.extraRows,
        )
        for entry in section
    ):
        generated = generate_export_defaults(
            shift_type_ids,
            shift_group_ids,
            {group.id for group in data.dates.groups},
            display_values_by_id={
                key: list(dict.fromkeys(labels[s] for s in members)) for key, members in shift_map.items()
            },
            template=export.template,
            role_values=role_values,
        )
        default_rows = _DEFAULT_ROWS_ADAPTER.validate_python(generated.pop("extraRows"))
        defaults = ExportConfig.model_validate(generated)

    def display_counts(rule: ExportExtraColumn | ExportExtraRow) -> tuple[tuple[str, int], ...]:
        if rule.countDisplayValues is not None:
            weights = dict(rule.countDisplayValueCoefficients or ())
            return tuple((value, weights.get(value, 1)) for value in dict.fromkeys(rule.countDisplayValues))
        selected = set(utils.parse_sids(rule.countShiftTypes or [], shift_map))
        weights = _compile_coefficients(
            getattr(rule, "countShiftTypeCoefficients", None),
            selected,
            shift_map,
            "Export extra column coefficient",
            "countShiftTypes",
        )
        return resolve_legacy_export_count(dict(weights), labels, original_ids)

    def compile_column(column):
        if isinstance(column, ExportExtraColumn):
            return CompiledExportExtraColumn(
                rule=column,
                dates=tuple(utils.parse_dates(column.countDates, date_map, data.dates.range)),
                display_counts=display_counts(column),
            )
        values = ()
        if isinstance(column, ExportPeopleDisplayColumn):
            person_values = [""] * len(data.people.items)
            for rule in column.peopleDisplay:
                for target in rule.people:
                    if str(target) not in people_map:
                        raise ValueError(f"Invalid person identifier '{target}' in export people display rule")
                for p in utils.parse_pids(rule.people, people_map):
                    person_values[p] = rule.displayValue
            values = tuple(person_values)
        return CompiledExportLeadingColumn(column, values)

    if export.columns is None:
        count_columns = list(_expand_export_entries(export.extraColumns, defaults.extraColumns))
        columns = [
            *column_entries,
            ExportDatesColumn(type="dates"),
            *([ExportEmptyColumn(type="empty"), *count_columns] if count_columns else []),
        ]
    else:
        columns = []
        has_explicit_freeze = any(isinstance(column, ExportFreezeColumn) for column in export.columns)
        for entry in export.columns:
            if isinstance(entry, ExportDefaults):
                columns.extend(
                    column for column in leading_defaults if column.type != "freeze" or not has_explicit_freeze
                )
                columns.append(ExportDatesColumn(type="dates"))
                if defaults.extraColumns:
                    columns.append(ExportEmptyColumn(type="empty"))
                    columns.extend(defaults.extraColumns)
            elif isinstance(entry, ExportDefaultCounts):
                columns.extend(defaults.extraColumns)
            else:
                columns.append(entry)
    rows: list[CompiledExportExtraRow | ExportRowBlock] = []
    default_count_layout = (_EMPTY_ROW, _DEFAULT_COUNT_ROWS) if default_rows else ()
    freeze_layout = () if any(row.type == "freeze" for row in export.rows or ()) else (_FREEZE_ROWS,)
    has_explicit_results = any(row.type == "optimization results" for row in export.rows or ())
    results_layout = (
        () if export.template == NURSE_WARD_COMPACT or has_explicit_results else (_OPTIMIZATION_RESULTS_ROWS,)
    )
    default_row_layout = (
        _HEADER_ROWS,
        *freeze_layout,
        _PEOPLE_ROWS,
        *results_layout,
        *default_count_layout,
        _EMPTY_ROW,
        _LEGEND_ROWS,
    )
    if export.rows is not None:
        row_entries = _expand_export_entries(export.rows, default_row_layout)
    elif export.extraRows == [ExportDefaults(type="defaults")]:
        row_entries = default_row_layout
    else:
        count_rows = list(_expand_export_entries(export.extraRows, default_rows))
        row_entries = [
            *PLAIN_EXPORT_ROWS,
            *([_EMPTY_ROW, *count_rows] if count_rows else []),
            _EMPTY_ROW,
            _LEGEND_ROWS,
        ]
    display_headers = [column.header for column in columns if isinstance(column, ExportPeopleDisplayColumn)]
    for row_entry in row_entries:
        for entry in default_rows if isinstance(row_entry, ExportDefaultCounts) else [row_entry]:
            if isinstance(entry, ExportRowBlock):
                rows.append(entry)
            else:
                assert isinstance(entry, ExportExtraRow)
                if entry.countColumnValues is not None:
                    header = entry.countColumnValues.header
                    matches = display_headers.count(header)
                    if matches == 0:
                        raise ValueError(
                            f"Count row '{entry.header}' matches the column '{header}', "
                            "but no People Display column has this header."
                        )
                    if matches > 1:
                        raise ValueError(
                            f"Count row '{entry.header}' matches the column '{header}', "
                            f"but {matches} People Display columns have this header. Give them distinct headers."
                        )
                rows.append(
                    CompiledExportExtraRow(
                        rule=entry,
                        people=tuple(utils.parse_pids(entry.countPeople, people_map)),
                        display_counts=display_counts(entry),
                    )
                )
    formatting = []
    compiled_columns = tuple(compile_column(column) for column in columns)
    count_columns = [column for column in compiled_columns if isinstance(column, CompiledExportExtraColumn)]
    count_rows = [row for row in rows if isinstance(row, CompiledExportExtraRow)]
    default_styles = []
    if export.template == NURSE_WARD_COMPACT:
        default_styles = _default_count_styles(data.preferences, count_columns, count_rows)
    generated = [*defaults.formatting, *default_styles]
    for rule in _expand_export_entries(export.formatting, generated):
        people = ()
        dates = ()
        shift_types = ()
        if getattr(rule, "people", None) is not None:
            for target in rule.people:
                if str(target) not in people_map:
                    raise ValueError(
                        f"Invalid person identifier '{target}' in export formatting rule with type '{rule.type}'"
                    )
            people = tuple(utils.parse_pids(rule.people, people_map))
        if getattr(rule, "dates", None) is not None:
            dates = tuple(utils.parse_dates(rule.dates, date_map, data.dates.range))
        if getattr(rule, "shiftTypes", None) is not None:
            for target in rule.shiftTypes:
                if str(target) not in shift_map:
                    raise ValueError(
                        f"Invalid shift type identifier '{target}' in export formatting rule with type 'cell'"
                    )
            shift_types = tuple(utils.parse_sids(rule.shiftTypes, shift_map))
        for condition in (rule.when or ()) if isinstance(rule, ExportCellFormattingRule) else ():
            weight_range = condition.weightRange
            if weight_range is not None and len(weight_range) != 2:
                raise ValueError("export formatting shiftRequest weightRange must contain exactly two values")
            if weight_range is not None and any(
                isinstance(value, float) and math.isnan(value) for value in weight_range
            ):
                raise ValueError("export formatting shiftRequest weightRange values cannot be NaN")
            if weight_range is not None and weight_range[0] > weight_range[1]:
                raise ValueError(
                    "export formatting shiftRequest weightRange minimum must be less than or equal to maximum"
                )
        checks = ()
        if isinstance(rule, ExportCountTargetFormattingRule) and rule.matchHeader is not None:
            checks = _compile_count_checks(
                rule,
                data.preferences,
                preferences,
                count_columns,
                count_rows,
                generated=any(rule is style for style in default_styles),
            )
        formatting.append(CompiledExportFormattingRule(rule, people, dates, shift_types, checks))

    return CompiledExport(
        shift_display,
        default_shift_display,
        compiled_columns,
        tuple(formatting),
        tuple(rows),
    )


def _validate_and_compile_schedule_spec(data: ScheduleSpec) -> CompiledScheduleSpec:
    """Validate backend Schedule Spec semantics and compile reusable index-based data."""
    if data.apiVersion != "alpha":
        raise ValueError(f"Unsupported API version: {data.apiVersion}")

    # Map shift items to indices, add the ALL and OFF reserved selectors, then
    # flatten and deduplicate shift type groups.
    shift_ids = [item.id for item in data.shiftTypes.items]
    shift_map = _build_reference_index(
        shift_ids,
        data.shiftTypes.groups,
        {ALL: tuple(range(len(shift_ids))), OFF: (OFF_sid,)},
        "shift type",
    )
    # Map people to indices, add the ALL selector, then flatten and deduplicate
    # people groups.
    people_ids = [item.id for item in data.people.items]
    people_map = _build_reference_index(
        people_ids,
        data.people.groups,
        {ALL: tuple(range(len(people_ids)))},
        "person",
    )
    dates, date_map = _build_date_index(data)
    histories = tuple(
        None if person.history is None else tuple(shift_map[str(shift_type_id)][0] for shift_type_id in person.history)
        for person in data.people.items
    )
    preferences = tuple(
        _compile_preference(data, preference, people_map, shift_map, date_map, dates) for preference in data.preferences
    )
    compiled_export = _compile_export(data, people_map, shift_map, date_map, preferences)
    return CompiledScheduleSpec(
        dates=dates,
        map_sid_s=_FrozenMapping(shift_map),
        map_pid_p=_FrozenMapping(people_map),
        map_did_d=_FrozenMapping(date_map),
        histories=histories,
        preferences=preferences,
        export=compiled_export,
    )
