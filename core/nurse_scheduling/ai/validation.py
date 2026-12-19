"""Web frontend Schedule Spec validation for the AI Assistant service."""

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

from collections.abc import Sequence
from dataclasses import dataclass

from pydantic import ValidationError
from pydantic_core import ErrorDetails
from ruamel.yaml.error import YAMLError

from ..frontend_validation import FRONTEND_DATE_REFERENCE_ERROR, load_frontend_data
from ..loader import _load_yaml

# The assistant is reachable only from the web frontend, so it validates the
# frontend subset alone. The full backend Schedule Spec format accepts shapes the editor
# cannot represent, which would let the model produce unusable Schedule Specs.
MAX_VALIDATION_ISSUES = 20
MAX_ISSUE_MESSAGE_CHARS = 300
DOCUMENT_LOCATION = "(document)"


@dataclass(frozen=True)
class ScheduleSpecIssue:
    """One validation problem and the Schedule Spec path that reported it."""

    location: str
    message: str
    code: str | None = None


@dataclass(frozen=True)
class ScheduleSpecValidationResult:
    """Bounded validation outcome safe to hand back to the model."""

    valid: bool
    issues: tuple[ScheduleSpecIssue, ...] = ()
    omitted_issues: int = 0

    def render(self) -> str:
        """Describe the outcome as bounded text for prompts and tool results."""
        if self.valid:
            return "The Schedule Spec is valid for the web frontend editor."
        lines = [f"The Schedule Spec is invalid for the web frontend editor. Problems found: {len(self.issues)}."]
        lines.extend(f"- {issue.location}: {issue.message}" for issue in self.issues)
        if self.omitted_issues:
            lines.append(f"- {self.omitted_issues} further problems were not listed.")
        return "\n".join(lines)


def validate_frontend_schedule_spec_yaml(
    schedule_spec_yaml: str, max_bytes: int, *, allow_empty: bool = False
) -> ScheduleSpecValidationResult:
    """Validate one Schedule Spec against the shapes the web frontend can edit.

    Parsing bounds live in the shared loader. The frontend entry point also
    rejects aliases before building a model. Candidate edits can allow the empty
    editor state. Optimization still requires the complete backend Schedule Spec.
    """
    return schedule_spec_validation_result(
        frontend_schedule_spec_issues(schedule_spec_yaml, max_bytes, allow_empty=allow_empty)
    )


def frontend_schedule_spec_issues(
    schedule_spec_yaml: str, max_bytes: int, *, allow_empty: bool = False
) -> tuple[ScheduleSpecIssue, ...]:
    """Return every frontend problem without the reporting limit, or none when valid."""
    content = schedule_spec_yaml.encode("utf-8")
    if len(content) > max_bytes:
        return (ScheduleSpecIssue(DOCUMENT_LOCATION, f"Schedule Spec exceeds the limit of {max_bytes} bytes."),)
    try:
        load_frontend_data(content)
    except ValidationError as error:
        if allow_empty and _is_empty_schedule_spec(_load_yaml(content, reject_aliases=True)):
            return ()
        # ValidationError derives from ValueError, so it must be handled first.
        return tuple(_issue_from_error(entry) for entry in error.errors())
    except YAMLError as error:
        return (ScheduleSpecIssue(DOCUMENT_LOCATION, f"Schedule Spec is not readable YAML. {error}"),)
    except (TypeError, ValueError) as error:
        return (ScheduleSpecIssue(DOCUMENT_LOCATION, str(error)),)
    return ()


def schedule_spec_validation_result(issues: Sequence[ScheduleSpecIssue]) -> ScheduleSpecValidationResult:
    """Bound the reported problems, or report a valid Schedule Spec when there are none."""
    return _invalid(list(issues)) if issues else ScheduleSpecValidationResult(valid=True)


def _is_empty_schedule_spec(data: dict) -> bool:
    """Accept the empty editor state without accepting arbitrary incomplete data."""
    data = dict(data)
    app_version = data.pop("appVersion", None)
    if app_version is not None and not isinstance(app_version, str):
        return False
    if data.get("description") is None:
        data["description"] = ""
    for name in ("dates", "people", "shiftTypes"):
        container = data.get(name)
        if isinstance(container, dict):
            container = data[name] = dict(container)
            container.setdefault("groups", [])
            if name == "dates":
                container.setdefault("items", [])
    export = data.pop("export", {})
    if not isinstance(export, dict) or set(export) - {"formatting", "extraColumns", "extraRows", "rows"}:
        return False
    if "rows" in export and ("extraRows" in export or export["rows"] != [{"type": "defaults"}]):
        return False
    if any(value not in ([], [{"type": "defaults"}]) for value in export.values()):
        return False
    return data == {
        "apiVersion": "alpha",
        "description": "",
        "dates": {"range": {}, "items": [], "groups": []},
        "people": {"items": [], "groups": []},
        "shiftTypes": {"items": [], "groups": []},
        "preferences": [{"type": "at most one shift per day"}],
    }


def _invalid(issues: list[ScheduleSpecIssue]) -> ScheduleSpecValidationResult:
    """Bound the reported issues so one bad Schedule Spec cannot flood the prompt."""
    # The frontend validator reports at most one date reference error. Give it a
    # separate slot so removing it does not expose a preexisting issue.
    has_date_error = any(issue.code == FRONTEND_DATE_REFERENCE_ERROR for issue in issues)
    kept = issues[: MAX_VALIDATION_ISSUES + int(has_date_error)]
    bounded = tuple(ScheduleSpecIssue(issue.location, _bounded_message(issue.message), issue.code) for issue in kept)
    return ScheduleSpecValidationResult(valid=False, issues=bounded, omitted_issues=len(issues) - len(kept))


def _issue_from_error(entry: ErrorDetails) -> ScheduleSpecIssue:
    """Convert one Pydantic error entry into a located Schedule Spec issue."""
    return ScheduleSpecIssue(
        format_schedule_spec_location(entry.get("loc", ())), str(entry.get("msg", "Invalid value.")), entry.get("type")
    )


def new_schedule_spec_issues(
    before: Sequence[ScheduleSpecIssue],
    after: Sequence[ScheduleSpecIssue],
) -> tuple[ScheduleSpecIssue, ...]:
    """Report the problems an edit introduced, ignoring those already present.

    Pass complete issue lists. A bounded list can hide an existing problem until an
    edit fixes an earlier one, and that problem would then look new.
    """
    existing = {(issue.location, issue.message) for issue in before}
    return tuple(
        issue
        for issue in after
        if issue.code == FRONTEND_DATE_REFERENCE_ERROR or (issue.location, issue.message) not in existing
    )


def format_schedule_spec_location(location: Sequence[object]) -> str:
    """Render a Schedule Spec path such as `people.items[0].id` from its parts."""
    parts: list[str] = []
    for entry in location:
        if isinstance(entry, int):
            parts.append(f"[{entry}]")
        else:
            parts.append(f".{entry}" if parts else str(entry))
    return "".join(parts) or DOCUMENT_LOCATION


def _bounded_message(message: str) -> str:
    """Keep one message short enough to stay readable in a bounded result."""
    collapsed = " ".join(message.split())
    if len(collapsed) <= MAX_ISSUE_MESSAGE_CHARS:
        return collapsed
    return collapsed[: MAX_ISSUE_MESSAGE_CHARS - 3] + "..."
