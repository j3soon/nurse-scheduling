"""Run human-reviewed AI testcases through production workspace APIs."""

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

import argparse
import asyncio
import json
import mimetypes
import os
import shlex
from contextlib import aclosing
from dataclasses import asdict, replace
from datetime import UTC, datetime
from pathlib import Path
from time import perf_counter
from typing import Any

from nurse_scheduling.ai.agent import Agent
from nurse_scheduling.ai.agent_types import (
    AgentMessageEnd,
    AgentProposal,
    AgentToolOutcome,
    AgentToolStart,
    AgentToolUse,
)
from nurse_scheduling.ai.config import AiSettings
from nurse_scheduling.ai.context import (
    SCHEDULE_SPEC_CHANGED_EVENT,
    build_provider_messages,
    cap_transcript,
    project_history,
    retained_entries,
    upload_event,
)
from nurse_scheduling.ai.litellm_concurrency import discover_capacity
from nurse_scheduling.ai.provider import OpenAiCompatibleProvider, ProviderRetry
from nurse_scheduling.ai.sandbox import SandboxError, SandboxFactory, managed_sandbox_factory
from nurse_scheduling.ai.sandbox.factory import create_sandbox_factory
from nurse_scheduling.ai.transcript import AppEventEntry, UserMessage
from nurse_scheduling.ai.workspace import AgentAnalysis, SandboxAttachment, WorkspaceLimits
from nurse_scheduling.ai.workspace_tools import run_workspace

from .assertions import check_event, check_schedule, is_completed_assistant
from .infrastructure import INFRASTRUCTURE_RETRIES, InfrastructureError, is_infrastructure_error
from .judge import character_judge_parameters, evaluate, judge_parameters
from .reporting import AttemptTiming, print_attempt, print_summary
from .schema import FIXTURES, ROOT, TESTCASES, Case, DefinitionError, Step, load_case


class DatedFactory:
    """Set only the disposable sandbox's clock, before workspace hydration."""

    def __init__(self, factory: SandboxFactory) -> None:
        self.factory = factory
        self.date: datetime | None = None

    async def create(self, *, envs: dict[str, str] | None = None):
        sandbox = await self.factory.create(envs=envs)
        if self.date is None:
            return sandbox
        try:
            instant = self.date.timestamp()
            result = await sandbox.run(
                f"sudo -n date --set={shlex.quote('@' + str(instant))} +%s && date +%s", timeout_seconds=10
            )
            readings = [float(line) for line in result.stdout.splitlines()]
            if result.exit_code != 0 or len(readings) != 2 or any(abs(reading - instant) > 10 for reading in readings):
                raise SandboxError("could not set and verify the E2B sandbox clock")
        except BaseException:
            await sandbox.close()
            raise
        return sandbox


def _timezone(date: datetime | None) -> str:
    if date is None:
        return "UTC"
    # POSIX TZ signs are the inverse of ISO 8601 offsets.
    seconds = int(date.utcoffset().total_seconds())
    sign = "-" if seconds >= 0 else "+"
    hours, remainder = divmod(abs(seconds), 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"UTC{sign}{hours:02d}:{minutes:02d}:{seconds:02d}"


async def run_case(
    case: Case,
    provider: Any,
    settings: AiSettings,
    factory: SandboxFactory,
    *,
    judge_provider: Any = None,
    character_judge_provider: Any = None,
    judge_attempts: int = 1,
    transcript_path: Path | None = None,
    timing: AttemptTiming | None = None,
) -> bool:
    """Execute one isolated conversation and retain all assertions and messages."""
    started = perf_counter()
    timing = timing if timing is not None else AttemptTiming()
    timing.total_seconds = timing.agent_seconds = timing.judge_seconds = 0.0
    schedule = (FIXTURES / "empty.yaml").read_text(encoding="utf-8")
    history = []
    attachments = []
    analysis = None
    clock = DatedFactory(factory)
    events = []
    checks: list[Step] = []
    trace = []
    before = schedule
    turn = cursor = number = turn_step = 0
    pending = False
    errors = []

    async def unsupported_optimizer(schedule_spec_yaml: str, arguments: str) -> AgentToolOutcome:
        return AgentToolOutcome("Optimizer execution is not supported by this testcase runner.", False)

    def assert_schedule():
        try:
            check_schedule(checks, before, schedule)
        except AssertionError as error:
            errors.append({"turn": turn, "step": number, "kind": "assertion", "error": str(error)})

    try:
        for step in case.steps:
            if step.kind in {"date", "yaml", "user"} and pending:
                number = checks[-1].number if checks else turn_step
                assert_schedule()
                pending = False
            number = step.number
            if step.kind == "date":
                clock.date = step.value
            elif step.kind == "yaml":
                schedule = step.value.read_text(encoding="utf-8")
                analysis = None
                if history:
                    history.append(AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT))
            elif step.kind == "user":
                turn += 1
                turn_step = step.number
                cursor = 0
                checks, events = [], []
                before = schedule
                uploaded = [
                    SandboxAttachment(
                        path.name, mimetypes.guess_type(path.name)[0] or "application/octet-stream", path.read_bytes()
                    )
                    for path in step.options.get("attachment", ())
                ]
                if uploaded:
                    history.append(AppEventEntry(upload_event(uploaded, first_index=len(attachments) + 1)))
                    attachments.extend(uploaded)
                    analysis = None
                messages = build_provider_messages(
                    project_history(history, settings.max_history_chars),
                    schedule,
                    step.value,
                    max_download_bytes=settings.max_download_bytes,
                )
                agent = Agent()
                entry = {
                    "turn": turn,
                    "user": step.value,
                    "before": before,
                    "events": events,
                    "after": schedule,
                    "agent_seconds": 0.0,
                    "attachments": [
                        {"name": item.filename, "media_type": item.media_type, "bytes": len(item.data)}
                        for item in uploaded
                    ],
                }
                trace.append(entry)
                agent_started = perf_counter()
                try:
                    stream = run_workspace(
                        provider,
                        clock,
                        schedule,
                        messages,
                        WorkspaceLimits.from_settings(settings),
                        agent=agent,
                        attachments=attachments,
                        analysis=analysis,
                        timezone=_timezone(clock.date),
                        execute_optimizer=(
                            unsupported_optimizer if any(item.kind == "optimizer" for item in case.steps) else None
                        ),
                    )
                    last_response = None
                    async with aclosing(stream):
                        async for event in stream:
                            if isinstance(event, AgentMessageEnd):
                                last_response = event.message
                                events.append({"kind": "assistant", **asdict(event.message)})
                            elif isinstance(event, ProviderRetry):
                                events.append({"kind": "provider_retry", "message": event.message})
                            elif isinstance(event, AgentToolStart):
                                events.append(
                                    {
                                        "kind": "tool",
                                        "name": event.name,
                                        "arguments": json.loads(event.arguments),
                                        "id": event.tool_call_id,
                                    }
                                )
                            elif isinstance(event, AgentToolUse):
                                events.append(
                                    {
                                        "kind": "tool_result",
                                        "name": event.name,
                                        "ok": event.ok,
                                        "text": event.result,
                                        "id": event.tool_call_id,
                                        "details": event.details,
                                    }
                                )
                            elif isinstance(event, AgentProposal):
                                schedule = event.text
                                entry["after"] = schedule
                            elif isinstance(event, AgentAnalysis):
                                analysis = event
                    if last_response is not None and last_response.stop_reason in {"error", "aborted", "length"}:
                        raise RuntimeError(f"assistant response ended with {last_response.stop_reason}")
                    completed = retained_entries([UserMessage(step.value), *agent.state.messages])
                    history.extend(completed)
                    cap_transcript(history, settings.max_history_messages, settings.max_history_chars, len(completed))
                    pending = True
                finally:
                    entry["agent_seconds"] = perf_counter() - agent_started
                    timing.agent_seconds += entry["agent_seconds"]
            elif step.kind == "schedule":
                checks.append(step)
            else:
                try:
                    cursor = check_event(step, events, cursor)
                except AssertionError as error:
                    errors.append({"turn": turn, "step": number, "kind": "assertion", "error": str(error)})
        if pending:
            number = checks[-1].number if checks else turn_step
            assert_schedule()
    except Exception as error:  # noqa: BLE001 - Preserve evidence from provider and sandbox adapters.
        kind = "infrastructure" if is_infrastructure_error(error) else "execution"
        errors.append({"turn": turn, "step": number, "kind": kind, "error": str(error)})
    judge_turn = 0
    # An infrastructure error leaves the conversation incomplete, so its replies are not judged.
    infrastructure = any(error["kind"] == "infrastructure" for error in errors)
    for step in () if infrastructure else case.steps:
        if step.kind == "user":
            judge_turn += 1
        elif step.kind == "assistant" and "judge" in step.value and judge_turn <= len(trace):
            turn_events = trace[judge_turn - 1]["events"]
            if not any(is_completed_assistant(event) and event.get("text", "").strip() for event in turn_events):
                reason = "No completed assistant reply to judge."
                errors.append({"turn": judge_turn, "step": step.number, "kind": "judge", "error": reason})
                turn_events.append({"kind": "judge_skipped", "step": step.number, "reason": reason})
                continue
            judge = judge_provider if judge_provider is not None else provider
            if step.value.get("judge_context") == "characters" and character_judge_provider is not None:
                judge = character_judge_provider
            model = getattr(getattr(judge, "identity", None), "model", settings.provider_model)
            for attempt in range(1, judge_attempts + 1):
                judge_started = perf_counter()
                try:
                    verdict = await evaluate(
                        judge,
                        step.value["judge"],
                        trace[judge_turn - 1 : judge_turn],
                        model,
                        count=step.value.get("count"),
                        context=step.value.get("judge_context", "replies"),
                        opencc=step.value.get("opencc", False),
                    )
                finally:
                    elapsed = perf_counter() - judge_started
                    timing.judge_seconds += elapsed
                trace[judge_turn - 1]["events"].append(
                    {**verdict, "step": step.number, "attempt": attempt, "elapsed_seconds": elapsed}
                )
                if not verdict["passed"]:
                    reason = verdict["error"] or verdict["reason"]
                    errors.append(
                        {
                            "turn": judge_turn,
                            "step": step.number,
                            "kind": "infrastructure" if verdict.get("infrastructure") else "judge",
                            "error": f"attempt {attempt}: {reason}" if judge_attempts > 1 else reason,
                        }
                    )
                if attempt == 1 and verdict["passed"]:
                    break
    timing.total_seconds = perf_counter() - started
    print_attempt(case, errors, trace, settings, transcript_path, timing=timing)
    infrastructure_errors = [error["error"] for error in errors if error["kind"] == "infrastructure"]
    # A failed check stands even when a later diagnostic judge request hits an infrastructure error.
    if infrastructure_errors and all(error["kind"] == "infrastructure" for error in errors):
        raise InfrastructureError("\n".join(infrastructure_errors))
    return not errors


async def run_cases(
    cases,
    provider,
    settings,
    factory,
    diagnostic_attempts: int = 1,
    *,
    judge_provider=None,
    character_judge_provider=None,
    output_dir: Path | None = None,
    jobs: int = 1,
    repeat: int = 1,
) -> bool:
    """Run independent conversations concurrently, applying each case's pass threshold.

    An attempt stopped by an E2B or AI provider error reruns with a fresh conversation, up to
    INFRASTRUCTURE_RETRIES more times. Such attempts report ERROR and never count as passes or failures.
    """
    if jobs < 1 or repeat < 1:
        raise ValueError("jobs and repeat must be positive")
    started = perf_counter()
    semaphore = asyncio.Semaphore(jobs)

    async def run(case, repetition):
        async with semaphore:
            return await attempts(case, repetition)

    async def attempts(case, repetition):
        results = []
        label = case.path.stem if repeat == 1 else f"{case.path.stem} (run {repetition})"
        # A fixed policy runs exactly its attempts. Otherwise, a failed first attempt gets diagnostics.
        fixed = case.attempts > 1 or case.required_passes < case.attempts
        attempt_count = case.attempts if fixed else diagnostic_attempts
        relative = case.path.relative_to(TESTCASES) if case.path.is_relative_to(TESTCASES) else Path(case.path.name)
        unresolved = False
        for attempt in range(1, attempt_count + 1):
            for retry in range(INFRASTRUCTURE_RETRIES + 1):
                retry_text = f" retry {retry}" if retry else ""
                print(f"Attempt {attempt}{retry_text}: {case.path} (run {repetition}/{repeat})", flush=True)
                directory = relative.with_suffix("")
                if repeat > 1:
                    directory /= f"run-{repetition}"
                name = f"attempt-{attempt}.md" if retry == 0 else f"attempt-{attempt}-retry-{retry}.md"
                transcript_path = output_dir / directory / name if output_dir is not None else None
                timing = AttemptTiming()
                try:
                    passed = await run_case(
                        case,
                        provider,
                        settings,
                        factory,
                        judge_provider=judge_provider,
                        character_judge_provider=character_judge_provider,
                        judge_attempts=diagnostic_attempts,
                        transcript_path=transcript_path,
                        timing=timing,
                    )
                    outcome = "PASS" if passed else "FAIL"
                except InfrastructureError:
                    passed, outcome = False, "ERROR"
                results.append(
                    {
                        "case": label,
                        "testcase": relative.as_posix(),
                        "attempt": attempt,
                        "retry": retry,
                        "passed": passed,
                        "outcome": outcome,
                        "timing": asdict(timing),
                    }
                )
                if outcome != "ERROR":
                    break
            if outcome == "ERROR":
                # Retries did not recover, so the remaining attempts would not be informative.
                unresolved = True
                break
            if case.attempts == 1 and attempt == 1 and passed:
                break
        checked = [result for result in results if result["outcome"] != "ERROR"]
        passed_attempts = sum(result["passed"] for result in checked)
        failures = len(checked) - passed_attempts
        required_passes = case.required_passes if fixed else len(checked)
        # A case fails once its failures exceed its allowance, even if a later attempt hit an error.
        failed = failures > (case.attempts - case.required_passes if fixed else 0)
        return results, {
            "case": label,
            "testcase": relative.as_posix(),
            "passed": not unresolved and not failed,
            "outcome": "FAIL" if failed else "ERROR" if unresolved else "PASS",
            "passed_attempts": passed_attempts,
            "executed_attempts": len(checked),
            "required_passes": required_passes,
            "infrastructure_errors": len(results) - len(checked),
        }

    batches = await asyncio.gather(*(run(case, repetition) for case in cases for repetition in range(1, repeat + 1)))
    results = [result for batch, _ in batches for result in batch]
    outcomes = [outcome for _, outcome in batches]
    elapsed = perf_counter() - started
    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        (output_dir / "timings.json").write_text(
            json.dumps({"elapsed_seconds": elapsed, "attempts": results, "outcomes": outcomes}, indent=2) + "\n",
            encoding="utf-8",
        )
    print_summary(results, outcomes=outcomes, elapsed_seconds=elapsed)
    return all(outcome["passed"] for outcome in outcomes)


TRANSCRIPTS = ROOT.parents[2] / "artifacts" / "ai-testcases"


async def _run(cases: list[Case], diagnostic_attempts: int, jobs: int | None = None, repeat: int = 1) -> bool:
    settings = AiSettings.from_env()
    settings = replace(settings, provider_max_attempts=min(settings.provider_max_attempts, 5))
    provider = OpenAiCompatibleProvider(settings)
    factory = create_sandbox_factory(settings)
    judge_model = os.getenv("AI_TEST_JUDGE_MODEL", "").strip() or settings.provider_model
    judge_provider = OpenAiCompatibleProvider(
        replace(settings, provider_model=judge_model), parameters=judge_parameters()
    )
    character_judge_provider = None
    if any(
        step.kind == "assistant" and step.value.get("judge_context") == "characters"
        for case in cases
        for step in case.steps
    ):
        character_judge_provider = OpenAiCompatibleProvider(
            replace(settings, provider_model=judge_model), parameters=character_judge_parameters(judge_model)
        )
    output_dir = TRANSCRIPTS / datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    capacity = await asyncio.to_thread(
        discover_capacity, settings.provider_base_url, settings.provider_api_key, settings.provider_model
    )
    selected_jobs = capacity.select_jobs(jobs, len(cases) * repeat)
    print(f"Case concurrency: {selected_jobs} ({capacity.reason}; maximum 20)", flush=True)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "concurrency.json").write_text(
        json.dumps({**asdict(capacity), "requested_jobs": jobs, "jobs": selected_jobs}, indent=2) + "\n",
        encoding="utf-8",
    )
    async with managed_sandbox_factory(factory):
        return await run_cases(
            cases,
            provider,
            settings,
            factory,
            diagnostic_attempts,
            judge_provider=judge_provider,
            character_judge_provider=character_judge_provider,
            output_dir=output_dir,
            jobs=selected_jobs,
            repeat=repeat,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("validate", "run"))
    parser.add_argument("paths", nargs="*", type=Path, help="testcase files or directories (default: all cases)")
    parser.add_argument(
        "--diagnostic-attempts",
        type=int,
        choices=range(1, 4),
        default=1,
        help="diagnostic conversation and judge attempts after failure, without clearing it. "
        "Explicit testcase attempts override the conversation count (default: 1)",
    )
    parser.add_argument("--jobs", type=int, help="lower the automatically discovered concurrency limit")
    parser.add_argument("--repeat", type=int, default=1, help="independent runs per testcase (default: 1)")
    args = parser.parse_args(argv)
    if (args.jobs is not None and args.jobs < 1) or args.repeat < 1:
        parser.error("--jobs and --repeat must be positive")
    try:
        paths = set()
        for path in args.paths or [TESTCASES]:
            paths.update(path.rglob("*.yaml") if path.is_dir() else [path])
        if not paths:
            raise DefinitionError("no testcase YAML files found")
        cases = [load_case(path) for path in sorted(paths)]
        print(f"Validated {len(cases)} testcase(s).", flush=True)
        return (
            0
            if args.command == "validate" or asyncio.run(_run(cases, args.diagnostic_attempts, args.jobs, args.repeat))
            else 1
        )
    except (DefinitionError, ValueError, OSError) as error:
        print(f"ERROR: {error}", flush=True)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
