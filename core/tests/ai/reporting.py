"""Save testcase transcripts and print failures and attempt summaries."""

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

import json
from dataclasses import asdict, dataclass
from pathlib import Path

from nurse_scheduling.ai.config import AiSettings

from .schema import Case


@dataclass
class AttemptTiming:
    """Wall-clock work for one conversation attempt, excluding queue wait."""

    total_seconds: float = 0.0
    agent_seconds: float = 0.0
    judge_seconds: float = 0.0


def _timing_text(timing: dict[str, float]) -> str:
    return (
        f"total {timing['total_seconds']:.3f} s, "
        f"agent {timing['agent_seconds']:.3f} s, judge {timing['judge_seconds']:.3f} s"
    )


def _block(text: str, language: str = "") -> str:
    fence = "```"
    while fence in text:
        fence += "`"
    return f"{fence}{language}\n{text}\n{fence}\n"


def _transcript(record: dict) -> str:
    lines = [f"# {Path(record['case']).name}: {record['status']}\n"]
    lines.append(f"Model: `{record['model']}`. Sandbox template: `{record['template']}`.\n")
    lines.append(f"Timing: {_timing_text(record['timing'])}.\n")
    if record["error"]:
        lines.extend(["## Failures\n", _block(record["error"])])
    for turn in record["turns"]:
        lines.extend(
            [
                f"## Turn {turn['turn']}\n",
                f"Agent time: {turn['agent_seconds']:.3f} s.\n",
                "### User\n",
                _block(turn["user"]),
            ]
        )
        if turn["attachments"]:
            lines.extend(["### Attachments\n", _block(json.dumps(turn["attachments"], indent=2), "json")])
        for event in turn["events"]:
            lines.append(f"### {event['kind'].replace('_', ' ').title()}\n")
            if event["kind"] == "assistant":
                lines.append(_block(event["text"]))
                if event.get("reasoning"):
                    lines.extend(["Reasoning:\n", _block(event["reasoning"])])
                lines.append(
                    _block(
                        json.dumps(
                            {key: value for key, value in event.items() if key not in {"kind", "text", "reasoning"}},
                            ensure_ascii=False,
                            indent=2,
                        ),
                        "json",
                    )
                )
            elif event["kind"] == "judge":
                if "attempt" in event:
                    lines.append(f"Judge attempt: {event['attempt']}.\n")
                lines.append(f"Judge context: `{event['context']}`.\n")
                lines.append(f"Judge time: {event['elapsed_seconds']:.3f} s.\n")
                lines.append(f"Verdict: **{'PASS' if event['passed'] else 'FAIL'}**. Model: `{event['model']}`.\n")
                lines.extend(["Rubric:\n", _block(event["rubric"]), "Explanation:\n", _block(event["reason"])])
                if event["error"]:
                    lines.append(_block(event["error"]))
                if event.get("retries"):
                    lines.extend(
                        [
                            "Provider retries:\n",
                            _block(json.dumps(event["retries"], ensure_ascii=False, indent=2), "json"),
                        ]
                    )
                lines.extend(["Raw response:\n", _block(event["response"], "json")])
                lines.extend(
                    ["Judge request:\n", _block(json.dumps(event["messages"], ensure_ascii=False, indent=2), "json")]
                )
                if event["reasoning"]:
                    lines.extend(["Judge reasoning:\n", _block(event["reasoning"])])
            elif event["kind"] == "tool_result":
                lines.append(f"Tool: `{event['name']}`, succeeded: `{event['ok']}`.\n")
                lines.append(_block(event["text"]))
            else:
                lines.append(_block(json.dumps(event, ensure_ascii=False, indent=2), "json"))
        lines.extend(
            [
                "### Schedule before\n",
                _block(turn["before"], "yaml"),
                "### Schedule after\n",
                _block(turn["after"], "yaml"),
            ]
        )
    return "\n".join(lines)


def print_attempt(
    case: Case,
    errors: list[dict],
    trace: list[dict],
    settings: AiSettings,
    transcript_path: Path | None = None,
    *,
    timing: AttemptTiming,
) -> None:
    record = {
        "case": str(case.path),
        "model": settings.provider_model,
        "template": settings.e2b_template,
        "passed": not errors,
        # E2B and AI provider errors stop the attempt without a testcase verdict.
        "status": "FAIL" if any(item["kind"] != "infrastructure" for item in errors) else "ERROR" if errors else "PASS",
        "error": "\n".join(
            f"turn {item['turn']}, step {item['step']} ({item['kind']}): {item['error']}" for item in errors
        ),
        "turns": trace,
        "timing": asdict(timing),
    }
    text = _transcript(record)
    for secret in (settings.provider_api_key, settings.e2b_api_key):
        if secret:
            text = text.replace(secret, "[redacted]")
    if transcript_path is not None:
        transcript_path.parent.mkdir(parents=True, exist_ok=True)
        transcript_path.write_text(text, encoding="utf-8")
    location = f"; transcript: {transcript_path}" if transcript_path is not None else ""
    if errors:
        print(text + (f"\nTranscript: {transcript_path}" if transcript_path is not None else ""), flush=True)
    else:
        print(f"PASS {case.path} ({len(trace)} turns){location}; {_timing_text(record['timing'])}", flush=True)


def print_summary(results: list[dict], *, outcomes: list[dict], elapsed_seconds: float) -> None:
    text = (
        "# AI testcase attempts\n\nCases must meet their required pass count. "
        "Diagnostic attempts cannot clear a failure. ERROR marks an attempt stopped by an E2B or "
        "AI provider error before any check failed. It reruns with a fresh conversation and never counts as a pass or failure.\n\n"
    )
    text += f"Run wall time: {elapsed_seconds:.3f} s.\n\n"
    text += "| Case | Attempt | Outcome | Total (s) | Agent (s) | Judge (s) |\n| --- | --- | --- | --- | --- | --- |\n"
    for item in results:
        timing = item["timing"]
        attempt = f"{item['attempt']} (retry {item['retry']})" if item["retry"] else item["attempt"]
        text += (
            f"| {item['case']} | {attempt} | "
            f"{item['outcome']} | "
            f"{timing['total_seconds']:.3f} | {timing['agent_seconds']:.3f} | {timing['judge_seconds']:.3f} |\n"
        )
    text += (
        "\n| Case | Outcome | Passed / executed attempts | Required passes | Infrastructure errors |\n"
        "| --- | --- | --- | --- | --- |\n"
    )
    for item in outcomes:
        text += (
            f"| {item['case']} | {item['outcome']} | {item['passed_attempts']}/{item['executed_attempts']} | "
            f"{item['required_passes']} | {item['infrastructure_errors']} |\n"
        )
    failed = sum(item["outcome"] == "FAIL" for item in outcomes)
    unresolved = sum(item["outcome"] == "ERROR" for item in outcomes)
    retried = sum(item["infrastructure_errors"] for item in outcomes)
    text += (
        f"\nTestcase failures: {failed} case(s). Unresolved infrastructure errors: {unresolved} case(s). "
        f"Attempts stopped by infrastructure errors: {retried}.\n"
    )
    print(text, flush=True)
