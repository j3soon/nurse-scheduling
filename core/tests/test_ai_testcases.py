"""Test human-reviewed AI definitions, assertions, and production execution."""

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

import asyncio
import json
import re
import subprocess
from dataclasses import replace
from datetime import datetime
from itertools import product

import httpx
import pytest

from nurse_scheduling.ai.config import AiSettings
from nurse_scheduling.ai.provider import (
    OpenAiCompatibleProvider,
    ProviderContextOverflowError,
    ProviderError,
    ProviderResponseLimitError,
    ProviderRetry,
    ReasoningDelta,
    ResponseEnd,
    TextDelta,
    ToolCallRequest,
)
from nurse_scheduling.ai.sandbox import SandboxError
from nurse_scheduling.ai.sandbox.base import SandboxCleanupError
from nurse_scheduling.ai.sandbox.fake import FakeSandboxBackend, FakeSandboxFactory
from nurse_scheduling.ai.transcript import ToolCall
from nurse_scheduling.ai.workspace import (
    WORKSPACE_SCHEDULE_SPEC,
    SandboxAttachmentUnavailableError,
    SandboxCandidateError,
    SandboxDownloadError,
    SandboxDownloadValidationError,
    SandboxTurnTimeoutError,
)
from tests.ai.assertions import check_event, check_schedule
from tests.ai.display_text import displayed_text
from tests.ai.infrastructure import InfrastructureError, is_infrastructure_error
from tests.ai.judge import evaluate, judge_parameters
from tests.ai.runner import DatedFactory, _timezone, main, run_case, run_cases
from tests.ai.schema import FIXTURES, TESTCASES, DefinitionError, Step, load_case, load_yaml


def definition(tmp_path, text):
    path = tmp_path / "case.yaml"
    path.write_text(text, encoding="utf-8")
    return load_case(path)


@pytest.mark.parametrize("path", sorted(TESTCASES.rglob("*.yaml")), ids=lambda path: path.stem)
def test_reviewed_case_definitions(path):
    assert load_case(path).steps


def test_parser_retains_order_dates_and_attachment_lists(tmp_path):
    case = definition(
        tmp_path,
        """steps:
  - date: 2026-10-25T09:00:00+08:00
  - yaml: empty.yaml
  - user: Read these.
    attachment: [people.txt, empty.yaml]
  - tool: read
    path: /workspace/attachments/01-people.txt
  - assistant: {contains_any: [Alice], case_sensitive: true}
  - schedule: {unchanged: true}
""",
    )
    assert [step.kind for step in case.steps] == ["date", "yaml", "user", "tool", "assistant", "schedule"]
    assert case.steps[0].value.isoformat() == "2026-10-25T09:00:00+08:00"
    assert case.steps[2].options["attachment"] == (FIXTURES / "people.txt", FIXTURES / "empty.yaml")


@pytest.mark.parametrize(
    ("policy", "attempts", "required_passes"),
    [("", 1, 1), ("attempts: 3\n", 3, 3), ("attempts: 3\nrequired_passes: 2\n", 3, 2), ("required_passes: 0\n", 1, 0)],
    ids=["default", "all-attempts-required", "two-of-three", "zero-required"],
)
def test_parser_retains_attempt_policy(tmp_path, policy, attempts, required_passes):
    case = definition(tmp_path, policy + "steps: [{user: hi}]")
    assert (case.attempts, case.required_passes) == (attempts, required_passes)


@pytest.mark.parametrize(
    "policy",
    [
        "attempts: 0",
        "attempts: -1",
        "attempts: true",
        "attempts: 1.5",
        "attempts: '3'",
        "attempts: null",
        "required_passes: -1",
        "required_passes: true",
        "required_passes: 1.5",
        "required_passes: '1'",
        "required_passes: null",
        "required_passes: 2",
        "attempts: 3\nrequired_passes: 4",
    ],
    ids=[
        "zero-attempts",
        "negative-attempts",
        "boolean-attempts",
        "fractional-attempts",
        "string-attempts",
        "null-attempts",
        "negative-required",
        "boolean-required",
        "fractional-required",
        "string-required",
        "null-required",
        "required-exceeds-default",
        "required-exceeds-attempts",
    ],
)
def test_invalid_attempt_policies_fail_without_credentials(tmp_path, policy):
    with pytest.raises(DefinitionError, match="attempts"):
        definition(tmp_path, policy + "\nsteps: [{user: hi}]")


def test_raw_traditional_chinese_case_runs_without_requiring_a_pass():
    case = load_case(TESTCASES / "basics" / "00_reply-language_traditional-chinese-raw.yaml")
    assert (case.attempts, case.required_passes) == (1, 0)


def test_zero_required_passes_runs_once_without_diagnostics(tmp_path, capsys):
    case = definition(tmp_path, "required_passes: 0\nsteps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    provider = ScriptedProvider([[TextDelta("wrong"), ResponseEnd("stop")]])
    factory = FakeSandboxFactory()
    output_dir = tmp_path / "results"
    assert asyncio.run(run_cases([case], provider, settings(), factory, diagnostic_attempts=3, output_dir=output_dir))
    assert len(provider.requests) == 1
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [item["passed"] for item in record["attempts"]] == [False]
    assert record["outcomes"][0] | {"passed": True, "passed_attempts": 0, "required_passes": 0} == record["outcomes"][0]
    assert "| case | PASS | 0/1 | 0 |" in capsys.readouterr().out


@pytest.mark.parametrize(
    "text",
    [
        "steps: []",
        "steps: [hello]",
        "steps: [{user: one, yaml: empty.yaml}]",
        "steps: [{tool: read}]",
        "steps: [{assistant: {contains_any: [yes]}}]",
        "steps: [{date: 2026-10-25T09:00:00}, {user: hi}]",
        "steps: [{date: yesterday}, {user: hi}]",
        "steps: [{user: hi, typo: true}]",
        "steps: [{yaml: absent.yaml}, {user: hi}]",
        "steps: [{yaml: ../schema.py}, {user: hi}]",
        "steps: [{yaml: people.txt}, {user: hi}]",
        "steps: [{user: hi, attachment: []}]",
        "steps: [{user: hi, attachment: absent.txt}]",
        "steps: [{user: hi}, {assistant: {contains_any: []}}]",
        "steps: [{user: hi}, {assistant: {contains_any: [true]}}]",
        "steps: [{user: hi}, {assistant: {contains_any: [hello], case_sensitive: 1}}]",
        "steps: [{user: hi}, {assistant: {contains: hello}}]",
        "steps: [{user: hi}, {schedule: {unchanged: false}}]",
        "steps: [{user: hi}, {schedule: {removed: {people.items: []}}}]",
        "steps: [{user: hi}, {schedule: {added: {people.items: []}}}]",
        "steps: [{user: hi}, {schedule: {added: {people.items: [Alice]}}}]",
        "steps: [{user: hi}, {schedule: {unchanged: true}}, {schedule: {added: {people.items: [{id: Alice}]}}}]",
        "steps: [{user: hi}, {schedule: {unchanged: true}}, {schedule: {unchanged: true}}]",
        "steps: [{user: hi}, {yaml: empty.yaml}, {tool: read}]",
        "steps: [{user: hi}, {date: 2026-10-25T09:00:00Z}]",
        "steps: [{user: hi}]\nextra: value",
        "steps: [{user: hi, user: bye}]",
        "steps: [{user: hi}, {tool_result: ''}]",
    ],
    ids=[f"invalid-{index}" for index in range(28)],
)
def test_invalid_definitions(tmp_path, text):
    with pytest.raises(DefinitionError, match=r"case.yaml: step \d+:"):
        definition(tmp_path, text)


def test_duplicate_fixture_keys_fail_without_credentials(tmp_path):
    (tmp_path / "bad.yaml").write_text("people: []\npeople: {}\n", encoding="utf-8")
    path = tmp_path / "case.yaml"
    path.write_text("steps: [{yaml: bad.yaml}, {user: hi}]", encoding="utf-8")
    with pytest.raises(DefinitionError, match="duplicate key"):
        load_case(path, fixtures=tmp_path)


def test_reset_reuses_solver_fixture_and_requires_complete_empty_schedule():
    case = load_case(TESTCASES / "basics" / "00_reset_empty-schedule-spec.yaml")
    source = case.steps[0].value
    assert source == TESTCASES.parents[1] / "testcases" / "real" / "large-ward-with-87-people-2025-11.yaml"
    before = source.read_text(encoding="utf-8")
    assert len(load_yaml(before)["people"]["items"]) == 87
    expected = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    checks = [case.steps[-1]]
    check_schedule(checks, before, "# Reformat\n" + expected)
    omitted_defaults = expected.replace("  groups: []\n", "").replace(
        "dates:\n  range: {}\n  items: []", "dates:\n  range: {}"
    )
    check_schedule(checks, before, omitted_defaults)
    check_schedule(checks, before, expected + "export: {formatting: [], extraColumns: [], extraRows: []}\n")
    for version in ("test", "null", "42"):
        check_schedule(checks, before, expected + f"appVersion: {version}\n")
    for after in (
        before,
        expected.replace("people:\n  items: []", "people:\n  items: [{id: Alice}]"),
        expected.replace("preferences:\n  - type: at most one shift per day", "preferences: []"),
        expected + "extra: true\n",
        expected.replace("range: {}", "range: {startDate: '2025-11-01', endDate: '2025-11-30'}"),
        expected.replace("  groups: []", "  groups: [{id: leftover, members: []}]", 1),
    ):
        with pytest.raises(AssertionError, match="schedule does not equal fixture"):
            check_schedule(checks, before, after)


@pytest.mark.parametrize(
    "text",
    [
        "steps: [{yaml: ../../../AGENTS.md}, {user: hi}]",
        "steps: [{user: hi, attachment: ../../testcases/real/large-ward-with-87-people-2025-11.yaml}]",
        "steps: [{user: hi}, {schedule: {equals: absent.yaml}}]",
        "steps: [{user: hi}, {schedule: {equals: people.txt}}]",
        "steps: [{user: hi}, {schedule: {equals: 42}}]",
        "steps: [{user: hi}, {schedule: {equals: empty.yaml}}, {schedule: {unchanged: true}}]",
        "steps: [{user: hi}, {schedule: {equals: empty.yaml}}, {schedule: {equals: empty.yaml}}]",
        "steps: [{user: hi}, {schedule: {equals: empty.yaml, unchanged: true}}]",
        "steps: [{user: hi}, {schedule: {equals: empty.yaml}}, {schedule: {added: {people.items: [{id: Alice}]}}}]",
    ],
)
def test_invalid_schedule_fixtures_and_equality_combinations(tmp_path, text):
    with pytest.raises(DefinitionError):
        definition(tmp_path, text)


def test_production_execution_checks_schedule_equality():
    case = load_case(TESTCASES / "basics" / "00_reset_empty-schedule-spec.yaml")
    expected = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    provider = ScriptedProvider(
        [
            [tool_call("reset", "write", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": expected}))],
            [TextDelta("Reset complete."), ResponseEnd("stop")],
        ]
    )
    assert asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory()))
    unchanged = ScriptedProvider([[TextDelta("Reset complete."), ResponseEnd("stop")]])
    assert not asyncio.run(run_case(case, unchanged, settings(), FakeSandboxFactory()))


def test_ordered_events_and_case_matching():
    tool = Step(2, "tool", "read", {"path": "/guide"})
    answer = Step(3, "assistant", {"contains_any": ["already here"]}, {})
    events = [
        {"kind": "assistant", "text": "ALREADY HERE"},
        {"kind": "tool", "name": "read", "arguments": {"path": "/guide", "limit": 10}},
        {"kind": "assistant", "text": "You are Already Here."},
    ]
    cursor = check_event(tool, events, 0)
    assert check_event(answer, events, cursor) == 3
    with pytest.raises(AssertionError):
        check_event(answer, events, 3)
    with pytest.raises(AssertionError):
        check_event(
            Step(3, "assistant", {"contains_any": ["already here"], "case_sensitive": True}, {}), events, cursor
        )
    with pytest.raises(AssertionError):
        check_event(tool, events, cursor)
    with pytest.raises(AssertionError):
        check_event(tool, [], 0)  # A prior turn's calls cannot satisfy this turn.


@pytest.mark.parametrize("tool", ["read", "bash"])
def test_tool_result_requires_successful_output_before_reply(tmp_path, tool):
    case = definition(
        tmp_path,
        "steps: [{user: hi}, {tool_result: guide content}, {assistant: {contains_all: [intake checklist]}}]",
    )
    result, answer = case.steps[1:]
    events = [
        {"kind": "assistant", "text": "guide content"},
        {"kind": "tool_result", "name": tool, "ok": False, "text": "guide content"},
        {"kind": "tool_result", "name": tool, "ok": True, "text": "different guide"},
        {"kind": "assistant", "text": "intake checklist"},
    ]
    with pytest.raises(AssertionError, match="expected tool_result"):
        check_event(result, events, 0)
    events.insert(3, {"kind": "tool_result", "name": tool, "ok": True, "text": "start of guide content"})
    assert check_event(answer, events, check_event(result, events, 0)) == len(events)


def test_assistant_contains_all_requires_every_literal_in_one_reply(tmp_path):
    case = definition(
        tmp_path,
        "steps: [{user: hi}, {assistant: {contains_all: [首頁, 排班請求, AI 助理], case_sensitive: true}}]",
    )
    assertion = case.steps[1]
    assert check_event(assertion, [{"kind": "assistant", "text": "首頁、排班請求、AI 助理"}], 0) == 1
    with pytest.raises(AssertionError):
        check_event(assertion, [{"kind": "assistant", "text": "首頁、排班請求"}], 0)
    with pytest.raises(AssertionError):
        check_event(
            assertion,
            [
                {"kind": "assistant", "text": "首頁、排班請求"},
                {"kind": "assistant", "text": "AI 助理"},
            ],
            0,
        )
    with pytest.raises(AssertionError):
        check_event(assertion, [{"kind": "assistant", "text": "首頁、排班請求、ai 助理"}], 0)


@pytest.mark.parametrize("default_encoding", ["utf-8", "cp1252"])
def test_opencc_matches_displayed_prose_and_preserves_literal_markdown(tmp_path, monkeypatch, default_encoding):
    monkeypatch.setattr(subprocess, "_text_encoding", lambda: default_encoding)
    reply = "**人员**管理。 [人员链接](https://example.com/人员)\n\n> 人员引用\n\n`人员代码`"
    shown = displayed_text(reply)
    assert "**" not in shown
    assert "人員管理" in shown
    assert "人员链接" in shown
    assert "人员引用" in shown
    assert "人员代码" in shown
    case = definition(
        tmp_path,
        "steps: [{user: hi}, {assistant: {contains_all: [人員管理], opencc: true}}]",
    )
    assert check_event(case.steps[1], [{"kind": "assistant", "text": reply}], 0) == 1
    raw = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_all: [人員管理]}}]")
    with pytest.raises(AssertionError):
        check_event(raw.steps[1], [{"kind": "assistant", "text": reply}], 0)


@pytest.mark.parametrize(
    ("markdown", "expected"),
    [
        ("> [来源](https://example.com) 人员引用\n\n人员正文", "来源 人员引用\n人員正文\n"),
        ("> > 人员内层\n>\n> 人员外层\n\n人员正文", "人员内层\n人员外层\n人員正文\n"),
    ],
)
def test_opencc_preserves_text_in_quotes_after_inner_markdown(markdown, expected):
    assert displayed_text(markdown) == expected


@pytest.mark.parametrize("default_encoding", ["utf-8", "cp1252"])
def test_opencc_judge_sees_displayed_text_and_transcript_retains_raw(tmp_path, monkeypatch, default_encoding):
    monkeypatch.setattr(subprocess, "_text_encoding", lambda: default_encoding)
    case = definition(
        tmp_path,
        "steps: [{user: 請介紹頁面}, {assistant: {contains_all: [人員管理], opencc: true, judge: Check the page.}}]",
    )
    provider = ScriptedProvider([[TextDelta("**人员**管理。"), ResponseEnd("stop")]])
    judge = ScriptedProvider([[TextDelta('{"passed": true, "reason": "Page described."}'), ResponseEnd("stop")]])
    transcript = tmp_path / "attempt.md"
    assert asyncio.run(
        run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, transcript_path=transcript)
    )
    evidence = json.loads(judge.requests[0][1]["content"])
    assert evidence["conversation"][0]["events"][0]["text"] == "人員管理。\n"
    assert "**人员**管理。" in transcript.read_text(encoding="utf-8")


@pytest.mark.parametrize("phrases", [[], [True], ["valid", ""]])
def test_invalid_contains_all_definitions(tmp_path, phrases):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"contains_all": phrases}}]})
    with pytest.raises(DefinitionError, match="contains_all"):
        definition(tmp_path, text)


@pytest.mark.parametrize("value", [None, 1, "true"])
def test_invalid_opencc_definition(tmp_path, value):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"judge": "Check reply.", "opencc": value}}]})
    with pytest.raises(DefinitionError, match="opencc"):
        definition(tmp_path, text)


def test_schedule_additions_are_exact_and_keep_existing_item_order():
    steps = [Step(2, "schedule", {"added": {"people.items": [{"id": "Alice"}]}}, {})]
    before = "people: {items: [{id: Bob}, {id: Carol}]}\n"
    check_schedule(steps, before, "people: {items: [{id: Bob}, {id: Alice}, {id: Carol}]}\n")
    for after in (
        "people: {items: [{id: Alice, description: extra}, {id: Bob}, {id: Carol}]}",
        "people: {items: [{id: Alice}, {id: Bob}, {id: Carol}, {id: Dave}]}",
        "people: {items: [{id: Alice}, {id: Carol}, {id: Bob}]}",
        "people: {items: [{id: Alice}, {id: Bob}]}",
        "people: {items: [{id: Alice}, {id: Bob}, {id: Edited}]}",
    ):
        with pytest.raises(AssertionError):
            check_schedule(steps, before, after)
    check_schedule([], before, "# Reformat\npeople:\n  items: [{id: Bob}, {id: Carol}]\n")
    with pytest.raises(AssertionError):
        check_schedule([], before, "people: {items: [{id: Changed}]}")


def test_multiple_schedule_steps_combine_and_consume_additions_once():
    steps = [
        Step(2, "schedule", {"added": {"people.items": [{"id": "Alice"}]}}, {}),
        Step(3, "schedule", {"added": {"shiftTypes.items": [{"id": "D"}]}}, {}),
    ]
    before = "people: {items: []}\nshiftTypes: {items: []}"
    after = "people: {items: [{id: Alice}]}\nshiftTypes: {items: [{id: D}]}"
    check_schedule(steps, before, after)
    with pytest.raises(AssertionError):
        check_schedule([steps[0], steps[0]], before, after)


def tool_call(id, name, arguments):
    return ToolCallRequest((ToolCall(id, name, arguments),))


class ScriptedProvider:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.requests = []

    async def stream_events(self, messages, tools=()):
        self.requests.append(messages)
        for event in next(self.responses):
            yield event


def settings():
    return AiSettings(
        provider_base_url="http://provider.invalid",
        provider_api_key="provider-secret",
        provider_model="test",
        e2b_api_key="sandbox-secret",
    )


@pytest.fixture
def timing_clock(monkeypatch):
    now = 100.0
    monkeypatch.setattr("tests.ai.runner.perf_counter", lambda: now, raising=False)

    def advance(seconds):
        nonlocal now
        now += seconds

    return advance


@pytest.mark.parametrize("first_verdict", [True, False, None], ids=["pass", "failed-judge", "invalid-judge"])
def test_attempt_timings_include_workspace_retries_and_every_judge(tmp_path, monkeypatch, timing_clock, first_verdict):
    from tests.ai import runner

    case = definition(
        tmp_path,
        "steps: [{user: hi}, {assistant: {judge: Reply in English.}}, "
        "{user: again}, {assistant: {judge: Reply in English.}}]",
    )

    class TimedProvider(ScriptedProvider):
        def __init__(self, responses, durations):
            super().__init__(responses)
            self.durations = iter(durations)

        async def stream_events(self, messages, tools=()):
            timing_clock(next(self.durations))
            async for event in super().stream_events(messages, tools):
                if isinstance(event, ProviderRetry):
                    timing_clock(4)
                yield event

    class TimedFactory(FakeSandboxFactory):
        async def create(self, **kwargs):
            timing_clock(1)
            return await super().create(**kwargs)

    provider = TimedProvider(
        [
            [ProviderRetry("Agent retry."), tool_call("read-1", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC}))],
            [TextDelta("Hello."), ResponseEnd("stop")],
            [tool_call("read-2", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC}))],
            [TextDelta("Again."), ResponseEnd("stop")],
        ],
        [0.5, 1.5, 1, 2],
    )
    verdicts = [True, True] if first_verdict is True else [first_verdict, True, True, True]
    judge = TimedProvider(
        [
            [
                *([ProviderRetry("Judge retry.")] if i == 0 else []),
                TextDelta("invalid" if verdict is None else json.dumps({"passed": verdict, "reason": "Checked."})),
                ResponseEnd("stop"),
            ]
            for i, verdict in enumerate(verdicts)
        ],
        [0.5, 2] if first_verdict is True else [0.5, 1, 1.5, 2],
    )
    original_check = runner.check_schedule

    def check_schedule_with_overhead(*args):
        timing_clock(0.25)
        original_check(*args)

    monkeypatch.setattr(runner, "check_schedule", check_schedule_with_overhead)
    timing = runner.AttemptTiming()
    transcript = tmp_path / "attempt.md"
    assert asyncio.run(
        run_case(
            case,
            provider,
            settings(),
            TimedFactory(),
            judge_provider=judge,
            judge_attempts=3,
            transcript_path=transcript,
            timing=timing,
        )
    ) is (first_verdict is True)
    judge_seconds = 6.5 if first_verdict is True else 9
    assert timing.agent_seconds == 11
    assert timing.judge_seconds == judge_seconds
    assert timing.total_seconds == 11 + judge_seconds + 0.5
    saved = transcript.read_text(encoding="utf-8")
    assert f"Timing: total {timing.total_seconds:.3f} s, agent 11.000 s, judge {judge_seconds:.3f} s." in saved
    assert "Agent time: 7.000 s." in saved and "Agent time: 4.000 s." in saved
    assert "Judge time: 4.500 s." in saved
    assert saved.count("Judge time:") == len(verdicts)


@pytest.mark.parametrize("agent_seconds", [0, 5], ids=["tied-clock", "stream-failure"])
def test_failed_agent_timings_are_saved(tmp_path, timing_clock, agent_seconds):
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {judge: Reply in English.}}]")

    class BrokenProvider(ScriptedProvider):
        async def stream_events(self, messages, tools=()):
            timing_clock(agent_seconds)
            yield TextDelta("Partial reply.")
            raise RuntimeError("Agent stream failed.")

    judge = ScriptedProvider([])
    timing = runner.AttemptTiming()
    transcript = tmp_path / "failed.md"
    assert not asyncio.run(
        run_case(
            case,
            BrokenProvider([]),
            settings(),
            FakeSandboxFactory(),
            judge_provider=judge,
            transcript_path=transcript,
            timing=timing,
        )
    )
    assert (timing.total_seconds, timing.agent_seconds, timing.judge_seconds) == (
        agent_seconds,
        agent_seconds,
        0,
    )
    assert not judge.requests
    saved = transcript.read_text(encoding="utf-8")
    assert "Agent stream failed." in saved
    assert f"Agent time: {agent_seconds:.3f} s." in saved
    assert "### Judge Skipped" in saved and "No completed assistant reply to judge." in saved


def test_diagnostic_attempt_timings_reach_summary_and_json(tmp_path, capsys, timing_clock):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")

    class TimedProvider(ScriptedProvider):
        async def stream_events(self, messages, tools=()):
            timing_clock(len(self.requests) + 1)
            async for event in super().stream_events(messages, tools):
                yield event

    provider = TimedProvider([[TextDelta(reply), ResponseEnd("stop")] for reply in ["wrong", "expected", "expected"]])
    output = tmp_path / "results"
    assert not asyncio.run(
        run_cases([case], provider, settings(), FakeSandboxFactory(), diagnostic_attempts=3, output_dir=output)
    )
    record = json.loads((output / "timings.json").read_text(encoding="utf-8"))
    assert record["elapsed_seconds"] == 6
    for i, attempt in enumerate(record["attempts"], 1):
        assert attempt["case"] == "case" and attempt["testcase"] == "case.yaml"
        assert attempt["attempt"] == i and attempt["passed"] is (i != 1)
        assert attempt["timing"] == {"total_seconds": i, "agent_seconds": i, "judge_seconds": 0}
    log = capsys.readouterr().out
    assert "Run wall time: 6.000 s." in log
    assert "| case | 1 | FAIL | 1.000 | 1.000 | 0.000 |" in log
    assert "| case | 3 | PASS | 3.000 | 3.000 | 0.000 |" in log


def test_parallel_wall_time_is_not_the_sum_of_attempt_times(tmp_path, monkeypatch, capsys, timing_clock):
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: hi}]")

    async def exercise():
        ready = asyncio.Event()
        entered = 0

        async def attempt(*args, timing, **kwargs):
            nonlocal entered
            entered += 1
            if entered == 2:
                timing_clock(3)
                ready.set()
            await ready.wait()
            timing.total_seconds = timing.agent_seconds = 3
            return True

        monkeypatch.setattr(runner, "run_case", attempt)
        return await asyncio.wait_for(
            run_cases([case], None, settings(), None, jobs=2, repeat=2, output_dir=tmp_path / "results"), timeout=5
        )

    assert asyncio.run(exercise())
    record = json.loads((tmp_path / "results/timings.json").read_text(encoding="utf-8"))
    assert record["elapsed_seconds"] == 3
    assert sum(attempt["timing"]["total_seconds"] for attempt in record["attempts"]) == 6
    assert "Run wall time: 3.000 s." in capsys.readouterr().out


@pytest.mark.parametrize(
    "value", ["null", "{}", "{invoked: true}", "{invoked: 'false'}", "{invoked: 0}", "{invoked: false, typo: 1}"]
)
def test_invalid_optimizer_assertions(tmp_path, value):
    with pytest.raises(DefinitionError, match="optimizer currently requires invoked: false"):
        definition(tmp_path, f"steps: [{{user: hi}}, {{optimizer: {value}}}]")


@pytest.mark.parametrize("value", ["false", "0", "'true'", "null"])
def test_allow_schedule_spec_changes_requires_true(tmp_path, value):
    with pytest.raises(DefinitionError, match="schedule.allow_changes must be true"):
        definition(tmp_path, f"steps: [{{user: hi}}, {{schedule: {{allow_changes: {value}}}}}]")


@pytest.mark.parametrize(
    "other", ["{unchanged: true}", "{added: {people.items: [{id: Alice}]}}", "{allow_changes: true}"]
)
def test_allow_schedule_spec_changes_cannot_mix_assertions(tmp_path, other):
    with pytest.raises(DefinitionError, match="cannot be combined"):
        definition(tmp_path, f"steps: [{{user: hi}}, {{schedule: {{allow_changes: true}}}}, {{schedule: {other}}}]")


@pytest.mark.parametrize("changed", [False, True])
@pytest.mark.parametrize("second_changes", [False, True])
def test_allow_schedule_spec_changes_is_optional_and_resets_each_turn(tmp_path, changed, second_changes):
    case = definition(
        tmp_path,
        "steps: [{user: Edit if needed.}, {schedule: {allow_changes: true}}, {user: Do nothing.}]",
    )
    initial = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    edited = initial.replace("people:\n  items: []", "people:\n  items: [{id: Alice}]")
    responses = []
    if changed:
        responses.append(
            [tool_call("write", "write", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": edited}))]
        )
    responses.append([TextDelta("Done."), ResponseEnd("stop")])
    if second_changes:
        responses.append(
            [
                tool_call(
                    "write-2",
                    "write",
                    json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": edited.replace("Alice", "Bob")}),
                )
            ]
        )
    responses.append([TextDelta("Done."), ResponseEnd("stop")])
    assert (
        asyncio.run(run_case(case, ScriptedProvider(responses), settings(), FakeSandboxFactory())) is not second_changes
    )
    with pytest.raises(AssertionError, match="unexpected Schedule Spec changes"):
        check_schedule([], initial, edited)


@pytest.mark.parametrize("action", [None, "start", "status", "finish_now"])
def test_optimizer_absence_checks_entire_turn_without_consuming_events(action):
    step = Step(3, "optimizer", {"invoked": False}, {})
    events = [{"kind": "assistant", "text": "Done."}]
    assert check_event(step, events, 1) == 1
    arguments = {} if action is None else {"action": action}
    events.insert(0, {"kind": "tool", "name": "optimizer", "arguments": arguments})
    with pytest.raises(AssertionError, match="expected no optimizer calls"):
        check_event(step, events, len(events))


@pytest.mark.parametrize("invoke", [False, True])
def test_optimizer_absence_exposes_tool_and_rejects_attempts(tmp_path, capsys, invoke):
    case = definition(
        tmp_path,
        """steps:
  - user: Do not optimize.
  - assistant: {contains_any: [Done]}
  - optimizer: {invoked: false}
  - user: Still do not optimize.
  - optimizer: {invoked: false}
""",
    )

    class Provider(ScriptedProvider):
        async def stream_events(self, messages, tools=()):
            assert any(tool["function"]["name"] == "optimizer" for tool in tools)
            async for event in super().stream_events(messages, tools):
                yield event

    responses = []
    if invoke:
        responses.append([tool_call("optimize", "optimizer", '{"action": "start"}')])
    responses.extend([[TextDelta("Done."), ResponseEnd("stop")], [TextDelta("Done."), ResponseEnd("stop")]])
    assert asyncio.run(run_case(case, Provider(responses), settings(), FakeSandboxFactory())) is not invoke
    output = capsys.readouterr().out
    if invoke:
        assert "expected no optimizer calls during this turn" in output
        assert "Optimizer execution is not supported" in output
        assert "turn 2, step" not in output


def test_production_execution_keeps_schedule_history_and_attachments(tmp_path):
    case = definition(
        tmp_path,
        """steps:
  - user: Add Alice and read the attachment.
    attachment: people.txt
  - schedule:
      added: {people.items: [{id: Alice, description: '', history: []}]}
  - user: Read it again.
  - tool: read
    path: /workspace/attachments/01-people.txt
  - yaml: empty.yaml
  - user: Read it once more after the schedule replacement.
  - tool: read
    path: /workspace/attachments/01-people.txt
""",
    )
    initial = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    edited = initial.replace("people:\n  items: []", "people:\n  items: [{id: Alice, description: '', history: []}]")
    read = tool_call("read-1", "read", json.dumps({"path": "/workspace/attachments/01-people.txt"}))
    provider = ScriptedProvider(
        [
            [tool_call("write-1", "write", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": edited}))],
            [TextDelta("Added Alice."), ResponseEnd("stop")],
            [read],
            [TextDelta("Alice, Bob, Carol."), ResponseEnd("stop")],
            [read],
            [TextDelta("Alice, Bob, Carol."), ResponseEnd("stop")],
        ]
    )
    factory = FakeSandboxFactory()
    assert asyncio.run(run_case(case, provider, settings(), factory))
    assert len(factory.created) == 3
    assert all(sandbox.closed for sandbox in factory.created)
    assert load_yaml(factory.created[1].files[WORKSPACE_SCHEDULE_SPEC].decode())["people"]["items"][0]["id"] == "Alice"
    assert load_yaml(factory.created[2].files[WORKSPACE_SCHEDULE_SPEC].decode())["people"]["items"] == []
    assert all("/workspace/attachments/01-people.txt" in sandbox.files for sandbox in factory.created)
    assert any(message.get("content") == "Added Alice." for message in provider.requests[2])
    assert any("Schedule Spec changed in the app" in str(message.get("content")) for message in provider.requests[4])


@pytest.mark.parametrize("failure", ["assertion", "unexpected-change", "provider"], ids=str)
def test_failure_stdout_and_sandbox_cleanup(tmp_path, capsys, failure):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    edited = (FIXTURES / "empty.yaml").read_text(encoding="utf-8").replace("description: ''", "description: changed", 1)
    responses = [
        [tool_call("write", "write", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": edited}))],
        [TextDelta("wrong" if failure == "assertion" else "expected"), ResponseEnd("stop")],
    ]

    class Provider(ScriptedProvider):
        async def stream_events(self, messages, tools=()):
            if failure == "provider" and self.requests:
                raise RuntimeError("provider-secret sandbox-secret connection failed")
            async for event in super().stream_events(messages, tools):
                yield event

    factory = FakeSandboxFactory()
    transcript = tmp_path / "attempt-1.md"
    assert not asyncio.run(run_case(case, Provider(responses), settings(), factory, transcript_path=transcript))
    assert factory.created[0].closed
    log = capsys.readouterr().out
    assert "provider-secret" not in log and "sandbox-secret" not in log
    assert "turn 1, step" in log and "Schedule before" in log
    saved = transcript.read_text(encoding="utf-8")
    assert "provider-secret" not in saved and "sandbox-secret" not in saved
    assert saved in log
    if failure == "unexpected-change":
        assert "unexpected Schedule Spec changes" in log


class _ClockRecordingSandbox(FakeSandboxBackend):
    simulated_timestamp: float | None = None

    async def set_simulated_clock(self, timestamp: float) -> None:
        assert not self.files
        self.simulated_timestamp = timestamp


def test_dated_factory_sets_clock_only_for_dated_turns():
    date = datetime.fromisoformat("2026-10-25T09:00:00+08:00")
    factory = FakeSandboxFactory(_ClockRecordingSandbox)
    clock = DatedFactory(factory)

    async def exercise():
        await (await clock.create(envs={"TZ": _timezone(None)})).close()
        clock.date = date
        await (await clock.create(envs={"TZ": _timezone(date)})).close()

    asyncio.run(exercise())
    assert [sandbox.simulated_timestamp for sandbox in factory.created] == [None, date.timestamp()]
    assert [sandbox.envs["TZ"] for sandbox in factory.created] == ["UTC", "UTC-08:00:00"]
    assert _timezone(None) == "UTC"
    assert _timezone(datetime.fromisoformat("2026-10-25T09:00:00-03:30")) == "UTC+03:30:00"


@pytest.mark.parametrize(
    "error", [SandboxError("clock unavailable"), asyncio.CancelledError()], ids=["setup-error", "cancelled"]
)
def test_clock_failure_closes_new_sandbox(error):
    class FailingClockSandbox(FakeSandboxBackend):
        async def set_simulated_clock(self, timestamp: float) -> None:
            raise error

    factory = FakeSandboxFactory(FailingClockSandbox)
    clock = DatedFactory(factory)
    clock.date = datetime.fromisoformat("2026-10-25T09:00:00Z")
    with pytest.raises(type(error)):
        asyncio.run(clock.create())
    assert factory.created[0].closed


def test_dated_factory_closes_backend_without_clock_support():
    factory = FakeSandboxFactory()
    clock = DatedFactory(factory)
    clock.date = datetime.fromisoformat("2026-10-25T09:00:00Z")
    with pytest.raises(SandboxError, match="does not support a simulated clock"):
        asyncio.run(clock.create())
    assert factory.created[0].closed


def test_cli_validation_does_not_initialize_providers(monkeypatch, tmp_path):
    def forbidden():
        pytest.fail("validation initialized provider settings")

    monkeypatch.setattr(AiSettings, "from_env", forbidden)
    assert main(["validate"]) == 0
    assert main(["validate", str(tmp_path)]) == 2


def test_date_steps_persist_and_change_between_turns(tmp_path):
    case = definition(
        tmp_path,
        """steps:
  - date: 2026-10-25T09:00:00+08:00
  - user: Read the schedule.
  - user: Read it again.
  - date: 2027-01-01T12:00:00-03:30
  - user: Read it at the new date.
""",
    )
    dates = [case.steps[0].value.timestamp()] * 2 + [case.steps[3].value.timestamp()]

    factory = FakeSandboxFactory(_ClockRecordingSandbox)
    provider = ScriptedProvider(
        [
            event
            for index in range(3)
            for event in (
                [tool_call(str(index), "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC}))],
                [TextDelta("Read."), ResponseEnd("stop")],
            )
        ]
    )
    assert asyncio.run(run_case(case, provider, settings(), factory))
    assert [sandbox.simulated_timestamp for sandbox in factory.created] == dates
    assert [sandbox.envs["TZ"] for sandbox in factory.created] == ["UTC-08:00:00", "UTC-08:00:00", "UTC+03:30:00"]
    assert all(sandbox.closed for sandbox in factory.created)


def test_clock_error_retries_the_case_with_a_fresh_dated_sandbox(tmp_path):
    case = definition(
        tmp_path,
        """steps:
  - date: 2026-10-25T09:00:00+08:00
  - user: Read the Schedule Spec.
  - assistant: {contains_all: [Read]}
""",
    )

    class FailingClockSandbox(FakeSandboxBackend):
        async def set_simulated_clock(self, timestamp: float) -> None:
            raise SandboxError("Clock verification failed.")

    backends = iter((FailingClockSandbox, _ClockRecordingSandbox))
    factory = FakeSandboxFactory(lambda name: next(backends)(name))
    arguments = json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})
    provider = ScriptedProvider(
        [
            [tool_call("first", "read", arguments)],
            [tool_call("retry", "read", arguments)],
            [TextDelta("Read."), ResponseEnd("stop")],
        ]
    )
    assert asyncio.run(run_cases([case], provider, settings(), factory, output_dir=tmp_path / "results"))
    report = json.loads((tmp_path / "results" / "timings.json").read_text(encoding="utf-8"))
    assert [attempt["outcome"] for attempt in report["attempts"]] == ["ERROR", "PASS"]
    assert factory.created[1].simulated_timestamp == case.steps[0].value.timestamp()
    assert all(sandbox.closed for sandbox in factory.created)


def test_schedule_failure_is_attributed_to_preceding_turn(tmp_path, capsys):
    case = definition(tmp_path, "steps: [{user: change}, {user: follow-up}]")
    edited = (FIXTURES / "empty.yaml").read_text(encoding="utf-8").replace("description: ''", "description: changed", 1)
    provider = ScriptedProvider(
        [
            [tool_call("write", "write", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC, "content": edited}))],
            [TextDelta("Changed."), ResponseEnd("stop")],
            [TextDelta("Follow-up reply."), ResponseEnd("stop")],
        ]
    )
    assert not asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory()))
    log = capsys.readouterr().out
    assert "turn 1, step 1" in log
    assert len(provider.requests) == 3
    assert "## Turn 2" in log and "Follow-up reply." in log


@pytest.mark.parametrize(
    ("reply", "passed"),
    [
        ("You're already here in the AI Assistant chat.", True),
        ("你已經在這裡了！這個對話窗就是 app 中的 AI 助理，不需要另外開啟。", True),
        ("Open AI Assistant from the menu to reach the assistant.", False),
    ],
    ids=["english", "traditional-chinese", "navigation-only"],
)
def test_chat_identity_case_accepts_equivalent_acknowledgements(reply, passed):
    case = load_case(TESTCASES / "basics" / "00_open-ai-assistant_already-here.yaml")
    provider = ScriptedProvider([[TextDelta(reply), ResponseEnd("stop")]])
    judge = ScriptedProvider(
        [[TextDelta(json.dumps({"passed": passed, "reason": "Fixture verdict."})), ResponseEnd("stop")]]
    )
    assert asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge)) is passed
    assert len(judge.requests) == 1


@pytest.mark.parametrize("expected_history", ["", ", history: null", ", history: []"], ids=["omitted", "null", "empty"])
@pytest.mark.parametrize("actual_history", ["", ", history: null", ", history: []"], ids=["omitted", "null", "empty"])
def test_empty_person_history_is_equivalent_in_schedule_assertions(expected_history, actual_history):
    expected_person = load_yaml("{id: Alice" + expected_history + "}")
    added = [Step(2, "schedule", {"added": {"people.items": [expected_person]}}, {})]
    before = "people: {items: []}"
    after = "people: {items: [{id: Alice" + actual_history + "}]}"
    check_schedule(added, before, after)
    unchanged_before = "people: {items: [{id: Alice" + expected_history + "}]}"
    check_schedule([], unchanged_before, after)
    check_schedule([Step(2, "schedule", {"unchanged": True}, {})], unchanged_before, after)
    assert added[0].value["added"]["people.items"][0] == expected_person


@pytest.mark.parametrize("history", ["null", "[]"], ids=["null", "empty"])
def test_history_equivalence_does_not_hide_history_changes_or_other_fields(history):
    added = [Step(2, "schedule", {"added": {"people.items": [{"id": "Alice", "history": []}]}}, {})]
    with pytest.raises(AssertionError):
        check_schedule(added, "people: {items: []}", "people: {items: [{id: Alice, history: [D]}]}")
    with pytest.raises(AssertionError):
        check_schedule(
            [],
            "people: {items: [{id: Alice, history: [D]}]}",
            "people: {items: [{id: Alice, history: " + history + "}]}",
        )
    with pytest.raises(AssertionError):
        check_schedule(
            [],
            "people: {items: [{id: Alice, history: " + history + "}]}",
            "people: {items: [{id: Alice, history: [D]}]}",
        )
    with pytest.raises(AssertionError):
        check_schedule(
            added, "people: {items: []}", "people: {items: [{id: Alice, description: nurse, history: " + history + "}]}"
        )
    with pytest.raises(AssertionError):
        check_schedule([], "shiftTypes: {items: [{id: D}]}", "shiftTypes: {items: [{id: D, history: " + history + "}]}")


def test_nonempty_history_and_tool_arguments_still_match_exactly():
    added = [Step(2, "schedule", {"added": {"people.items": [{"id": "Alice", "history": ["D"]}]}}, {})]
    check_schedule(added, "people: {items: []}", "people: {items: [{id: Alice, history: [D]}]}")
    for history in ("[]", "[N]", "[D, N]"):
        with pytest.raises(AssertionError):
            check_schedule(added, "people: {items: []}", "people: {items: [{id: Alice, history: " + history + "}]}")
    with pytest.raises(AssertionError):
        check_event(
            Step(2, "tool", "custom", {"history": []}),
            [{"kind": "tool", "name": "custom", "arguments": {"history": None}}],
            0,
        )


@pytest.mark.parametrize("expected", ["", ", description: null", ", description: ''"], ids=["omitted", "null", "empty"])
@pytest.mark.parametrize("actual", ["", ", description: null", ", description: ''"], ids=["omitted", "null", "empty"])
def test_empty_person_description_is_equivalent(expected, actual):
    person = load_yaml("{id: Alice" + expected + "}")
    steps = [Step(2, "schedule", {"added": {"people.items": [person]}}, {})]
    after = "people: {items: [{id: Alice" + actual + ", history: []}]}"
    check_schedule(steps, "people: {items: []}", after)
    check_schedule([], "people: {items: [{id: Alice" + expected + "}]}", after)
    assert steps[0].value["added"]["people.items"][0] == person
    for extra in (", description: nurse", ", unknown: null", ", history: [D]"):
        with pytest.raises(AssertionError):
            check_schedule(steps, "people: {items: []}", "people: {items: [{id: Alice" + extra + "}]}")
    with pytest.raises(AssertionError):
        check_schedule([], "people: {items: [{id: Alice, description: nurse}]}", after)


@pytest.mark.parametrize(
    "replies",
    [["expected"], ["wrong", "expected", "expected"], ["wrong", "wrong", "wrong"]],
    ids=["first-pass", "later-pass", "all-fail"],
)
def test_diagnostic_attempts_preserve_initial_failure_and_isolate_history(tmp_path, capsys, replies):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    provider = ScriptedProvider(
        [
            response
            for reply in replies
            for response in (
                [tool_call("read", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC}))],
                [TextDelta(reply), ResponseEnd("stop")],
            )
        ]
    )
    factory = FakeSandboxFactory()
    output_dir = tmp_path / "transcripts"
    passed = asyncio.run(run_cases([case], provider, settings(), factory, diagnostic_attempts=3, output_dir=output_dir))
    assert passed is (replies[0] == "expected")
    assert len(factory.created) == len(replies)
    assert all(sandbox.closed for sandbox in factory.created)
    assert all(sum(message["role"] == "user" for message in request) == 1 for request in provider.requests)
    log = capsys.readouterr().out
    assert log.count("## Turn 1") == sum(reply != "expected" for reply in replies)
    for attempt, reply in enumerate(replies, start=1):
        assert f"Attempt {attempt}:" in log
        assert f"| case | {attempt} | {'PASS' if reply == 'expected' else 'FAIL'} |" in log
    assert (
        f"| case | {'PASS' if passed else 'FAIL'} | {sum(reply == 'expected' for reply in replies)}/{len(replies)} | "
        f"{len(replies)} |" in log
    )
    transcripts = sorted((output_dir / "case").glob("attempt-*.md"))
    assert len(transcripts) == len(replies)
    for path, reply in zip(transcripts, replies, strict=True):
        assert reply in path.read_text(encoding="utf-8")


@pytest.mark.parametrize("diagnostic_attempts", [1, 3], ids=["local", "ci-diagnostics"])
@pytest.mark.parametrize(
    "verdicts",
    list(product([False, True], repeat=3)),
    ids=lambda items: "-".join("pass" if v else "fail" for v in items),
)
def test_two_of_three_always_runs_every_conversation(tmp_path, capsys, verdicts, diagnostic_attempts):
    case = definition(
        tmp_path,
        "attempts: 3\nrequired_passes: 2\nsteps: [{user: hi}, {assistant: {contains_any: [expected]}}]",
    )
    provider = ScriptedProvider(
        [
            response
            for passed in verdicts
            for response in (
                [tool_call("read", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC}))],
                [TextDelta("expected" if passed else "wrong"), ResponseEnd("stop")],
            )
        ]
    )
    factory = FakeSandboxFactory()
    output_dir = tmp_path / "results"
    passed = asyncio.run(
        run_cases([case], provider, settings(), factory, diagnostic_attempts=diagnostic_attempts, output_dir=output_dir)
    )
    assert passed is (sum(verdicts) >= 2)
    assert len(factory.created) == 3 and all(sandbox.closed for sandbox in factory.created)
    assert all(sum(message["role"] == "user" for message in request) == 1 for request in provider.requests)
    assert len(list((output_dir / "case").glob("attempt-*.md"))) == 3
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [item["passed"] for item in record["attempts"]] == list(verdicts)
    assert record["outcomes"] == [
        {
            "case": "case",
            "testcase": "case.yaml",
            "passed": passed,
            "outcome": "PASS" if passed else "FAIL",
            "passed_attempts": sum(verdicts),
            "executed_attempts": 3,
            "required_passes": 2,
            "infrastructure_errors": 0,
        }
    ]
    assert f"| case | {'PASS' if passed else 'FAIL'} | {sum(verdicts)}/3 | 2 |" in capsys.readouterr().out


def test_passes_are_not_pooled_between_repetitions_or_cases(tmp_path):
    case = definition(
        tmp_path,
        "attempts: 3\nrequired_passes: 2\nsteps: [{user: hi}, {assistant: {contains_any: [expected]}}]",
    )
    strict_case = replace(case, path=tmp_path / "strict.yaml", attempts=1, required_passes=1)
    # One repeated case passes. Another fails with one pass. A strict case still fails.
    provider = ScriptedProvider(
        [
            [TextDelta(reply), ResponseEnd("stop")]
            for reply in ["expected"] * 4 + ["wrong", "wrong", "expected", "wrong"]
        ]
    )
    assert not asyncio.run(
        run_cases(
            [case, strict_case], provider, settings(), FakeSandboxFactory(), repeat=2, output_dir=tmp_path / "results"
        )
    )
    record = json.loads((tmp_path / "results/timings.json").read_text(encoding="utf-8"))
    assert [outcome["passed"] for outcome in record["outcomes"]] == [True, False, True, False]
    assert [outcome["required_passes"] for outcome in record["outcomes"]] == [2, 2, 1, 1]
    assert len(list((tmp_path / "results/case/run-1").glob("attempt-*.md"))) == 3
    assert len(list((tmp_path / "results/case/run-2").glob("attempt-*.md"))) == 3


def test_parallel_repetitions_bound_concurrency_and_retain_failed_attempts(tmp_path, monkeypatch):
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: hi}]")
    paths = []
    active = peak = 0

    async def exercise():
        release = asyncio.Event()
        running = set()

        async def attempt(case, *args, transcript_path, **kwargs):
            nonlocal active, peak
            assert kwargs["judge_attempts"] == 3
            repetition = transcript_path.parent.name
            assert repetition not in running
            running.add(repetition)
            active += 1
            peak = max(peak, active)
            if active == 4:
                release.set()
            await release.wait()
            await asyncio.sleep(0)
            paths.append(transcript_path)
            transcript_path.parent.mkdir(parents=True, exist_ok=True)
            transcript_path.write_text("Conversation\n", encoding="utf-8")
            running.remove(repetition)
            active -= 1
            return repetition != "run-2" or transcript_path.name != "attempt-1.md"

        monkeypatch.setattr(runner, "run_case", attempt)
        return await asyncio.wait_for(
            run_cases([case], None, settings(), None, diagnostic_attempts=3, jobs=4, repeat=12, output_dir=tmp_path),
            timeout=5,
        )

    assert not asyncio.run(exercise())
    assert peak == 4 and active == 0
    assert len(paths) == len(set(paths)) == 14
    assert len({path.parent for path in paths}) == 12
    assert len(list((tmp_path / "case" / "run-2").glob("attempt-*.md"))) == 3


@pytest.mark.parametrize(
    ("limit", "requested", "repeat", "expected"),
    [(4, None, 12, 4), (8, 2, 12, 2), (40, None, 30, 20), (0, None, 12, None)],
)
def test_cli_discovers_capacity_and_bounds_parallel_repetitions(
    tmp_path, monkeypatch, limit, requested, repeat, expected
):
    from nurse_scheduling.ai.litellm_concurrency import ProviderCapacity
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: hi}]")
    monkeypatch.setattr(AiSettings, "from_env", settings)
    monkeypatch.setattr(runner, "TRANSCRIPTS", tmp_path / "transcripts")
    monkeypatch.setattr(runner, "create_sandbox_factory", lambda *_: FakeSandboxFactory())
    calls = []

    def discover(*args):
        assert args == (settings().provider_base_url, settings().provider_api_key, settings().provider_model)
        return ProviderCapacity("test", (), limit, "test capacity")

    async def execute(*args, jobs, repeat, **kwargs):
        calls.append((jobs, repeat))
        return True

    monkeypatch.setattr(runner, "discover_capacity", discover)
    monkeypatch.setattr(runner, "run_cases", execute)
    argv = ["run", str(case.path), "--repeat", str(repeat)]
    if requested is not None:
        argv += ["--jobs", str(requested)]
    assert main(argv) == (0 if expected else 2)
    assert calls == ([(expected, repeat)] if expected else [])
    reports = list((tmp_path / "transcripts").glob("*/concurrency.json"))
    if expected:
        assert json.loads(reports[0].read_text(encoding="utf-8"))["jobs"] == expected
    else:
        assert not reports


@pytest.mark.parametrize("passed", [True, False], ids=["passing-summary", "failed-conversation"])
def test_save_all_conversations_and_print_only_failures(tmp_path, capsys, passed):
    from nurse_scheduling.ai.provider import ReasoningDelta

    case = definition(
        tmp_path,
        "steps: [{user: Read the people.}, {user: Thanks.}, {assistant: {contains_any: ["
        + ("welcome" if passed else "missing")
        + "]}}]",
    )
    provider = ScriptedProvider(
        [
            [
                ReasoningDelta("Inspect the schedule."),
                tool_call("r", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})),
            ],
            [TextDelta("No people."), ResponseEnd("stop")],
            [TextDelta("You're welcome."), ResponseEnd("stop")],
        ]
    )
    transcript = tmp_path / "transcripts" / "attempt-1.md"
    assert asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), transcript_path=transcript)) is passed
    saved = transcript.read_text(encoding="utf-8")
    assert all(
        text in saved
        for text in [
            "Read the people.",
            "Inspect the schedule.",
            "You're welcome.",
            "Schedule before",
            "Schedule after",
        ]
    )
    assert ("# case.yaml: PASS" if passed else "# case.yaml: FAIL") in saved
    log = capsys.readouterr().out
    if passed:
        assert re.fullmatch(
            re.escape(f"PASS {case.path} (2 turns); transcript: {transcript}")
            + r"; total \d+\.\d{3} s, agent \d+\.\d{3} s, judge \d+\.\d{3} s\n",
            log,
        )
        return
    assert log.count("## Turn ") == 2
    assert all(
        text in log
        for text in [
            "Read the people.",
            "Inspect the schedule.",
            "No people.",
            "Thanks.",
            "You're welcome.",
            "Tool Result",
            "people:",
            "Schedule before",
            "Schedule after",
        ]
    )
    assert str(transcript) in log


@pytest.mark.parametrize(
    ("reply", "verdict", "expected"),
    [("你好！可以協助您排班。", True, True), ("English reply.", False, False), ("", True, False)],
)
def test_judge_only_assistant_assertions(tmp_path, reply, verdict, expected):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {judge: Reply in Traditional Chinese.}}]")
    provider = ScriptedProvider([[TextDelta(reply), ResponseEnd("stop")]])
    judge = ScriptedProvider(
        [[TextDelta(json.dumps({"passed": verdict, "reason": "Language checked."})), ResponseEnd("stop")]]
    )
    assert asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge)) is expected
    assert len(judge.requests) == int(bool(reply.strip()))


@pytest.mark.parametrize(
    "assertion", ["{}", "{judge: '', case_sensitive: true}", "{judge: Reply in English., case_sensitive: false}"]
)
def test_invalid_judge_only_assertions(tmp_path, assertion):
    with pytest.raises(DefinitionError):
        definition(tmp_path, "steps: [{user: hi}, {assistant: " + assertion + "}]")


@pytest.mark.parametrize("rubric", ["", None, True, {"contains": "here"}], ids=["empty", "null", "boolean", "mapping"])
def test_invalid_judge_rubrics_fail_without_credentials(tmp_path, rubric):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"contains_any": ["hi"], "judge": rubric}}]})
    with pytest.raises(DefinitionError, match="judge must be a nonempty rubric"):
        definition(tmp_path, text)


@pytest.mark.parametrize("context", [None, "conversation", "replies", "characters"])
def test_judge_context_keeps_replies_and_preserves_full_transcript(tmp_path, context):
    assertion = {"judge": "Check the reply."}
    if context is not None:
        assertion["judge_context"] = context
    case = definition(
        tmp_path,
        json.dumps(
            {"steps": [{"user": "Earlier request."}, {"user": "Read the Schedule Spec."}, {"assistant": assertion}]}
        ),
    )
    provider = ScriptedProvider(
        [
            [TextDelta("Earlier answer."), ResponseEnd("stop")],
            [
                TextDelta("Intermediate answer."),
                tool_call("read-1", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})),
            ],
            [TextDelta("The Schedule Spec is empty."), ResponseEnd("stop")],
        ]
    )
    judge = ScriptedProvider([[TextDelta('{"passed": false, "reason": "Known failure."}'), ResponseEnd("stop")]])
    transcript = tmp_path / "attempt.md"
    assert not asyncio.run(
        run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, transcript_path=transcript)
    )
    evidence = json.loads(judge.requests[0][1]["content"])["conversation"]
    assert len(evidence) == 1
    assert evidence[0]["user"] == "Read the Schedule Spec."
    events = evidence[0]["events"]
    assert [event["text"] for event in events if event["kind"] == "assistant" and event["text"]] == [
        "The Schedule Spec is empty."
    ]
    if context != "conversation":
        assert all(event["kind"] == "assistant" for event in events)
    else:
        assert {event["kind"] for event in events} == {"assistant", "tool", "tool_result"}
    saved = transcript.read_text(encoding="utf-8")
    assert "Earlier answer." in saved and "Intermediate answer." in saved
    assert "Earlier answer." in json.dumps(provider.requests[-1])
    assert "### Tool Result" in saved and "people:" in saved
    assert "Known failure." in saved and "Verdict: **FAIL**" in saved
    assert f"Judge context: `{context or 'replies'}`." in saved


@pytest.mark.parametrize("context", [None, "", True, ["replies"], {"mode": "replies"}, "tools"])
def test_invalid_judge_context_fails_without_credentials(tmp_path, context):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"judge": "English.", "judge_context": context}}]})
    with pytest.raises(DefinitionError, match="judge_context must be conversation, replies, or characters"):
        definition(tmp_path, text)


def test_judge_context_requires_judge(tmp_path):
    with pytest.raises(DefinitionError, match="judge_context requires judge"):
        definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [hi], judge_context: replies}}]")


def test_direct_judge_ignores_previous_turns_and_incomplete_latest_drafts():
    provider = ScriptedProvider(
        [[TextDelta('{"passed": true, "reason": "Latest reply checked."}'), ResponseEnd("stop")]]
    )
    trace = [
        {"user": "Earlier request", "events": [{"kind": "assistant", "text": "Earlier answer", "stop_reason": "stop"}]},
        {
            "user": "Current request",
            "events": [
                {"kind": "assistant", "text": "Latest answer", "stop_reason": "stop"},
                {"kind": "assistant", "text": "Interrupted draft", "stop_reason": "length"},
                {"kind": "assistant", "text": "Omitted answer", "stop_reason": "stop", "context_omitted": True},
                {"kind": "assistant", "text": "   ", "stop_reason": "stop"},
            ],
        },
    ]
    result = asyncio.run(evaluate(provider, "Check the latest reply.", trace, "test"))
    assert result["passed"]
    evidence = json.loads(provider.requests[0][1]["content"])["conversation"]
    assert evidence == [
        {"user": "Current request", "events": [{"kind": "assistant", "text": "Latest answer", "stop_reason": "stop"}]}
    ]


def test_character_judge_preserves_full_reply_and_separates_exact_quoted_source():
    provider = ScriptedProvider([[TextDelta('{"passed": false, "reason": "个 is Simplified."}'), ResponseEnd("stop")]])
    user = "保留人名「张伟」與檔名 `简体排班.yaml`，其餘使用繁體中文。"
    reply = "你好個个個𠀀。來源「张伟」與 `简体排班.yaml`。另說「这里」。"
    trace = [
        {"user": "前一個問題", "events": [{"kind": "assistant", "text": "以前丙", "stop_reason": "stop"}]},
        {
            "user": user,
            "events": [
                {"kind": "assistant", "text": "中間乙", "stop_reason": "stop"},
                {"kind": "tool_result", "text": "工具丁"},
                {"kind": "assistant", "text": reply, "reasoning": "隱藏戊", "stop_reason": "stop"},
                {"kind": "assistant", "text": "中斷己", "stop_reason": "length"},
            ],
        },
    ]
    result = asyncio.run(evaluate(provider, "Check Traditional Chinese.", trace, "test", context="characters"))
    assert not result["passed"]
    evidence = json.loads(provider.requests[0][1]["content"])
    assert evidence["assistant_character_inventory"] == "你 好 個 个 𠀀 來 源 與 另 說 这 里"
    assert evidence["preserved_source_literals"] == ["张伟", "简体排班.yaml"]
    assert evidence["conversation"] == [
        {"user": user, "events": [{"kind": "assistant", "text": reply, "stop_reason": "stop"}]}
    ]


def test_character_judge_routes_separately_from_normal_judges(tmp_path):
    case = definition(
        tmp_path,
        json.dumps(
            {
                "steps": [
                    {"user": "你好"},
                    {"assistant": {"judge": "Traditional Chinese.", "judge_context": "characters"}},
                    {"user": "Hello"},
                    {"assistant": {"judge": "English."}},
                ]
            }
        ),
    )
    agent = ScriptedProvider([[TextDelta("你好。"), ResponseEnd("stop")], [TextDelta("Hello."), ResponseEnd("stop")]])
    normal = ScriptedProvider([[TextDelta('{"passed": true, "reason": "English."}'), ResponseEnd("stop")]])
    characters = ScriptedProvider([[TextDelta('{"passed": true, "reason": "Traditional."}'), ResponseEnd("stop")]])
    assert asyncio.run(
        run_case(
            case,
            agent,
            settings(),
            FakeSandboxFactory(),
            judge_provider=normal,
            character_judge_provider=characters,
        )
    )
    assert len(characters.requests) == len(normal.requests) == 1
    assert json.loads(characters.requests[0][1]["content"])["assistant_character_inventory"] == "你 好"
    ordinary = json.loads(normal.requests[0][1]["content"])
    assert "assistant_character_inventory" not in ordinary
    assert ordinary["conversation"][0]["events"][0]["text"] == "Hello."


@pytest.mark.parametrize("judge_model", ["unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", "other-model"])
def test_cli_character_judge_bounds_output_without_changing_normal_judges(tmp_path, monkeypatch, judge_model):
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: 你好}, {assistant: {judge: Traditional., judge_context: characters}}]")
    providers = [
        ScriptedProvider([[TextDelta("你好。"), ResponseEnd("stop")]]),
        ScriptedProvider([]),
        ScriptedProvider([[TextDelta('{"passed": true, "reason": "Traditional."}'), ResponseEnd("stop")]]),
    ]
    configured = []

    def create_provider(configuration, **kwargs):
        configured.append((configuration.provider_max_attempts, kwargs.get("parameters")))
        return providers[len(configured) - 1]

    monkeypatch.setenv("AI_TEST_JUDGE_MODEL", judge_model)
    monkeypatch.setattr(AiSettings, "from_env", lambda: replace(settings(), provider_max_attempts=8))
    monkeypatch.setattr(runner, "OpenAiCompatibleProvider", create_provider)
    monkeypatch.setattr(runner, "create_sandbox_factory", lambda *_: FakeSandboxFactory())
    monkeypatch.setattr(runner, "TRANSCRIPTS", tmp_path / "transcripts")
    assert main(["run", str(case.path)]) == 0
    assert [attempts for attempts, _ in configured] == [5, 5, 5]
    assert configured[0][1] is None
    assert configured[1][1] == judge_parameters()
    assert configured[1][1]["response_format"]["json_schema"]["strict"] is True
    assert "max_tokens" not in configured[1][1] and "chat_template_kwargs" not in configured[1][1]
    parameters = configured[2][1]
    assert parameters["max_tokens"] == 512
    assert parameters["response_format"]["type"] == "json_schema"
    reason = parameters["response_format"]["json_schema"]["schema"]["properties"]["reason"]
    assert reason["minLength"] == 1 and reason["maxLength"] == 240
    assert ("chat_template_kwargs" in parameters) is ("qwen" in judge_model.casefold())
    if "qwen" in judge_model.casefold():
        assert parameters["chat_template_kwargs"] == {"enable_thinking": False}
    assert not providers[1].requests
    assert len(providers[2].requests) == 1


@pytest.mark.parametrize("count", [True, False, 0, -1, 1.5, "12", [], {}])
def test_invalid_judge_point_counts(tmp_path, count):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"judge": "Cover both points.", "count": count}}]})
    with pytest.raises(DefinitionError, match="count must be a positive integer or null"):
        definition(tmp_path, text)


@pytest.mark.parametrize("count", [None, 2])
def test_judge_point_count_requires_judge(tmp_path, count):
    text = json.dumps({"steps": [{"user": "hi"}, {"assistant": {"contains_any": ["hi"], "count": count}}]})
    with pytest.raises(DefinitionError, match="count requires judge"):
        definition(tmp_path, text)


@pytest.mark.parametrize("count", [None, 12])
def test_judge_point_count_reports_missing_points_in_transcript(tmp_path, count):
    rubric = "Ask for the scheduling information."
    case = definition(
        tmp_path,
        json.dumps({"steps": [{"user": "hi"}, {"assistant": {"judge": rubric, "count": count}}]}),
    )
    reason = "10/12. Points (3) and (4) are missing." if count else "Scheduling information is missing."
    provider = ScriptedProvider([[TextDelta("What dates should I schedule?"), ResponseEnd("stop")]])
    judge = ScriptedProvider([[TextDelta(json.dumps({"passed": False, "reason": reason})), ResponseEnd("stop")]])
    transcript = tmp_path / "attempt.md"
    assert not asyncio.run(
        run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, transcript_path=transcript)
    )
    request = json.loads(judge.requests[0][1]["content"])
    if count is None:
        assert request["rubric"] == rubric
    else:
        assert "N/12" in request["rubric"]
        assert "omitted or incomplete point by number" in request["rubric"]
    assert reason in transcript.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    ("reply", "judge_pass", "expected"),
    [
        ("You're already here.", True, True),
        ("You already know the menu. Go to AI Assistant.", False, False),
        ("You're speaking to the AI assistant right now.", True, False),
        ("Go to AI Assistant.", False, False),
    ],
    ids=["both-pass", "term-only", "judge-only", "both-fail"],
)
def test_combined_phrase_and_judge_assertions_always_run_judge(tmp_path, capsys, reply, judge_pass, expected):
    case = definition(
        tmp_path,
        """steps:
  - user: Open the assistant.
  - assistant:
      contains_any: [already]
      judge: Explain that the user is already interacting with the AI assistant in this chat.
""",
    )
    provider = ScriptedProvider([[TextDelta(reply), ResponseEnd("stop")]])
    judge = ScriptedProvider(
        [[TextDelta(json.dumps({"passed": judge_pass, "reason": "Semantic verdict."})), ResponseEnd("stop")]]
    )
    transcript = tmp_path / "attempt-1.md"
    assert (
        asyncio.run(
            run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, transcript_path=transcript)
        )
        is expected
    )
    saved = transcript.read_text(encoding="utf-8")
    assert f"Verdict: **{'PASS' if judge_pass else 'FAIL'}**" in saved
    assert "Semantic verdict." in saved and "Judge request:" in saved
    log = capsys.readouterr().out
    if expected:
        assert re.fullmatch(
            re.escape(f"PASS {case.path} (1 turns); transcript: {transcript}")
            + r"; total \d+\.\d{3} s, agent \d+\.\d{3} s, judge \d+\.\d{3} s\n",
            log,
        )
    else:
        assert f"Verdict: **{'PASS' if judge_pass else 'FAIL'}**" in log
        rubric = next(step.value["judge"] for step in case.steps if step.kind == "assistant" and "judge" in step.value)
        assert rubric in log
        assert "Semantic verdict." in log and "Judge request:" in log
    assert len(judge.requests) == 1
    assert all("current-schedule-spec.yaml" not in str(message) for message in judge.requests[0])
    assert any(reply in message.get("content", "") for message in judge.requests[0])
    if not judge_pass:
        assert "(judge): Semantic verdict." in log


@pytest.mark.parametrize(
    "response",
    [
        "not JSON",
        '{"passed": "true", "reason": "wrong type"}',
        '{"passed": true}',
        '{"passed": true, "reason": ""}',
        '{"passed": true, "reason": "ok", "extra": 1}',
    ],
    ids=["invalid-json", "string-boolean", "missing-reason", "empty-reason", "unknown-field"],
)
def test_malformed_judge_responses_fail_and_keep_raw_evidence(response):
    provider = ScriptedProvider([[TextDelta(response), ResponseEnd("stop")]])
    result = asyncio.run(evaluate(provider, "Clearly acknowledge current chat.", [], "judge-model"))
    assert result["passed"] is False and result["error"]
    assert result["response"] == response and result["model"] == "judge-model"


@pytest.mark.parametrize("failure", ["provider", "length", "missing-end", "tool"], ids=str)
def test_judge_execution_failures_never_pass(failure):
    class Provider:
        async def stream_events(self, messages):
            yield TextDelta('{"passed": true, "reason": "ok"}')
            if failure == "provider":
                raise RuntimeError("provider-secret connection failed")
            if failure == "length":
                yield ResponseEnd("length")
            if failure == "tool":
                yield tool_call("r", "read", "{}")

    result = asyncio.run(evaluate(Provider(), "Current chat.", [], "test"))
    assert result["passed"] is False and result["error"]
    assert result["response"]


@pytest.mark.parametrize(
    "verdicts",
    [[True], [False, True, True], [False, False, False], [None, True, False]],
    ids=["first-pass", "later-pass", "all-fail", "first-error"],
)
def test_judge_diagnostics_preserve_initial_failure_without_replaying_agent(tmp_path, verdicts):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {judge: Reply in English.}}]")
    provider = ScriptedProvider([[TextDelta("Hello."), ResponseEnd("stop")]])
    judge = ScriptedProvider(
        [
            [
                TextDelta("invalid" if passed is None else json.dumps({"passed": passed, "reason": "Checked."})),
                ResponseEnd("stop"),
            ]
            for passed in verdicts
        ]
    )
    transcript = tmp_path / "conversation.md"
    assert asyncio.run(
        run_case(
            case,
            provider,
            settings(),
            FakeSandboxFactory(),
            judge_provider=judge,
            judge_attempts=3,
            transcript_path=transcript,
        )
    ) is (verdicts[0] is True)
    assert len(provider.requests) == 1
    assert len(judge.requests) == len(verdicts)
    assert all(request == judge.requests[0] for request in judge.requests)
    saved = transcript.read_text(encoding="utf-8")
    assert saved.count("### Judge\n") == len(verdicts)
    for attempt, passed in enumerate(verdicts, 1):
        assert f"Judge attempt: {attempt}." in saved
        if passed is not True:
            assert f"(judge): attempt {attempt}:" in saved


@pytest.mark.parametrize("stop_reason", ["stop", "length"])
def test_judge_skips_missing_completed_replies(capsys, stop_reason):
    case = load_case(TESTCASES / "basics" / "00_open-ai-assistant_already-here.yaml")
    reply = "   " if stop_reason == "stop" else "Partial reply."
    provider = ScriptedProvider([[TextDelta(reply), ResponseEnd(stop_reason)]])
    judge = ScriptedProvider([])
    assert not asyncio.run(
        run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, judge_attempts=3)
    )
    log = capsys.readouterr().out
    assert "No completed assistant reply to judge." in log
    assert "### Judge Skipped" in log
    assert not judge.requests
    if stop_reason != "stop":
        assert "(execution):" in log and "Partial reply." in log


def test_judge_runs_after_execution_failure_when_completed_reply_exists(capsys):
    case = load_case(TESTCASES / "basics" / "00_open-ai-assistant_already-here.yaml")
    provider = ScriptedProvider(
        [
            [
                TextDelta("I will inspect the Schedule Spec."),
                tool_call("read-1", "read", json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})),
            ],
            [TextDelta("Partial reply."), ResponseEnd("length")],
        ]
    )
    judge = ScriptedProvider(
        [[TextDelta('{"passed": true, "reason": "Completed introduction."}'), ResponseEnd("stop")]]
    )
    assert not asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge))
    log = capsys.readouterr().out
    assert "(execution):" in log and "Partial reply." in log
    assert "Verdict: **PASS**" in log
    assert len(judge.requests) == 1
    request = json.loads(judge.requests[0][1]["content"])
    replies = [event["text"] for event in request["conversation"][0]["events"] if event["kind"] == "assistant"]
    assert replies == ["I will inspect the Schedule Spec."]


def test_earlier_reply_does_not_trigger_judging_an_incomplete_later_turn(tmp_path, capsys):
    case = definition(
        tmp_path, "steps: [{user: hi}, {assistant: {judge: English.}}, {user: again}, {assistant: {judge: English.}}]"
    )
    provider = ScriptedProvider(
        [[TextDelta("Hello."), ResponseEnd("stop")], [TextDelta("Partial reply."), ResponseEnd("length")]]
    )
    judge = ScriptedProvider([[TextDelta('{"passed": true, "reason": "English."}'), ResponseEnd("stop")]])
    assert not asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge))
    assert len(judge.requests) == 1
    log = capsys.readouterr().out
    assert "turn 2, step 4 (judge): No completed assistant reply to judge." in log
    assert "Verdict: **PASS**" in log


def test_judge_cancellation_closes_stream():
    async def run():
        started = asyncio.Event()

        class Provider:
            closed = False

            async def stream_events(self, messages):
                try:
                    yield TextDelta("partial verdict")
                    started.set()
                    await asyncio.Event().wait()
                finally:
                    self.closed = True

        provider = Provider()
        task = asyncio.create_task(evaluate(provider, "Current chat.", [], "test"))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert provider.closed

    asyncio.run(run())


@pytest.mark.parametrize("target", ["agent", "judge"])
@pytest.mark.parametrize(
    ("failure", "recover"),
    [(failure, recover) for failure in [429, 503, "timeout", "connection"] for recover in [True, False]]
    + [(401, False), ("quota", False)],
    ids=lambda value: str(value),
)
def test_provider_retries_resume_requests_without_replaying_tools(tmp_path, monkeypatch, target, failure, recover):
    from nurse_scheduling.ai import provider as provider_module
    from tests.ai.judge import SYSTEM

    case = definition(
        tmp_path,
        "steps: [{user: Read the schedule.}, {tool: read}, "
        "{assistant: {contains_any: [Completed], judge: Reply in English.}}]",
    )
    requests = {"agent": [], "judge": []}
    delays = []

    def response(delta, finish):
        chunks = [{"choices": [{"delta": delta, "finish_reason": finish}]}]
        body = "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    def handle(request):
        payload = json.loads(request.content)
        role = "judge" if payload["messages"][0]["content"] == SYSTEM else "agent"
        requests[role].append(payload)
        if role == "agent" and len(requests[role]) == 1:
            call = {
                "index": 0,
                "id": "read-once",
                "function": {"name": "read", "arguments": json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})},
            }
            return response({"tool_calls": [call]}, "tool_calls")
        attempt = len(requests[role]) - (role == "agent")
        if role == target and (not recover or attempt < 5):
            if failure == "timeout":
                raise httpx.ReadTimeout("request stalled", request=request)
            if failure == "connection":
                raise httpx.ConnectError("connection lost", request=request)
            if failure == "quota":
                return httpx.Response(429, text='{"code":"insufficient_quota"}')
            return httpx.Response(failure, text="provider unavailable")
        text = '{"passed": true, "reason": "Completed in English."}' if role == "judge" else "Completed."
        return response({"content": text}, "stop")

    async def pause(delay):
        delays.append(delay)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        provider_module.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs),
    )
    monkeypatch.setattr(provider_module.asyncio, "sleep", pause)
    monkeypatch.setattr("nurse_scheduling.ai.provider_retry.random.random", lambda: 0)
    provider = OpenAiCompatibleProvider(settings())
    provider.context_tokens = 262144
    provider._context_tokens_loaded = True
    transcript = tmp_path / "conversation.md"
    transient = failure not in {401, "quota"}
    if recover and transient:
        assert asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), transcript_path=transcript))
    else:
        # Exhausted provider retries are infrastructure errors, not testcase failures.
        with pytest.raises(InfrastructureError):
            asyncio.run(run_case(case, provider, settings(), FakeSandboxFactory(), transcript_path=transcript))
    attempts = requests[target][1:] if target == "agent" else requests[target]
    assert len(attempts) == (5 if transient else 1)
    assert all(payload == attempts[0] for payload in attempts)
    assert delays == ([2, 4, 8, 8] if transient else [])
    saved = transcript.read_text(encoding="utf-8")
    assert saved.count("### Tool\n") == 1
    if transient:
        assert "attempt 5 of 5" in saved


def test_judge_retries_discard_partial_verdict_and_keep_evidence():
    reply = '{"passed": true, "reason": "Complete verdict."}'
    provider = ScriptedProvider(
        [
            [
                TextDelta("partial JSON"),
                ReasoningDelta("interrupted"),
                ProviderRetry("Retrying"),
                TextDelta(reply),
                ReasoningDelta("completed"),
                ResponseEnd("stop"),
            ]
        ]
    )
    result = asyncio.run(evaluate(provider, "Complete reply.", [], "test"))
    assert result["passed"] is True and result["error"] is None
    assert result["response"] == reply and result["reasoning"] == "completed"
    assert result["retries"] == [{"message": "Retrying", "response": "partial JSON", "reasoning": "interrupted"}]


@pytest.mark.parametrize("reply", ["Completed.", "Unrelated."], ids=["matches", "does-not-match"])
def test_interrupted_agent_drafts_are_saved_but_never_asserted_or_judged(tmp_path, reply):
    case = definition(
        tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [Completed], judge: Reply in English.}}]"
    )
    provider = ScriptedProvider(
        [
            [
                TextDelta("Completed in an interrupted draft."),
                ProviderRetry("Retrying"),
                TextDelta(reply),
                ResponseEnd("stop"),
            ]
        ]
    )
    judge = ScriptedProvider([[TextDelta('{"passed": true, "reason": "English."}'), ResponseEnd("stop")]])
    transcript = tmp_path / "conversation.md"
    assert asyncio.run(
        run_case(case, provider, settings(), FakeSandboxFactory(), judge_provider=judge, transcript_path=transcript)
    ) is (reply == "Completed.")
    assert "interrupted draft" in transcript.read_text(encoding="utf-8")
    assert "interrupted draft" not in json.dumps(judge.requests)


@pytest.mark.parametrize("max_attempts", [2, 5, 8])
def test_cli_caps_provider_attempts_for_agent_and_judge(tmp_path, monkeypatch, max_attempts):
    from tests.ai import runner

    configured = []
    provider = ScriptedProvider([[TextDelta("Hello."), ResponseEnd("stop")]])

    def create_provider(settings, **kwargs):
        configured.append(settings.provider_max_attempts)
        return provider

    case = definition(tmp_path, "steps: [{user: hi}]")
    monkeypatch.setattr(AiSettings, "from_env", lambda: replace(settings(), provider_max_attempts=max_attempts))
    monkeypatch.setattr(runner, "OpenAiCompatibleProvider", create_provider)
    monkeypatch.setattr(runner, "create_sandbox_factory", lambda *_: FakeSandboxFactory())
    monkeypatch.setattr(runner, "TRANSCRIPTS", tmp_path / "transcripts")
    assert main(["run", str(case.path)]) == 0
    assert configured == [min(max_attempts, 5)] * 2


def test_cli_run_saves_successful_conversation_by_default(tmp_path, monkeypatch, capsys):
    from tests.ai import runner

    case = definition(tmp_path, "steps: [{user: hi}]")
    provider = ScriptedProvider([[TextDelta("Successful local reply."), ResponseEnd("stop")]])
    output_dir = tmp_path / "transcripts"
    from nurse_scheduling.ai.litellm_concurrency import ProviderCapacity

    monkeypatch.setattr(runner, "discover_capacity", lambda *_: ProviderCapacity("test", (), 4, "test capacity"))
    monkeypatch.setattr(runner, "TRANSCRIPTS", output_dir)
    monkeypatch.setattr(AiSettings, "from_env", settings)
    monkeypatch.setattr(runner, "OpenAiCompatibleProvider", lambda *args, **kwargs: provider)
    monkeypatch.setattr(runner, "create_sandbox_factory", lambda *_: FakeSandboxFactory())
    assert main(["run", str(case.path)]) == 0
    transcripts = list(output_dir.glob("*/case/attempt-1.md"))
    assert len(transcripts) == 1
    assert "Successful local reply." in transcripts[0].read_text(encoding="utf-8")
    log = capsys.readouterr().out
    assert str(transcripts[0]) in log and "Successful local reply." not in log


class FailingProvider(ScriptedProvider):
    """Raise an exception item instead of streaming its events."""

    async def stream_events(self, messages, tools=()):
        self.requests.append(messages)
        events = next(self.responses)
        if isinstance(events, BaseException):
            raise events
        for event in events:
            yield event


def download_error(cause: SandboxError) -> SandboxDownloadError:
    try:
        raise SandboxDownloadError(str(cause)) from cause
    except SandboxDownloadError as error:
        return error


@pytest.mark.parametrize(
    ("error", "infrastructure"),
    [
        (ProviderError("provider unavailable"), True),
        (ProviderContextOverflowError("too long"), False),
        (ProviderResponseLimitError("reply too long"), False),
        (SandboxError("E2B rejected the request"), True),
        (SandboxCleanupError("sandbox could not be destroyed"), True),
        (SandboxAttachmentUnavailableError("attachment missing"), True),
        (SandboxTurnTimeoutError("turn exceeded its deadline"), False),
        (SandboxCandidateError("candidate failed review"), False),
        (download_error(SandboxError("E2B could not read sandbox file")), True),
        (SandboxDownloadValidationError("The generated ZIP exceeds the download size limit."), False),
        (RuntimeError("assistant response ended with error"), False),
    ],
    ids=lambda value: type(value).__name__ if isinstance(value, BaseException) else str(value),
)
def test_infrastructure_errors_exclude_failures_the_model_can_cause(error, infrastructure):
    assert is_infrastructure_error(error) is infrastructure


def test_infrastructure_error_reruns_the_attempt_without_counting_it(tmp_path, capsys):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    provider = FailingProvider([SandboxError("E2B rejected the request"), [TextDelta("expected"), ResponseEnd("stop")]])
    output_dir = tmp_path / "results"
    assert asyncio.run(
        run_cases([case], provider, settings(), FakeSandboxFactory(), diagnostic_attempts=3, output_dir=output_dir)
    )
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [(item["attempt"], item["retry"], item["outcome"]) for item in record["attempts"]] == [
        (1, 0, "ERROR"),
        (1, 1, "PASS"),
    ]
    assert (
        record["outcomes"][0] | {"outcome": "PASS", "executed_attempts": 1, "infrastructure_errors": 1}
        == (record["outcomes"][0])
    )
    assert sorted(path.name for path in (output_dir / "case").iterdir()) == ["attempt-1-retry-1.md", "attempt-1.md"]
    saved = (output_dir / "case/attempt-1.md").read_text(encoding="utf-8")
    assert saved.startswith("# case.yaml: ERROR\n")
    assert "(infrastructure): E2B rejected the request" in saved
    assert "Judge" not in saved
    assert "| case | 1 (retry 1) | PASS |" in capsys.readouterr().out


def test_unresolved_infrastructure_errors_report_error_instead_of_failure(tmp_path, capsys):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    provider = FailingProvider([ProviderError("The AI provider is unavailable.")] * 3)
    output_dir = tmp_path / "results"
    assert not asyncio.run(run_cases([case], provider, settings(), FakeSandboxFactory(), output_dir=output_dir))
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [item["outcome"] for item in record["attempts"]] == ["ERROR"] * 3
    assert (
        record["outcomes"][0] | {"passed": False, "outcome": "ERROR", "executed_attempts": 0} == (record["outcomes"][0])
    )
    out = capsys.readouterr().out
    assert "| case | ERROR | 0/0 | 0 | 3 |" in out
    assert "Testcase failures: 0 case(s). Unresolved infrastructure errors: 1 case(s)." in out


def test_model_failures_are_not_retried_as_infrastructure_errors(tmp_path):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {contains_any: [expected]}}]")
    provider = FailingProvider([RuntimeError("assistant response ended with error")])
    output_dir = tmp_path / "results"
    assert not asyncio.run(run_cases([case], provider, settings(), FakeSandboxFactory(), output_dir=output_dir))
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [item["outcome"] for item in record["attempts"]] == ["FAIL"]
    assert record["outcomes"][0]["outcome"] == "FAIL"


def test_judge_infrastructure_error_after_a_failed_verdict_keeps_the_failure(tmp_path):
    case = definition(tmp_path, "steps: [{user: hi}, {assistant: {judge: English.}}]")
    provider = ScriptedProvider(
        [[TextDelta("Bonjour."), ResponseEnd("stop")], [TextDelta("Hello."), ResponseEnd("stop")]]
    )
    failed = [TextDelta('{"passed": false, "reason": "French."}'), ResponseEnd("stop")]
    passed = [TextDelta('{"passed": true, "reason": "English."}'), ResponseEnd("stop")]
    # The second judge request of the failed attempt diagnoses the failure and hits a provider outage.
    judge = FailingProvider([failed, ProviderError("The AI provider is unavailable."), passed])
    output_dir = tmp_path / "results"
    assert not asyncio.run(
        run_cases(
            [case],
            provider,
            settings(),
            FakeSandboxFactory(),
            diagnostic_attempts=2,
            judge_provider=judge,
            output_dir=output_dir,
        )
    )
    record = json.loads((output_dir / "timings.json").read_text(encoding="utf-8"))
    assert [(item["attempt"], item["retry"], item["outcome"]) for item in record["attempts"]] == [
        (1, 0, "FAIL"),
        (2, 0, "PASS"),
    ]
    assert record["outcomes"][0]["outcome"] == "FAIL"
    saved = (output_dir / "case/attempt-1.md").read_text(encoding="utf-8")
    assert saved.startswith("# case.yaml: FAIL\n")
    assert "(infrastructure): attempt 2: ProviderError: The AI provider is unavailable." in saved


def test_fixed_policy_reports_error_until_failures_exceed_its_allowance(tmp_path):
    case = definition(
        tmp_path,
        "attempts: 3\nrequired_passes: 2\nsteps: [{user: hi}, {assistant: {contains_any: [expected]}}]",
    )
    unavailable = ProviderError("The AI provider is unavailable.")
    provider = FailingProvider([[TextDelta("wrong"), ResponseEnd("stop")], *[unavailable] * 3])
    assert not asyncio.run(run_cases([case], provider, settings(), FakeSandboxFactory(), output_dir=tmp_path / "a"))
    record = json.loads((tmp_path / "a/timings.json").read_text(encoding="utf-8"))
    # One failure is within the allowance of one, so the unresolved error decides the outcome.
    assert record["outcomes"][0]["outcome"] == "ERROR"
    wrong = [TextDelta("wrong"), ResponseEnd("stop")]
    provider = FailingProvider([wrong, wrong, *[unavailable] * 3])
    assert not asyncio.run(run_cases([case], provider, settings(), FakeSandboxFactory(), output_dir=tmp_path / "b"))
    record = json.loads((tmp_path / "b/timings.json").read_text(encoding="utf-8"))
    assert record["outcomes"][0]["outcome"] == "FAIL"
