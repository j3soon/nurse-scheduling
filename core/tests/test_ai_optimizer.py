"""Tests for AI-owned background optimizer jobs."""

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
import hashlib
import json
import threading
from collections.abc import AsyncIterator
from datetime import datetime
from io import BytesIO

import httpx
import pytest
from openpyxl import load_workbook

from nurse_scheduling.ai.optimizer import (
    OptimizerArtifact,
    OptimizerError,
    OptimizerJobPayload,
    OptimizerJobUnavailable,
    OptimizerResultUnavailable,
    SessionOptimizer,
    optimizer_completion_message,
)
from nurse_scheduling.ai.optimizer_http import HttpOptimizerBackend
from nurse_scheduling.ai.optimizer_tool import execute_optimizer_tool, optimizer_tool_definition
from nurse_scheduling.ai.result_context import build_result_context
from nurse_scheduling.ai.session_event_stream import SessionEventStream

from .ai_eval.optimizer_fixtures import FIXTURE, completion_result
from .ai_test_helper import base_schedule_payload, optimizer_workbook_bytes, parse_schedule, schedule_spec_yaml

TEST_SCHEDULE = schedule_spec_yaml()
WORKBOOK_BYTES = optimizer_workbook_bytes()


@pytest.mark.parametrize("available", [False, True])
def test_completion_reports_existing_download_only_when_available(available) -> None:
    message = optimizer_completion_message({"download_available": available, "result": {}})
    assert ("Download schedule button" in message) == available


@pytest.mark.parametrize(
    ("requested_by", "result", "opening"),
    [
        (
            "user",
            {"termination_reason": "user_requested"},
            "The optimizer finished early after the user clicked Finish now.",
        ),
        (
            "user",
            {"termination_reason": "optimality_proven"},
            "The optimizer finished and proved the schedule optimal.",
        ),
        (None, {"termination_reason": "optimality_proven"}, "The optimizer finished and proved the schedule optimal."),
        ("assistant", {"termination_reason": "user_requested"}, "Optimizer job finished."),
        ("user", {"termination_reason": "solver_timeout"}, "Optimizer job finished."),
        ("user", None, "Optimizer job finished."),
    ],
)
def test_completion_opening_distinguishes_user_finish_now_from_other_outcomes(requested_by, result, opening) -> None:
    result_data = {"download_available": False, "result": result, "finish_now_requested_by": requested_by}

    message = optimizer_completion_message(result_data)

    assert message.splitlines()[0] == f"{opening} Schedule: unavailable."
    assert json.loads(message.split("Optimizer result JSON:\n", 1)[1]) == result_data


@pytest.mark.parametrize("score", [0, -20, 20, None])
def test_completion_reports_score_direction_without_mutating_input(score) -> None:
    result = {"download_available": False, "result": {"score": score}}

    message = optimizer_completion_message(result)
    metadata = json.loads(message.split("Optimizer result JSON:\n", 1)[1])

    assert metadata.get("score_direction") == ("maximize" if score is not None else None)
    assert ("score_comparison_scope" in metadata) == (score is not None)
    assert "score_direction" not in result


@pytest.mark.parametrize("custom_export_text", [False, True], ids=["bracketed-annotations", "custom-export-text"])
def test_completion_audits_restored_workbook_against_submitted_snapshot(custom_export_text) -> None:
    async def scenario() -> None:
        source = FIXTURE.read_text()
        content, _ = completion_result("request-audit", source)
        workbook = load_workbook(BytesIO(content))
        if custom_export_text:
            # appendText can add an arbitrary suffix to an otherwise valid assignment.
            workbook.active.cell(3, 5).value = "D requested: OFF"
        for index in range(1, 4):
            workbook.active.cell(index + 2, 1).value = f"P{index}"
        output = BytesIO()
        workbook.save(output)
        workbook.close()
        backend = FakeOptimizerBackend(output.getvalue())
        completed = asyncio.Event()
        result = {}

        async def on_completion(_session_id, prompt, artifact, _selection=None):
            result.update(json.loads(prompt.split("Optimizer result JSON:\n", 1)[1]))
            assert artifact is not None
            completed.set()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        try:
            assert (await execute_optimizer_tool(optimizer, "session", source, '{"action":"start"}')).ok
            # The editor can change while optimization is running.
            changed = source.replace("weight: 11000000000", "weight: 12000000000") + "\n# New editor snapshot\n"
            assert (await execute_optimizer_tool(optimizer, "session", changed, '{"action":"status"}')).ok
            backend.release.set()
            await asyncio.wait_for(completed.wait(), timeout=5)
            assert result["source_sha256"] == hashlib.sha256(source.encode()).hexdigest()
            if custom_export_text:
                assert "Custom export appendText" in result["request_audit"]["unavailable"]
                assert "summary" not in result["request_audit"]
                artifact = await optimizer.result_artifact("session", result["job_id"])
                assert load_workbook(BytesIO(artifact.content)).active.cell(3, 5).value == "D requested: OFF"
            else:
                assert result["request_audit"]["source_sha256"] == result["source_sha256"]
                assert result["request_audit"]["summary"][0] == {
                    "weight": 11_000_000_000,
                    "total": 4,
                    "satisfied": 3,
                    "unmet": 1,
                }
            assert result["download_available"]
            assert not optimizer._jobs[result["job_id"]].schedule_spec_yaml
        finally:
            await optimizer.close()

    asyncio.run(scenario())


def test_tool_description_explains_the_default_timeout() -> None:
    function = optimizer_tool_definition()["function"]

    assert "configured default" in function["description"]
    assert "Default: 300 seconds" in function["parameters"]["properties"]["timeout_seconds"]["description"]
    configured = optimizer_tool_definition(420)["function"]
    assert "Default: 420 seconds" in configured["parameters"]["properties"]["timeout_seconds"]["description"]


class FakeOptimizerBackend:
    """Expose deterministic state transitions without running a solver."""

    def __init__(self, result_bytes: bytes = WORKBOOK_BYTES) -> None:
        self.submissions: list[tuple[str, int | None]] = []
        self.result_bytes = result_bytes
        self.release = asyncio.Event()
        self.finish_requests: list[str] = []
        self.cancel_requests: list[str] = []
        self.closed = False
        self.deleted: list[str] = []
        self.submit_gate: asyncio.Event | None = None
        self.submit_entered = asyncio.Event()
        self.submit_error = False
        self.status_failures = 0
        self.status_check_attempted = asyncio.Event()
        self.status_outage_observed = asyncio.Event()
        self.final_state = "completed"
        self.result_score = 17
        self.finish_gate: asyncio.Event | None = None
        self.result_gate: asyncio.Event | None = None
        self.result_entered = asyncio.Event()
        self.deleted_event = asyncio.Event()

    async def submit(
        self, schedule_spec_yaml: str, timeout_seconds: int | None, client_address: str | None = None
    ) -> OptimizerJobPayload:
        self.submit_entered.set()
        if self.submit_gate is not None:
            await self.submit_gate.wait()
        if self.submit_error:
            raise OptimizerError("The optimizer request failed.")
        self.submissions.append((schedule_spec_yaml, timeout_seconds))
        return OptimizerJobPayload(id=f"remote-{len(self.submissions)}", state="running")

    async def get(self, job_id: str) -> OptimizerJobPayload:
        self.status_check_attempted.set()
        if self.status_failures > 0:
            self.status_failures -= 1
            if self.status_failures == 0:
                self.status_outage_observed.set()
            raise OptimizerError("The optimizer request failed.")
        if not self.release.is_set():
            return OptimizerJobPayload(id=job_id, state="running")
        if self.final_state != "completed":
            return OptimizerJobPayload(
                id=job_id,
                state=self.final_state,
                terminal=True,
                error={"code": "solver_failed"},
            )
        return OptimizerJobPayload(
            id=job_id,
            state="completed",
            terminal=True,
            result={"outcome": "feasible", "score": self.result_score},
            links={"schedule": f"/optimize/{job_id}/xlsx"},
        )

    async def progress_events(self, job_id: str, client_address: str | None = None) -> AsyncIterator[dict[str, object]]:
        if False:
            yield {"job_id": job_id}

    async def finish_now(self, job_id: str) -> OptimizerJobPayload:
        self.finish_requests.append(job_id)
        self.release.set()
        if self.finish_gate is not None:
            await self.finish_gate.wait()
        return OptimizerJobPayload(id=job_id, state="running")

    async def cancel(self, job_id: str) -> OptimizerJobPayload:
        self.cancel_requests.append(job_id)
        return OptimizerJobPayload(id=job_id, state="cancelled", terminal=True)

    async def result_artifact(self, _job: OptimizerJobPayload) -> OptimizerArtifact:
        self.result_entered.set()
        if self.result_gate is not None:
            await self.result_gate.wait()
        return OptimizerArtifact(
            self.result_bytes,
            "optimized-schedule.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    async def close(self) -> None:
        self.closed = True

    async def delete(self, job_id: str) -> None:
        self.deleted.append(job_id)
        self.deleted_event.set()


def test_http_backend_uses_the_existing_optimizer_routes_and_server_side_token() -> None:
    async def scenario() -> None:
        requests: list[httpx.Request] = []

        def handle(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            if request.method == "DELETE":
                return httpx.Response(204)
            if request.url.path.endswith("/xlsx"):
                return httpx.Response(200, content=b"workbook")
            return httpx.Response(
                202,
                json={
                    "id": "remote-1",
                    "state": "running",
                    "request": {"solver": "ortools/cp-sat", "timeout_seconds": 30},
                    "backend": {
                        "app_version": "v0.4.3",
                        "api_version": "0.2.0",
                        "service_name": "optimizer",
                        "deployment_id": "accepting-deployment",
                        "instance_id": "accepting-instance",
                        "claimed_performance": {
                            "score": 125,
                            "app_version": "v0.4.2",
                            "measured_at": "2026-09-18T01:00:00Z",
                        },
                        "auth": {"required": True},
                        "private_config": "must-not-relay",
                    },
                },
            )

        backend = HttpOptimizerBackend(
            "http://api:8000",
            "optimizer-token",
            5,
            1_000_000,
            transport=httpx.MockTransport(handle),
        )

        submitted = await backend.submit("description: accepted\n", 30)
        finished = await backend.finish_now(submitted.id)
        cancelled = await backend.cancel(submitted.id)
        artifact = await backend.result_artifact(
            OptimizerJobPayload(
                id=submitted.id,
                state="completed",
                terminal=True,
                links={"schedule": f"/optimize/{submitted.id}/xlsx"},
            )
        )
        await backend.delete(submitted.id)
        await backend.close()

        assert finished.state == "running"
        assert cancelled.state == "running"
        assert artifact.content == b"workbook"
        assert [request.url.path for request in requests] == [
            "/schedule_spec/optimize",
            "/optimize/remote-1/finish-now",
            "/optimize/remote-1/cancel",
            "/optimize/remote-1/xlsx",
            "/optimize/remote-1",
        ]
        assert all(request.headers["authorization"] == "Bearer optimizer-token" for request in requests)
        assert submitted.backend == {
            "url": "http://api:8000",
            "request_timeout_seconds": 5,
            "app_version": "v0.4.3",
            "api_version": "0.2.0",
            "service_name": "optimizer",
            "deployment_id": "accepting-deployment",
            "instance_id": "accepting-instance",
            "claimed_performance": {"score": 125, "app_version": "v0.4.2", "measured_at": "2026-09-18T01:00:00Z"},
        }
        assert submitted.request == {"solver": "ortools/cp-sat", "timeout_seconds": 30}
        assert "multipart/form-data" in requests[0].headers["content-type"]
        assert b"description: accepted\n" in requests[0].content
        assert b'name="prettify"\r\n\r\ntrue' in requests[0].content
        assert b'name="timeout"' in requests[0].content

    asyncio.run(scenario())


@pytest.mark.parametrize("backend_info", [{}, {"backend": None}], ids=["legacy", "null"])
def test_submission_without_provenance_does_not_probe_info(backend_info: dict[str, None]) -> None:
    async def scenario() -> None:
        def handle(request: httpx.Request) -> httpx.Response:
            # A slow or differently routed /info endpoint must never affect submission.
            assert request.method == "POST"
            assert request.url.path == "/schedule_spec/optimize"
            return httpx.Response(202, json={"id": "remote-1", "state": "running", **backend_info})

        backend = HttpOptimizerBackend(
            "http://api:8000", "optimizer-token", 5, 1_000_000, transport=httpx.MockTransport(handle)
        )
        payload = await backend.submit(TEST_SCHEDULE, 30)
        assert payload.id == "remote-1"
        assert payload.backend == {"url": "http://api:8000", "request_timeout_seconds": 5}
        await backend.close()

    asyncio.run(scenario())


def test_http_backend_forwards_the_browser_address_only_when_known() -> None:
    async def scenario() -> None:
        forwarded: list[str | None] = []

        def handle(request: httpx.Request) -> httpx.Response:
            forwarded.append(request.headers.get("X-Forwarded-For"))
            if request.url.path.endswith("/events"):
                return httpx.Response(
                    200, text='id: 1\nevent: job.state_changed\ndata: {"state": "completed", "terminal": true}\n\n'
                )
            return httpx.Response(202, json={"id": f"remote-{len(forwarded)}", "state": "queued"})

        backend = HttpOptimizerBackend("http://api:8000", "", 5, 1_000_000, transport=httpx.MockTransport(handle))
        await backend.submit(TEST_SCHEDULE, 30, client_address="203.0.113.1")
        await backend.submit(TEST_SCHEDULE, 30)
        # The optimizer bounds open event streams per address as well as submitted jobs.
        assert [point async for point in backend.progress_events("remote-1", "203.0.113.1")] == []
        assert [point async for point in backend.progress_events("remote-2")] == []
        await backend.close()

        assert forwarded == ["203.0.113.1", None, "203.0.113.1", None]

    asyncio.run(scenario())


def test_http_backend_resumes_optimizer_progress_with_its_server_side_token() -> None:
    async def scenario() -> None:
        requests: list[httpx.Request] = []

        def handle(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            if len(requests) == 1:
                return httpx.Response(
                    200,
                    text='id: 1\nevent: job.progressed\ndata: {"currentBestScore": 12, "elapsedSeconds": 1}\n\n',
                )
            return httpx.Response(
                200,
                text=(
                    'id: 2\nevent: job.progressed\ndata: {"currentBestScore": 18, "elapsedSeconds": 2, '
                    '"source": "solver", "solutionIndex": 2, "commentCount": 1}\n\n'
                    'id: 3\nevent: job.state_changed\ndata: {"state": "completed", "terminal": true}\n\n'
                ),
            )

        backend = HttpOptimizerBackend(
            "http://api:8000", "optimizer-token", 5, 1_000_000, transport=httpx.MockTransport(handle)
        )
        points = [point async for point in backend.progress_events("remote-1")]
        await backend.close()

        assert points == [
            {"currentBestScore": 12, "elapsedSeconds": 1, "solutionIndex": None, "commentCount": None},
            {
                "currentBestScore": 18,
                "elapsedSeconds": 2,
                "source": "solver",
                "solutionIndex": 2,
                "commentCount": 1,
            },
        ]
        assert requests[0].headers["authorization"] == "Bearer optimizer-token"
        assert "last-event-id" not in requests[0].headers
        assert requests[1].headers["last-event-id"] == "1"

    asyncio.run(scenario())


def test_http_backend_replays_an_optimizer_event_cut_off_before_its_delimiter() -> None:
    async def scenario() -> None:
        requests: list[httpx.Request] = []

        def handle(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            if len(requests) == 1:
                return httpx.Response(
                    200,
                    text=(
                        'id: 1\nevent: job.progressed\ndata: {"currentBestScore": 12, "elapsedSeconds": 1}\n\n'
                        'id: 2\nevent: job.progressed\ndata: {"currentBestScore": 9, "elapsedSeconds": 2}\n'
                    ),
                )
            return httpx.Response(
                200,
                text=(
                    'id: 2\nevent: job.progressed\ndata: {"currentBestScore": 9, "elapsedSeconds": 2}\n\n'
                    'id: 3\nevent: job.state_changed\ndata: {"state": "completed", "terminal": true}\n\n'
                ),
            )

        backend = HttpOptimizerBackend(
            "http://api:8000", "optimizer-token", 5, 1_000_000, transport=httpx.MockTransport(handle)
        )
        points = [point async for point in backend.progress_events("remote-1")]
        await backend.close()

        assert points == [
            {"currentBestScore": 12, "elapsedSeconds": 1, "solutionIndex": None, "commentCount": None},
            {"currentBestScore": 9, "elapsedSeconds": 2, "solutionIndex": None, "commentCount": None},
        ]
        assert requests[1].headers["last-event-id"] == "1"

    asyncio.run(scenario())


def test_optimizer_progress_does_not_displace_run_replay() -> None:
    stream = SessionEventStream(max_events_per_session=2, max_progress_events_per_session=2)
    stream.publish("session", {"type": "run_start", "run_id": "run", "trigger": "user"})
    for score in (1, 2, 3):
        stream.publish("session", {"type": "optimization_progress", "job_id": "job", "progress": {"score": score}})
    stream.publish("session", {"type": "done", "run_id": "run"})
    events = stream.events_after("session")
    assert [(event.id, event.type) for event in events] == [(1, "run_start"), (4, "optimization_progress"), (5, "done")]
    assert events[1].data["progress"]["score"] == 3


def test_retiring_a_session_ends_its_open_event_stream() -> None:
    async def scenario() -> None:
        stream = SessionEventStream()
        received = []

        async def consume():
            async for event in stream.stream("session", 0):
                received.append(event.type if event is not None else None)

        reader = asyncio.create_task(consume())
        stream.publish("session", {"type": "run_start", "run_id": "run", "trigger": "user"})
        await asyncio.sleep(0)
        stream.forget_session("session")
        await asyncio.wait_for(reader, timeout=1)
        assert received == ["run_start"]
        assert "session" not in stream._signals

    asyncio.run(scenario())


def test_a_rejected_request_tells_the_model_what_the_optimizer_refused() -> None:
    async def scenario() -> None:
        def handle(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/finish-now"):
                return httpx.Response(500, json={"detail": "Job store unavailable"})
            return httpx.Response(400, json={"detail": "Optimization timeout must be between 1 and 3600 seconds"})

        backend = HttpOptimizerBackend(
            "http://api:8000",
            "optimizer-token",
            5,
            1_000_000,
            transport=httpx.MockTransport(handle),
        )

        with pytest.raises(OptimizerError, match="between 1 and 3600 seconds"):
            await backend.submit("description: rejected\n", 100_000)
        with pytest.raises(OptimizerError, match="^The optimizer request failed.$"):
            await backend.finish_now("remote-1")
        await backend.close()

    asyncio.run(scenario())


@pytest.mark.parametrize("body", [[], "rejected", 42, None])
def test_a_non_object_rejection_keeps_the_optimizer_error_path(body: object) -> None:
    async def scenario() -> None:
        backend = HttpOptimizerBackend(
            "http://api:8000",
            "optimizer-token",
            5,
            1_000_000,
            transport=httpx.MockTransport(lambda _request: httpx.Response(400, json=body)),
        )
        with pytest.raises(OptimizerError, match="rejected the request with status 400"):
            await backend.submit("description: rejected\n", 30)
        await backend.close()

    asyncio.run(scenario())


def test_a_rejected_submission_reports_the_reason_to_the_model() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.submit_error = True

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            return None

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        rejected = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')

        assert not rejected.ok
        assert "The optimizer request failed." in rejected.text
        await optimizer.close()

    asyncio.run(scenario())


def test_start_returns_immediately_and_completion_wakes_the_agent() -> None:
    async def scenario() -> None:
        class ProvenanceBackend(FakeOptimizerBackend):
            async def submit(
                self, schedule_spec_yaml: str, timeout_seconds: int | None, client_address: str | None = None
            ) -> OptimizerJobPayload:
                payload = await super().submit(schedule_spec_yaml, timeout_seconds)
                payload.backend = {"url": "http://optimizer:8000", "app_version": "v0.4.3"}
                payload.request = {"solver": "ortools/cp-sat", "timeout_seconds": timeout_seconds}
                return payload

        backend = ProvenanceBackend()
        completions: list[tuple[str, str, OptimizerArtifact | None]] = []
        updates: list[tuple[str, dict[str, object]]] = []
        completed = asyncio.Event()

        async def on_completion(
            session_id: str, prompt: str, artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append((session_id, prompt, artifact))
            completed.set()

        async def on_update(session_id: str, update: dict[str, object]) -> None:
            updates.append((session_id, update))

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            on_update=on_update,
            max_runs_per_session=1,
        )
        outcome = await execute_optimizer_tool(
            optimizer,
            "session-1",
            TEST_SCHEDULE,
            json.dumps({"action": "start", "timeout_seconds": 30}),
        )

        assert outcome.ok
        assert "background" in outcome.text
        assert len(backend.submissions) == 1
        assert backend.submissions[0][1] == 30
        assert "description" not in parse_schedule(backend.submissions[0][0])
        assert not completed.is_set()

        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        limited = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')

        assert completions[0][0] == "session-1"
        assert '"score": 17' in completions[0][1]
        result_data = json.loads(completions[0][1].split("Optimizer result JSON:\n", 1)[1])
        # This mock workbook lacks the complete date range, so counts must not be inferred.
        assert "could not be read" in result_data["request_audit"]["unavailable"]
        assert result_data["artifact_error"] is None
        assert "/workspace/optimizer-results/optimized-schedule.xlsx" in completions[0][1]
        assert repr(WORKBOOK_BYTES) not in completions[0][1]
        assert completions[0][2] is not None
        assert completions[0][2].content == WORKBOOK_BYTES
        assert [update[1]["state"] for update in updates] == ["running", "completed"]
        assert updates[-1][1]["request"] == {"solver": "ortools/cp-sat", "timeout_seconds": 30}
        assert updates[-1][1]["backend"] == {"url": "http://optimizer:8000", "app_version": "v0.4.3"}
        assert updates[-1][1]["result"] == {"outcome": "feasible", "score": 17}
        local_job_id = str(updates[-1][1]["job_id"])
        artifact = await optimizer.result_artifact("session-1", local_job_id)
        assert artifact.content == WORKBOOK_BYTES
        assert await optimizer.latest_result_artifact("session-1") == artifact
        assert await optimizer.latest_result_artifact("session-2") is None
        inspection = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"inspect_result"}')
        assert not inspection.ok
        assert backend.deleted == ["remote-1"]
        assert not limited.ok
        assert "limit of 1" in limited.text
        await optimizer.close()
        assert backend.closed

    asyncio.run(scenario())


def test_progress_reaches_browser_and_completion_without_entering_the_assistant_prompt() -> None:
    class ProgressBackend(FakeOptimizerBackend):
        progress_addresses: list[str | None]

        async def progress_events(
            self, job_id: str, client_address: str | None = None
        ) -> AsyncIterator[dict[str, object]]:
            self.progress_addresses.append(client_address)
            yield {"currentBestScore": 23, "elapsedSeconds": 2, "source": "solver"}
            await self.release.wait()
            # A long stretch with sparse improvements is followed by a dense burst.
            for index in range(1, 751):
                elapsed = 2 + index if index <= 250 else 252 + (index - 250) / 1000
                yield {"currentBestScore": 23 + index, "elapsedSeconds": elapsed}
            # PuLP times its final result before it reads the last solver log lines.
            yield {"currentBestScore": 774, "elapsedSeconds": 252.4, "source": "pulp/cbc:final-result"}

    async def scenario() -> None:
        backend = ProgressBackend()
        backend.progress_addresses = []
        backend.result_score = 774
        updates: list[dict[str, object]] = []
        prompts: list[str] = []
        progress_seen = asyncio.Event()
        completed = asyncio.Event()

        async def on_update(_session_id: str, update: dict[str, object]) -> None:
            updates.append(update)
            if "progress" in update:
                progress_seen.set()

        async def on_completion(
            _session_id: str, prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            prompts.append(prompt)
            completed.set()

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}', "203.0.113.1")
        await asyncio.wait_for(progress_seen.wait(), timeout=1)
        assert updates[1]["progress"] == {"currentBestScore": 23, "elapsedSeconds": 2, "source": "solver"}
        assert backend.progress_addresses == ["203.0.113.1"]
        assert not prompts

        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=2)
        assert all("score_curve" not in update for update in updates[:-1])
        curve = updates[-1]["score_curve"]
        assert updates[-1]["terminal"] is True
        assert len(curve) <= 500
        assert curve[0] == {"currentBestScore": 23, "elapsedSeconds": 2}
        assert curve[-1] == {"currentBestScore": 774, "elapsedSeconds": 252.5}
        assert sum(point["elapsedSeconds"] < 252 for point in curve) >= 200
        assert curve == sorted(curve, key=lambda point: point["elapsedSeconds"])
        assert "currentBestScore" not in prompts[0]
        await optimizer.close()

    asyncio.run(scenario())


def test_score_curve_ends_at_the_result_score_when_progress_stops_early() -> None:
    class DisconnectingBackend(FakeOptimizerBackend):
        async def progress_events(
            self, job_id: str, client_address: str | None = None
        ) -> AsyncIterator[dict[str, object]]:
            yield {"currentBestScore": 10, "elapsedSeconds": 2}
            await self.release.wait()
            raise OptimizerError("The progress stream disconnected.")

    async def scenario() -> None:
        backend = DisconnectingBackend()
        updates: list[dict[str, object]] = []
        progress_seen = asyncio.Event()
        completed = asyncio.Event()

        async def on_update(_session_id: str, update: dict[str, object]) -> None:
            updates.append(update)
            if "progress" in update:
                progress_seen.set()

        async def on_completion(*_args: object) -> None:
            completed.set()

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        await asyncio.wait_for(progress_seen.wait(), timeout=1)
        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=2)

        assert updates[-1]["result"] == {"outcome": "feasible", "score": 17}
        assert updates[-1]["score_curve"] == [
            {"currentBestScore": 10, "elapsedSeconds": 2},
            {"currentBestScore": 17, "elapsedSeconds": 2},
        ]
        await optimizer.close()

    asyncio.run(scenario())


@pytest.mark.parametrize("person_id", ["Alice", "=1+1", "#REF!"])
def test_session_optimizer_restores_named_people_in_download_and_attached_result(person_id: str) -> None:
    async def scenario() -> None:
        payload = base_schedule_payload()
        payload["people"]["items"][0]["id"] = person_id
        payload["people"]["items"][1]["id"] = "Bob"
        payload["people"]["groups"][0]["members"] = [person_id, "Bob"]
        payload["preferences"][1]["person"] = [person_id]
        original_yaml = schedule_spec_yaml(payload)
        backend = FakeOptimizerBackend(optimizer_workbook_bytes(("P1", "P2")))
        completed = asyncio.Event()
        attached_result: OptimizerArtifact | None = None

        async def on_completion(
            _session_id: str, _prompt: str, artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            nonlocal attached_result
            attached_result = artifact
            completed.set()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        started = await execute_optimizer_tool(optimizer, "session-1", original_yaml, '{"action":"start"}')
        assert started.ok
        assert person_id not in backend.submissions[0][0]
        assert "description" not in backend.submissions[0][0]

        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        job_id = started.text.split("job ", 1)[1].split(" ", 1)[0]
        artifact = await optimizer.result_artifact("session-1", job_id)
        assert artifact.content != backend.result_bytes
        assert attached_result == artifact
        workbook = load_workbook(BytesIO(artifact.content), read_only=True)
        try:
            assert workbook.active["A3"].value == person_id
            assert workbook.active["A3"].data_type == "s"
            assert workbook.active["A4"].value == "Bob"
            assert workbook.active["A4"].data_type == "s"
        finally:
            workbook.close()
        await optimizer.close()

    asyncio.run(scenario())


def test_oversized_restored_result_is_not_attached_or_downloadable() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completed = asyncio.Event()
        received: list[tuple[str, OptimizerArtifact | None]] = []

        async def on_completion(
            _session_id: str, prompt: str, artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            received.append((prompt, artifact))
            completed.set()

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            max_result_bytes=1,
        )
        started = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)

        assert received[0][1] is None
        assert '"download_available": false' in received[0][0]
        assert await optimizer.latest_result_artifact("session-1") is None
        job_id = started.text.split("job ", 1)[1].split(" ", 1)[0]
        with pytest.raises(OptimizerResultUnavailable):
            await optimizer.result_artifact("session-1", job_id)
        await optimizer.close()

    asyncio.run(scenario())


def test_finish_now_controls_the_active_job_and_a_second_run_waits_for_terminal_state() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completed = asyncio.Event()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completed.set()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        first = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        duplicate = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        finish = await execute_optimizer_tool(optimizer, "session-1", "ignored", '{"action":"finish_now"}')

        assert first.ok
        assert not duplicate.ok
        assert finish.ok
        assert backend.finish_requests == ["remote-1"]
        await asyncio.wait_for(completed.wait(), timeout=1)
        await optimizer.close()

    asyncio.run(scenario())


def test_browser_cancels_only_its_displayed_optimizer_job_without_a_review() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        reviews = []
        updates = []

        async def on_completion(*args, _selection=None):
            reviews.append(args)

        async def on_update(_session_id, update):
            updates.append(update)

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        job = await optimizer.start("session-1", TEST_SCHEDULE, None)
        with pytest.raises(OptimizerJobUnavailable):
            await optimizer.cancel("session-2", job.id)
        with pytest.raises(OptimizerJobUnavailable):
            await optimizer.cancel("session-1", "missing")
        assert backend.cancel_requests == []
        assert await optimizer.cancel("session-1", job.id) is job
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)
        assert backend.cancel_requests == ["remote-1"]
        assert updates[-1]["state"] == "cancelled"
        assert updates[-1]["terminal"]
        assert reviews == []
        assert await optimizer.cancel("session-1", job.id) is job
        second = await optimizer.start("session-1", TEST_SCHEDULE, None)
        await optimizer.cancel("session-1", job.id)
        assert backend.cancel_requests == ["remote-1"]
        assert second.payload.state == "running"
        await optimizer.close()

    asyncio.run(scenario())


def test_browser_cancellation_reports_transport_failure_and_allows_retry() -> None:
    async def scenario() -> None:
        class Backend(FakeOptimizerBackend):
            async def cancel(self, job_id):
                if not self.cancel_requests:
                    self.cancel_requests.append(job_id)
                    raise OptimizerError("offline")
                return await super().cancel(job_id)

        backend = Backend()
        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=lambda *_: asyncio.sleep(0))
        job = await optimizer.start("session-1", TEST_SCHEDULE, None)
        with pytest.raises(OptimizerError, match="did not accept the cancel request"):
            await optimizer.cancel("session-1", job.id)
        assert job.payload.state == "running"
        await optimizer.cancel("session-1", job.id)
        assert job.payload.state == "cancelled"
        await optimizer.close()

    asyncio.run(scenario())


@pytest.mark.parametrize("request_failed", [False, True], ids=["stale-response", "late-error"])
def test_browser_cancellation_keeps_a_completion_received_during_the_request(request_failed: bool) -> None:
    async def scenario() -> None:
        cancel_started = asyncio.Event()

        class Backend(FakeOptimizerBackend):
            async def cancel(self, job_id):
                cancel_started.set()
                await self.deleted_event.wait()
                if request_failed:
                    raise OptimizerError("The completed remote job was deleted.")
                return OptimizerJobPayload(id=job_id, state="cancelling")

        backend = Backend()
        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=lambda *_: asyncio.sleep(0))
        job = await optimizer.start("session-1", TEST_SCHEDULE, None)
        cancelling = asyncio.create_task(optimizer.cancel("session-1", job.id))
        await asyncio.wait_for(cancel_started.wait(), timeout=1)
        backend.release.set()
        assert await asyncio.wait_for(cancelling, timeout=1) is job
        assert job.payload.state == "completed"
        assert job.artifact is not None
        await optimizer.close()

    asyncio.run(scenario())


def test_completed_artifacts_are_evicted_to_bound_process_memory() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completions = asyncio.Queue[None]()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.put_nowait(None)

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            max_cached_result_bytes=len(WORKBOOK_BYTES)
            + len(json.dumps(build_result_context(TEST_SCHEDULE, workbook=WORKBOOK_BYTES), ensure_ascii=False).encode())
            + 100,
        )
        first = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        backend.release.set()
        await asyncio.wait_for(completions.get(), timeout=1)
        first_id = first.text.split("job ", 1)[1].split(" ", 1)[0]
        first_artifact = await optimizer.result_artifact("session-1", first_id)
        assert first_artifact.schedule_context
        assert optimizer._cached_artifact_bytes == first_artifact.retained_bytes

        await execute_optimizer_tool(optimizer, "session-2", TEST_SCHEDULE, '{"action":"start"}')
        await asyncio.wait_for(completions.get(), timeout=1)

        with pytest.raises(OptimizerResultUnavailable):
            await optimizer.result_artifact("session-1", first_id)
        latest = await optimizer.latest_result_artifact("session-2")
        assert latest is not None
        assert optimizer._cached_artifact_bytes == latest.retained_bytes
        assert optimizer._cached_artifact_bytes <= optimizer._max_cached_result_bytes
        await optimizer.close()

    asyncio.run(scenario())


def test_absolute_result_links_are_not_followed_with_the_optimizer_token() -> None:
    async def scenario() -> None:
        requests: list[httpx.Request] = []

        def handle(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            return httpx.Response(200, content=b"workbook")

        backend = HttpOptimizerBackend(
            "http://api:8000/prefix",
            "optimizer-token",
            5,
            1_000_000,
            transport=httpx.MockTransport(handle),
        )
        for link in (
            "https://elsewhere.example/steal",
            "//elsewhere.example/steal",
            # Stripping the leading slash would otherwise leave an absolute URL.
            "/https://elsewhere.example/steal",
            "/http://elsewhere.example/steal",
            "///elsewhere.example/steal",
            "/\\elsewhere.example/steal",
            "../../steal",
            "/",
            "",
        ):
            job = OptimizerJobPayload(id="remote-1", state="completed", terminal=True, links={"schedule": link})
            with pytest.raises(OptimizerError):
                await backend.result_artifact(job)
        assert requests == []

        job = OptimizerJobPayload(
            id="remote-1", state="completed", terminal=True, links={"schedule": "/optimize/remote-1/xlsx"}
        )
        assert (await backend.result_artifact(job)).content == b"workbook"
        await backend.close()

        assert [str(request.url) for request in requests] == ["http://api:8000/prefix/optimize/remote-1/xlsx"]

    asyncio.run(scenario())


@pytest.mark.parametrize("base_url", ["http://optimizer.example:8000", "http://192.0.2.10:8000", "ftp://api:8000"])
def test_credentialed_optimizer_requires_https_outside_local_endpoints(base_url: str) -> None:
    with pytest.raises(ValueError, match="must use HTTPS"):
        HttpOptimizerBackend(base_url, "optimizer-token", 5, 1_000_000)


def test_an_omitted_timeout_submits_the_advertised_default() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            return None

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            default_timeout_seconds=420,
        )
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok

        assert backend.submissions[0][1] == 420
        assert "Default: 420 seconds" in str(optimizer_tool_definition(420))
        await optimizer.close()

    asyncio.run(scenario())


def test_a_finished_run_without_a_workbook_hides_the_previous_result() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completions = asyncio.Queue[None]()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.put_nowait(None)

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        backend.release.set()
        await asyncio.wait_for(completions.get(), timeout=1)
        assert await optimizer.latest_result_artifact("session-1") is not None

        backend.release.clear()
        backend.final_state = "failed"
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        assert await optimizer.latest_result_artifact("session-1") is not None
        backend.release.set()
        await asyncio.wait_for(completions.get(), timeout=1)

        assert await optimizer.latest_result_artifact("session-1") is None
        await optimizer.close()

    asyncio.run(scenario())


def test_finish_now_does_not_revive_a_job_that_already_completed() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.finish_gate = asyncio.Event()
        completions = asyncio.Queue[None]()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.put_nowait(None)

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        finishing = asyncio.create_task(
            execute_optimizer_tool(optimizer, "session-1", "ignored", '{"action":"finish_now"}')
        )
        await asyncio.wait_for(completions.get(), timeout=1)
        backend.finish_gate.set()
        assert (await asyncio.wait_for(finishing, timeout=1)).ok

        status = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"status"}')
        assert "completed" in status.text
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await optimizer.close()

    asyncio.run(scenario())


def test_finish_now_waits_for_workbook_before_terminal_update() -> None:
    class TerminalFinishBackend(FakeOptimizerBackend):
        async def finish_now(self, job_id: str) -> OptimizerJobPayload:
            self.release.set()
            return OptimizerJobPayload(id=job_id, state="completed", terminal=True)

    async def scenario() -> None:
        backend = TerminalFinishBackend()
        backend.result_gate = asyncio.Event()
        updates: list[dict[str, object]] = []
        completed = asyncio.Event()

        async def on_update(_session_id: str, update: dict[str, object]) -> None:
            updates.append(update)

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completed.set()

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        assert (await execute_optimizer_tool(optimizer, "session-1", "ignored", '{"action":"finish_now"}')).ok
        await asyncio.wait_for(backend.result_entered.wait(), timeout=1)
        assert not [update for update in updates if update["terminal"]]

        backend.result_gate.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        assert [update["downloadable"] for update in updates if update["terminal"]] == [True]
        await optimizer.close()

    asyncio.run(scenario())


def test_immediately_completed_submission_waits_for_workbook_before_terminal_update() -> None:
    class ImmediateBackend(FakeOptimizerBackend):
        async def submit(
            self, schedule_spec_yaml: str, timeout_seconds: int | None, client_address: str | None = None
        ) -> OptimizerJobPayload:
            self.submissions.append((schedule_spec_yaml, timeout_seconds))
            return OptimizerJobPayload(id="remote-1", state="completed", terminal=True)

    async def scenario() -> None:
        backend = ImmediateBackend()
        backend.result_gate = asyncio.Event()
        updates: list[dict[str, object]] = []
        completed = asyncio.Event()

        async def on_update(_session_id: str, update: dict[str, object]) -> None:
            updates.append(update)

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completed.set()

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await asyncio.wait_for(backend.result_entered.wait(), timeout=1)
        assert not updates

        backend.result_gate.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        assert [update["downloadable"] for update in updates if update["terminal"]] == [True]
        await optimizer.close()

    asyncio.run(scenario())


def test_a_brief_status_outage_does_not_end_a_running_job() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.status_failures = 5
        completions: list[str] = []
        completed = asyncio.Event()

        async def on_completion(
            _session_id: str, prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(prompt)
            completed.set()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)

        assert '"state": "completed"' in completions[0]
        await optimizer.close()

    asyncio.run(scenario())


def test_a_sustained_status_outage_does_not_abandon_the_remote_job() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.status_failures = 2
        completions: list[str] = []
        completed = asyncio.Event()

        async def on_completion(
            _session_id: str, prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(prompt)
            completed.set()

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            status_failure_grace_seconds=0,
        )
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await asyncio.wait_for(backend.status_outage_observed.wait(), timeout=1)
        assert not completed.is_set()
        assert (await execute_optimizer_tool(optimizer, "session-1", "", '{"action":"status"}')).text.endswith(
            "is running."
        )
        assert not (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        assert len(backend.submissions) == 1

        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)

        assert '"state": "completed"' in completions[0]
        await optimizer.close()

    asyncio.run(scenario())


def test_a_slow_submission_does_not_block_other_sessions() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.submit_gate = asyncio.Event()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            return None

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        starting = asyncio.create_task(
            execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        )
        await asyncio.wait_for(backend.submit_entered.wait(), timeout=1)

        assert await asyncio.wait_for(optimizer.latest_result_artifact("session-2"), timeout=1) is None
        duplicate = await asyncio.wait_for(
            execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}'),
            timeout=1,
        )
        assert not duplicate.ok
        assert "already being submitted" in duplicate.text

        backend.submit_gate.set()
        assert (await asyncio.wait_for(starting, timeout=1)).ok
        await optimizer.close()

    asyncio.run(scenario())


def test_a_cancelled_start_returns_the_reserved_run() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.submit_gate = asyncio.Event()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            return None

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            max_runs_per_session=1,
        )
        stopped = asyncio.create_task(
            execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        )
        await asyncio.wait_for(backend.submit_entered.wait(), timeout=1)
        stopped.cancel()
        with pytest.raises(asyncio.CancelledError):
            await stopped

        backend.submit_gate.set()
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await optimizer.close()

    asyncio.run(scenario())


def test_a_rejected_submission_returns_the_reserved_run() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.submit_error = True

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            return None

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            max_runs_per_session=1,
        )
        rejected = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        backend.submit_error = False
        retried = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')

        assert not rejected.ok
        assert retried.ok
        await optimizer.close()

    asyncio.run(scenario())


def test_a_retired_session_releases_its_runs_and_retained_workbooks() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completions = asyncio.Queue[None]()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.put_nowait(None)

        optimizer = SessionOptimizer(
            backend,
            poll_interval_seconds=0.001,
            on_completion=on_completion,
            max_runs_per_session=1,
        )
        started = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        backend.release.set()
        await asyncio.wait_for(completions.get(), timeout=1)
        job_id = started.text.split("job ", 1)[1].split(" ", 1)[0]
        assert (await optimizer.result_artifact("session-1", job_id)).content == WORKBOOK_BYTES

        optimizer.forget_session("session-1")

        assert await optimizer.latest_result_artifact("session-1") is None
        with pytest.raises(OptimizerResultUnavailable):
            await optimizer.result_artifact("session-1", job_id)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await optimizer.close()

    asyncio.run(scenario())


def test_retirement_during_submission_does_not_restore_session_state() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.submit_gate = asyncio.Event()
        completions: list[str] = []
        updates: list[dict[str, object]] = []

        async def on_completion(
            session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(session_id)

        async def on_update(_session_id: str, update: dict[str, object]) -> None:
            updates.append(update)

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        starting = asyncio.create_task(
            execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        )
        await asyncio.wait_for(backend.submit_entered.wait(), timeout=1)
        optimizer.forget_session("session-1")
        backend.submit_gate.set()
        assert not (await asyncio.wait_for(starting, timeout=1)).ok
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)

        assert await optimizer.latest_result_artifact("session-1") is None
        assert optimizer._cached_artifact_bytes == 0
        assert backend.cancel_requests == ["remote-1"]
        assert not completions and not updates
        await optimizer.close()

    asyncio.run(scenario())


def test_retirement_cancels_a_running_remote_job() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completions: list[str] = []

        async def on_completion(
            session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(session_id)

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        await asyncio.wait_for(backend.status_check_attempted.wait(), timeout=1)
        optimizer.forget_session("session-1")
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)
        await asyncio.wait_for(asyncio.gather(*tuple(optimizer._tasks)), timeout=1)

        assert backend.cancel_requests == ["remote-1"]
        assert not completions
        await optimizer.close()

    asyncio.run(scenario())


def test_retired_session_waits_for_remote_cancellation_before_cleanup() -> None:
    class CancellingBackend(FakeOptimizerBackend):
        def __init__(self) -> None:
            super().__init__()
            self.cancel_requested = asyncio.Event()
            self.final_state = "cancelled"

        async def cancel(self, job_id: str) -> OptimizerJobPayload:
            self.cancel_requests.append(job_id)
            self.cancel_requested.set()
            return OptimizerJobPayload(id=job_id, state="cancelling")

    async def scenario() -> None:
        backend = CancellingBackend()
        completions: list[str] = []

        async def on_completion(
            session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(session_id)

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        optimizer.forget_session("session-1")
        await asyncio.wait_for(backend.cancel_requested.wait(), timeout=1)
        assert not backend.deleted_event.is_set()

        backend.release.set()
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)
        await asyncio.wait_for(asyncio.gather(*tuple(optimizer._tasks)), timeout=1)
        assert backend.deleted == ["remote-1"]
        assert not completions
        await optimizer.close()

    asyncio.run(scenario())


def test_retirement_during_result_download_does_not_retain_or_announce_it() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        backend.result_gate = asyncio.Event()
        completions: list[str] = []

        async def on_completion(
            session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completions.append(session_id)

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')).ok
        backend.release.set()
        await asyncio.wait_for(backend.result_entered.wait(), timeout=1)
        optimizer.forget_session("session-1")
        backend.result_gate.set()
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)

        assert await optimizer.latest_result_artifact("session-1") is None
        assert optimizer._cached_artifact_bytes == 0
        assert not completions
        await optimizer.close()

    asyncio.run(scenario())


def test_session_limit_preserves_a_live_sessions_completed_result() -> None:
    async def scenario() -> None:
        backend = FakeOptimizerBackend()
        completed = asyncio.Event()

        async def on_completion(
            _session_id: str, _prompt: str, _artifact: OptimizerArtifact | None, _selection=None
        ) -> None:
            completed.set()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion, max_sessions=1)
        started = await execute_optimizer_tool(optimizer, "session-1", TEST_SCHEDULE, '{"action":"start"}')
        backend.release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        blocked = await execute_optimizer_tool(optimizer, "session-2", TEST_SCHEDULE, '{"action":"start"}')
        job_id = started.text.split("job ", 1)[1].split(" ", 1)[0]

        assert not blocked.ok
        assert (await optimizer.result_artifact("session-1", job_id)).content == WORKBOOK_BYTES
        await optimizer.close()

    asyncio.run(scenario())


def test_retirement_during_preparation_revokes_submission(monkeypatch) -> None:
    from nurse_scheduling.ai import optimizer as module

    entered = threading.Event()
    release = threading.Event()
    prepare = module.prepare_optimizer_spec

    def blocked_prepare(*args):
        entered.set()
        assert release.wait(timeout=2)
        return prepare(*args)

    monkeypatch.setattr(module, "prepare_optimizer_spec", blocked_prepare)

    async def scenario():
        backend = FakeOptimizerBackend()

        async def on_completion(*_args):
            pytest.fail("A retired job cannot wake the assistant")

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        starting = asyncio.create_task(execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}"))
        assert await asyncio.to_thread(entered.wait, 1)
        optimizer.forget_session("session")
        release.set()
        assert not (await starting).ok
        assert backend.submissions == []
        assert optimizer._sessions == {}
        await optimizer.close()

    asyncio.run(scenario())


def test_cancelled_submission_cleans_its_late_remote_response_without_revoking_the_retry() -> None:
    async def scenario():
        loop_errors = []
        asyncio.get_running_loop().set_exception_handler(lambda _loop, context: loop_errors.append(context))
        backend = FakeOptimizerBackend()
        backend.submit_gate = asyncio.Event()

        async def on_completion(*_args):
            return None

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, max_runs_per_session=1
        )
        starting = asyncio.create_task(execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}"))
        await backend.submit_entered.wait()
        starting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await starting
        # The abandoned submission and its retry now have distinct owners.
        retry = asyncio.create_task(execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}"))
        backend.submit_gate.set()
        assert (await retry).ok
        await asyncio.wait_for(backend.deleted_event.wait(), timeout=1)
        assert backend.cancel_requests == ["remote-1"]
        assert backend.deleted == ["remote-1"]
        assert optimizer._latest("session").remote_id == "remote-2"
        assert optimizer._sessions["session"].runs == 1
        await optimizer.close()
        assert backend.closed
        assert optimizer._tasks == set()
        assert optimizer._submissions == set()
        assert loop_errors == []

    asyncio.run(scenario())


def test_cancelled_submission_owns_its_late_rejection_and_permits_retry() -> None:
    async def scenario():
        loop_errors = []
        asyncio.get_running_loop().set_exception_handler(lambda _loop, context: loop_errors.append(context))
        backend = FakeOptimizerBackend()
        backend.submit_gate = asyncio.Event()
        backend.submit_error = True

        async def on_completion(*_args):
            return None

        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, max_runs_per_session=1
        )
        starting = asyncio.create_task(execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}"))
        await backend.submit_entered.wait()
        submissions = tuple(optimizer._submissions)
        starting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await starting
        backend.submit_gate.set()
        await asyncio.gather(*submissions, return_exceptions=True)
        assert optimizer._submissions == set()
        assert backend.cancel_requests == []
        assert backend.deleted == []
        backend.submit_error = False
        assert (await execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}")).ok
        await optimizer.close()
        assert backend.closed
        assert loop_errors == []

    asyncio.run(scenario())


def test_shutdown_during_followup_does_not_delete_the_remote_job_twice() -> None:
    async def scenario():
        backend = FakeOptimizerBackend()
        reviewing = asyncio.Event()

        async def on_completion(*_args):
            reviewing.set()
            await asyncio.Event().wait()

        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=on_completion)
        assert (await execute_optimizer_tool(optimizer, "session", TEST_SCHEDULE, "{}")).ok
        backend.release.set()
        await reviewing.wait()
        await optimizer.close()
        assert backend.deleted == ["remote-1"]

    asyncio.run(scenario())


@pytest.mark.parametrize("actor", ["user", "assistant"])
@pytest.mark.parametrize("late_error", [False, True])
def test_finish_now_preserves_trigger_timing_and_actual_reason_during_completion(actor, late_error) -> None:
    async def scenario() -> None:
        updates, reviews = [], []
        completed = asyncio.Event()

        class Backend(FakeOptimizerBackend):
            async def submit(self, *args, **kwargs):
                payload = await super().submit(*args, **kwargs)
                return payload.model_copy(
                    update={
                        "created_at": datetime.fromisoformat("2026-10-30T00:00:00+00:00"),
                        "started_at": datetime.fromisoformat("2026-10-30T00:00:10+00:00"),
                        "controls": {"early_completion_available": True},
                    }
                )

            async def get(self, job_id):
                payload = await super().get(job_id)
                return payload.model_copy(
                    update={
                        "created_at": datetime.fromisoformat("2026-10-30T00:00:00+00:00"),
                        "started_at": datetime.fromisoformat("2026-10-30T00:00:10+00:00"),
                        "finished_at": datetime.fromisoformat("2026-10-30T00:01:33+00:00")
                        if payload.terminal
                        else None,
                        "result": {"outcome": "optimal", "termination_reason": "optimality_proven"}
                        if payload.terminal
                        else None,
                    }
                )

            async def finish_now(self, job_id):
                self.finish_requests.append(job_id)
                self.release.set()
                await completed.wait()
                if late_error:
                    raise OptimizerError("Already deleted")
                return OptimizerJobPayload(id=job_id, state="running")

        async def on_update(_session_id, update):
            updates.append(update)

        async def on_completion(_session_id, prompt, _artifact, _selection):
            reviews.append(json.loads(prompt.split("Optimizer result JSON:\n")[1]))
            completed.set()

        backend = Backend()
        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        job = await optimizer.start("session-1", TEST_SCHEDULE, None)
        if actor == "assistant":
            assert (
                await asyncio.wait_for(
                    execute_optimizer_tool(optimizer, "session-1", "ignored", '{"action":"finish_now"}'), timeout=2
                )
            ).ok
        else:
            await asyncio.wait_for(optimizer.finish_now("session-1", job.id, requested_by=actor), timeout=2)
        assert reviews[0]["finish_now_requested_by"] == actor
        assert reviews[0]["elapsed_seconds"] == 83
        assert reviews[0]["result"]["termination_reason"] == "optimality_proven"
        terminal = [update for update in updates if update["terminal"]]
        assert terminal[0]["elapsed_seconds"] == 83
        assert terminal[0]["finish_now_requested_by"] == actor
        assert job.payload.state == "completed"
        assert not (await optimizer.finish_now("session-1", job.id, requested_by="user"))[1]
        assert backend.finish_requests == ["remote-1"]
        await optimizer.close()

    asyncio.run(scenario())


def test_browser_finish_now_checks_job_ownership_and_allows_retry_after_transport_failure() -> None:
    async def scenario() -> None:
        class Backend(FakeOptimizerBackend):
            async def finish_now(self, job_id):
                self.finish_requests.append(job_id)
                if len(self.finish_requests) == 1:
                    raise OptimizerError("offline")
                return OptimizerJobPayload(id=job_id, state="running")

        backend = Backend()
        optimizer = SessionOptimizer(backend, poll_interval_seconds=0.001, on_completion=lambda *_: asyncio.sleep(0))
        job = await optimizer.start("session-1", TEST_SCHEDULE, None)
        for session_id, job_id in [("session-2", job.id), ("session-1", "missing")]:
            with pytest.raises(OptimizerJobUnavailable):
                await optimizer.finish_now(session_id, job_id, requested_by="user")
        assert backend.finish_requests == []
        with pytest.raises(OptimizerError, match="did not accept"):
            await optimizer.finish_now("session-1", job.id, requested_by="user")
        assert job.finish_now_requested_by is None
        assert (await optimizer.finish_now("session-1", job.id, requested_by="user"))[1]
        assert not (await optimizer.finish_now("session-1"))[1]
        assert job.finish_now_requested_by == "user"
        assert len(backend.finish_requests) == 2
        await optimizer.close()

    asyncio.run(scenario())


def test_cancelled_finish_now_allows_a_user_retry() -> None:
    async def scenario() -> None:
        entered = asyncio.Event()
        release = asyncio.Event()
        updates = []

        class Backend(FakeOptimizerBackend):
            async def finish_now(self, job_id):
                self.finish_requests.append(job_id)
                entered.set()
                await release.wait()
                return OptimizerJobPayload(id=job_id, state="running")

        async def on_update(_session_id, update):
            updates.append(update)

        backend = Backend()
        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=1, on_completion=lambda *_: asyncio.sleep(0), on_update=on_update
        )
        try:
            job = await optimizer.start("session-1", TEST_SCHEDULE, None)
            request = asyncio.create_task(optimizer.finish_now("session-1"))
            await asyncio.wait_for(entered.wait(), timeout=2)
            request.cancel()
            with pytest.raises(asyncio.CancelledError):
                await request
            release.set()
            assert (await optimizer.finish_now("session-1", job.id, requested_by="user"))[1]
            assert backend.finish_requests == ["remote-1", "remote-1"]
            assert job.finish_now_requested_by == "user"
            assert [update["finish_now_requested_by"] for update in updates] == [None, None, "user"]
        finally:
            await optimizer.close()

    asyncio.run(scenario())


def test_polling_ignores_rotating_links_but_keeps_control_and_terminal_updates() -> None:
    async def scenario() -> None:
        updates = []
        completed = asyncio.Event()

        class Backend(FakeOptimizerBackend):
            polls = 0

            async def get(self, job_id):
                self.polls += 1
                if self.polls == 4:
                    self.release.set()
                payload = await super().get(job_id)
                return payload.model_copy(
                    update={
                        "links": {**payload.links, "events": f"/optimize/{job_id}/events?token={self.polls}"},
                        "controls": {"early_completion_available": True} if self.polls >= 3 else {},
                    }
                )

        async def on_update(_session_id, update):
            updates.append(update)

        async def on_completion(*_args):
            completed.set()

        backend = Backend()
        optimizer = SessionOptimizer(
            backend, poll_interval_seconds=0.001, on_completion=on_completion, on_update=on_update
        )
        try:
            job = await optimizer.start("session-1", TEST_SCHEDULE, None)
            await asyncio.wait_for(completed.wait(), timeout=2)
            assert backend.polls == 4
            assert [update["state"] for update in updates] == ["running", "running", "completed"]
            assert [update["controls"] for update in updates] == [
                {},
                {"early_completion_available": True},
                {"early_completion_available": True},
            ]
            assert job.payload.links["events"].endswith("token=4")
            assert "token=" not in json.dumps(updates)
        finally:
            await optimizer.close()

    asyncio.run(scenario())


@pytest.mark.parametrize("order", ["finish-then-cancel", "cancel-then-finish", "finish-then-retire"])
def test_finish_now_serializes_with_cancellation_and_retirement(order) -> None:
    async def scenario() -> None:
        first_entered, release_first, second_attempted = asyncio.Event(), asyncio.Event(), asyncio.Event()
        calls, overlaps, pending = [], [], []
        active_controls = 0
        retiring = order == "finish-then-retire"

        async def control(action, job_id):
            nonlocal active_controls
            if active_controls:
                overlaps.append(action)
            active_controls += 1
            calls.append(action)
            try:
                if len(calls) == 1:
                    first_entered.set()
                    await release_first.wait()
                state = "running" if action == "finish" else "cancelled" if retiring else "cancelling"
                return OptimizerJobPayload(id=job_id, state=state, terminal=state == "cancelled")
            finally:
                active_controls -= 1

        class Backend(FakeOptimizerBackend):
            async def finish_now(self, job_id):
                self.finish_requests.append(job_id)
                return await control("finish", job_id)

            async def cancel(self, job_id):
                self.cancel_requests.append(job_id)
                return await control("cancel", job_id)

        class ObservedOptimizer(SessionOptimizer):
            async def _cancel_retired(self, job):
                second_attempted.set()
                await super()._cancel_retired(job)

        backend = Backend()
        optimizer = ObservedOptimizer(backend, poll_interval_seconds=10, on_completion=lambda *_: asyncio.sleep(0))
        try:
            job = await optimizer.start("session-1", TEST_SCHEDULE, None)
            first_is_finish = order.startswith("finish")
            pending.append(
                asyncio.create_task(
                    optimizer.finish_now("session-1", job.id, requested_by="user")
                    if first_is_finish
                    else optimizer.cancel("session-1", job.id)
                )
            )
            await asyncio.wait_for(first_entered.wait(), timeout=2)

            async def second_control():
                second_attempted.set()
                if first_is_finish:
                    return await optimizer.cancel("session-1", job.id)
                return await optimizer.finish_now("session-1", job.id, requested_by="user")

            if retiring:
                optimizer.forget_session("session-1")
            else:
                pending.append(asyncio.create_task(second_control()))
            await asyncio.wait_for(second_attempted.wait(), timeout=2)
            release_first.set()
            responses = await asyncio.wait_for(asyncio.gather(*pending), timeout=2)
            if retiring:
                await asyncio.wait_for(backend.deleted_event.wait(), timeout=2)
            assert overlaps == []
            assert calls == (["finish", "cancel"] if first_is_finish else ["cancel"])
            assert job.payload.state == ("cancelled" if retiring else "cancelling")
            if not first_is_finish:
                assert responses[1][1] is False
                assert job.finish_now_requested_by is None
        finally:
            release_first.set()
            await asyncio.gather(*pending, return_exceptions=True)
            await optimizer.close()

    asyncio.run(scenario())


def test_queued_finish_now_is_discarded_when_the_session_retires() -> None:
    async def scenario() -> None:
        entered, release, queued, allow_cancel = (asyncio.Event() for _ in range(4))
        pending = []

        class Backend(FakeOptimizerBackend):
            async def finish_now(self, job_id):
                self.finish_requests.append(job_id)
                if len(self.finish_requests) == 1:
                    entered.set()
                    await release.wait()
                    raise OptimizerError("offline")
                return OptimizerJobPayload(id=job_id, state="running")

            async def cancel(self, job_id):
                await allow_cancel.wait()
                return await super().cancel(job_id)

        backend = Backend()
        optimizer = SessionOptimizer(backend, poll_interval_seconds=10, on_completion=lambda *_: asyncio.sleep(0))
        try:
            job = await optimizer.start("session-1", TEST_SCHEDULE, None)
            pending.append(asyncio.create_task(optimizer.finish_now("session-1", job.id)))
            await asyncio.wait_for(entered.wait(), timeout=2)

            async def next_finish():
                queued.set()
                return await optimizer.finish_now("session-1", job.id, requested_by="user")

            pending.append(asyncio.create_task(next_finish()))
            await asyncio.wait_for(queued.wait(), timeout=2)
            optimizer.forget_session("session-1")
            release.set()
            responses = await asyncio.wait_for(asyncio.gather(*pending, return_exceptions=True), timeout=2)
            assert isinstance(responses[0], OptimizerError)
            assert responses[1] == (job, False)
            assert backend.finish_requests == ["remote-1"]
            allow_cancel.set()
            await asyncio.wait_for(backend.deleted_event.wait(), timeout=2)
        finally:
            release.set()
            allow_cancel.set()
            await asyncio.gather(*pending, return_exceptions=True)
            await optimizer.close()

    asyncio.run(scenario())
