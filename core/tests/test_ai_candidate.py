"""Tests for trusted review of complete AI schedule candidates."""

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

import difflib
import json
from io import StringIO

import pytest
from ruamel.yaml import YAML

from nurse_scheduling.ai.candidate import review_schedule_spec_candidate
from nurse_scheduling.ai.validation import MAX_VALIDATION_ISSUES

from .ai_test_helper import SCHEDULE_BYTE_LIMIT, base_schedule_payload, schedule_spec_yaml


def test_unchanged_candidate_creates_no_proposal():
    schedule = schedule_spec_yaml()

    review = review_schedule_spec_candidate(schedule, schedule, SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok
    assert review.proposal is None


def test_valid_candidate_creates_structural_proposal():
    base = schedule_spec_yaml()
    candidate = base.replace(
        "  - id: P1\n    description: ''",
        "  - id: P1\n    description: Head",
        1,
    )

    review = review_schedule_spec_candidate(base, candidate, SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok
    assert review.proposal is not None
    assert review.proposal.text == candidate
    assert "people.items[0].description" in review.proposal.diff.render()


def test_reset_to_empty_preserves_rule_and_allows_later_people_edits():
    from tests.ai.schema import FIXTURES

    empty = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    review = review_schedule_spec_candidate(schedule_spec_yaml(), empty, SCHEDULE_BYTE_LIMIT)
    assert review.outcome.ok
    assert review.proposal.text == empty
    without_rule = empty.replace("preferences:\n  - type: at most one shift per day", "preferences: []")
    restored = review_schedule_spec_candidate(schedule_spec_yaml(), without_rule, SCHEDULE_BYTE_LIMIT)
    assert restored.outcome.ok
    assert YAML(typ="safe").load(restored.proposal.text) == YAML(typ="safe").load(empty)
    edited = empty.replace("people:\n  items: []", "people:\n  items: [{id: Alice, description: ''}]")
    added = review_schedule_spec_candidate(empty, edited, SCHEDULE_BYTE_LIMIT)
    assert added.outcome.ok
    assert added.proposal.text == edited


def test_fixing_an_existing_problem_does_not_expose_another_as_new():
    from tests.ai.schema import FIXTURES

    # The fixture omits descriptions and uses scalar references, which the editor does not produce.
    base = (FIXTURES / "one-day.yaml").read_text(encoding="utf-8")
    described = base.replace(
        "    - id: Alice\n", "    - id: Alice\n      description: ''\n    - id: Bob\n      description: ''\n"
    )

    accepted = review_schedule_spec_candidate(base, described, SCHEDULE_BYTE_LIMIT)

    assert accepted.outcome.ok, accepted.outcome.text
    assert accepted.proposal is not None and accepted.proposal.text == described
    # The remaining existing problems are reported but do not block the edit.
    assert "shiftTypes.items[0].description" in accepted.outcome.text

    undescribed = base.replace("    - id: Alice\n", "    - id: Alice\n    - id: Bob\n")
    rejected = review_schedule_spec_candidate(base, undescribed, SCHEDULE_BYTE_LIMIT)

    assert rejected.proposal is None
    assert "people.items[1].description" in rejected.outcome.text
    assert "people.items[0].description" not in rejected.outcome.text


def test_existing_problems_beyond_the_reporting_limit_are_not_new():
    payload = base_schedule_payload()
    payload["people"]["items"] = [{"id": f"P{index}"} for index in range(MAX_VALIDATION_ISSUES + 5)]
    base = schedule_spec_yaml(payload)
    payload["people"]["items"][0]["description"] = ""

    review = review_schedule_spec_candidate(base, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok, review.outcome.text


def test_partial_repair_of_a_reference_list_is_accepted():
    payload = base_schedule_payload()
    payload["people"]["items"] = [{"id": "1", "description": "", "history": []}, {"id": "2", "description": ""}]
    payload["people"]["groups"][0]["members"] = [1, 2]
    payload["preferences"][1]["person"] = ["1"]
    base = schedule_spec_yaml(payload)
    payload["people"]["groups"][0]["members"] = ["1", 2]

    review = review_schedule_spec_candidate(base, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok, review.outcome.text
    assert "people.groups[0].members[1]" in review.outcome.text


def test_candidate_with_new_validation_problem_is_rejected():
    base = schedule_spec_yaml()

    review = review_schedule_spec_candidate(base, "not: [valid", SCHEDULE_BYTE_LIMIT)

    assert not review.outcome.ok
    assert "cannot be applied" in review.outcome.text
    assert "introduces problems" in review.outcome.text
    assert review.proposal is None


@pytest.mark.parametrize("incomplete", [False, True])
def test_candidate_must_replace_a_legacy_date_range_expression(incomplete):
    payload = base_schedule_payload()
    payload["preferences"][1]["date"] = ["01~02"]
    if incomplete:
        payload["dates"]["range"] = {}
    baseline = schedule_spec_yaml(payload)
    payload["description"] = "Changed"

    rejected = review_schedule_spec_candidate(baseline, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert rejected.proposal is None
    assert "preferences[1].date[0]" in rejected.outcome.text
    assert "individual dates or a named date group" in rejected.outcome.text


@pytest.mark.parametrize("incomplete", [False, True])
def test_candidate_can_replace_legacy_range_with_equivalent_concrete_date_spellings(incomplete):
    payload = base_schedule_payload()
    payload["preferences"][1]["date"] = ["01~02"]
    if incomplete:
        del payload["apiVersion"]
    baseline = schedule_spec_yaml(payload)
    payload["preferences"][1]["date"] = ["2026-01-01", "01-02"]

    accepted = review_schedule_spec_candidate(baseline, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert accepted.outcome.ok
    assert accepted.proposal is not None
    if incomplete:
        assert "apiVersion: Field required" in accepted.outcome.text


def test_range_error_preserves_the_ordinary_validation_issue_budget():
    payload = base_schedule_payload()
    payload["people"]["items"] = [{"id": []} for _ in range(MAX_VALIDATION_ISSUES)]
    payload["preferences"][1]["date"] = ["01~02"]
    baseline = schedule_spec_yaml(payload)
    payload["description"] = "Changed"

    rejected = review_schedule_spec_candidate(baseline, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert not rejected.outcome.ok
    assert "preferences[1].date[0]" in rejected.outcome.text

    payload["preferences"][1]["date"] = ["01", "02"]

    accepted = review_schedule_spec_candidate(baseline, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert accepted.outcome.ok
    assert accepted.proposal is not None


@pytest.mark.parametrize(("selector", "message"), [("０１", "Use ASCII digits"), ("3~4", "Date group IDs cannot look")])
def test_candidate_must_repair_invalid_legacy_date_references(selector, message):
    payload = base_schedule_payload()
    if selector == "3~4":
        payload["dates"]["groups"][0]["id"] = selector
    payload["preferences"][1]["date"] = [selector]
    baseline = schedule_spec_yaml(payload)
    payload["description"] = "Changed"

    rejected = review_schedule_spec_candidate(baseline, schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert not rejected.outcome.ok
    assert rejected.proposal is None
    assert message in rejected.outcome.text


def test_rebuilt_candidate_restores_only_the_required_rule():
    from nurse_scheduling.loader import _load_yaml

    from .ai_test_helper import base_schedule_payload

    payload = base_schedule_payload()
    payload["description"] = "Rebuilt schedule"
    payload["people"]["items"][0]["history"] = ["OFF"]
    payload["preferences"] = payload["preferences"][1:]
    candidate = schedule_spec_yaml(payload)

    review = review_schedule_spec_candidate(schedule_spec_yaml(), candidate, SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok
    assert review.proposal is not None
    restored = _load_yaml(review.proposal.text.encode())
    required = restored["preferences"].pop(0)
    assert required == {"type": "at most one shift per day"}
    assert restored == payload
    assert "restored the required" in review.outcome.text


def _browser_style_yaml(payload: dict) -> str:
    # js-yaml indents sequences under their key. The default ruamel layout does not.
    yaml = YAML(typ="safe", pure=True)
    yaml.default_flow_style = False
    yaml.representer.sort_base_mapping_type_on_output = False
    yaml.indent(mapping=2, sequence=4, offset=2)
    output = StringIO()
    yaml.dump(payload, output)
    return output.getvalue()


@pytest.mark.parametrize("layout", ["block", "indented", "flow"])
def test_required_rule_restoration_keeps_the_rest_of_the_text(layout):
    from nurse_scheduling.loader import _load_yaml

    payload = base_schedule_payload()
    payload["description"] = "Rebuilt schedule"
    payload["preferences"] = payload["preferences"][1:]
    if layout == "flow":
        rest = {key: value for key, value in payload.items() if key != "preferences"}
        body = schedule_spec_yaml(rest) + f"preferences: {json.dumps(payload['preferences'])}\n"
    else:
        body = schedule_spec_yaml(payload) if layout == "block" else _browser_style_yaml(payload)
    candidate = "# Ward roster kept by the model\n" + body

    review = review_schedule_spec_candidate(schedule_spec_yaml(), candidate, SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok
    assert review.proposal is not None
    restored = review.proposal.text
    assert _load_yaml(restored.encode()) == {
        **payload,
        "preferences": [{"type": "at most one shift per day"}, *payload["preferences"]],
    }
    changes = [
        line for line in difflib.ndiff(candidate.splitlines(), restored.splitlines()) if line[:2] in {"+ ", "- "}
    ]
    if layout == "flow":
        assert [line[:15] for line in changes] == ["- preferences: ", "+ preferences: "]
    else:
        indent = "  " if layout == "indented" else ""
        assert changes == [f"+ {indent}- type: at most one shift per day"]


def test_required_rule_restoration_does_not_hide_other_errors():
    from .ai_test_helper import base_schedule_payload

    payload = base_schedule_payload()
    payload["preferences"] = payload["preferences"][1:]
    payload["preferences"][0]["person"] = ["unknown-person"]

    review = review_schedule_spec_candidate(schedule_spec_yaml(), schedule_spec_yaml(payload), SCHEDULE_BYTE_LIMIT)

    assert not review.outcome.ok
    assert review.proposal is None


def test_existing_required_rule_is_not_replaced_or_duplicated():
    from .ai_test_helper import base_schedule_payload

    payload = base_schedule_payload()
    payload["description"] = "Updated"
    payload["preferences"][0]["description"] = "Original required rule"
    candidate = schedule_spec_yaml(payload)

    review = review_schedule_spec_candidate(schedule_spec_yaml(), candidate, SCHEDULE_BYTE_LIMIT)

    assert review.outcome.ok
    assert review.proposal.text == candidate
    assert "restored" not in review.outcome.text


def test_required_rule_restoration_respects_the_output_size_limit():
    from .ai_test_helper import base_schedule_payload

    payload = base_schedule_payload()
    payload["preferences"] = payload["preferences"][1:]
    candidate = schedule_spec_yaml(payload)

    review = review_schedule_spec_candidate(schedule_spec_yaml(), candidate, len(candidate.encode()))

    assert not review.outcome.ok
    assert review.proposal is None
