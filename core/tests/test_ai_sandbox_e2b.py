"""Tests for the E2B Cloud implementation of the AI sandbox contract."""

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
import logging
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import ANY, AsyncMock

import httpx
import pytest
from e2b.exceptions import FileNotFoundException, InvalidArgumentException, SandboxException, TimeoutException
from e2b.sandbox.commands.command_handle import CommandExitException
from e2b.sandbox_async.commands.command_handle import AsyncCommandHandle
from protobuf import Oneof

from nurse_scheduling.ai.agent_loop import agent_loop
from nurse_scheduling.ai.agent_types import AgentToolOutcome, AgentToolUse
from nurse_scheduling.ai.provider import ChatMessage, TextDelta, ToolCall, ToolCallRequest
from nurse_scheduling.ai.sandbox import SandboxError, SandboxFileNotFoundError, SandboxFileSizeError, managed_sandbox
from nurse_scheduling.ai.sandbox import e2b as e2b_module
from nurse_scheduling.ai.sandbox.command_output import OutputAccumulator
from nurse_scheduling.ai.sandbox.e2b import (
    COMMAND_TIMEOUT_EXIT_CODE,
    E2BSandboxBackend,
    E2BSandboxFactory,
    E2BSandboxState,
)
from nurse_scheduling.ai.sandbox_tools import SandboxPiTools

from .ai_test_helper import bind_agent_tools


def output_report(text):
    output = OutputAccumulator()
    output.append(text.encode())
    output.finish()
    return json.dumps(output.report())


class FakeFileStream:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def __aiter__(self):
        yield b"schedule"


class FakeE2BSandbox:
    def __init__(self) -> None:
        self.sandbox_id = "sandbox-123"
        self.files = SimpleNamespace(
            write=AsyncMock(),
            write_files=AsyncMock(),
            read=AsyncMock(return_value=FakeFileStream()),
            exists=AsyncMock(return_value=True),
        )
        self.handle = SimpleNamespace(
            pid=42,
            stdout="ok\n",
            stderr="",
            exit_code=0,
            wait=AsyncMock(return_value=SimpleNamespace(stdout=output_report("ok\n"), stderr="", exit_code=0)),
            disconnect=AsyncMock(),
        )
        self.commands = SimpleNamespace(run=AsyncMock(return_value=self.handle))
        self.pause = AsyncMock(return_value=True)
        self.connect = AsyncMock(return_value=self)
        self.kill = AsyncMock(return_value=True)


def make_backend(
    sandbox: FakeE2BSandbox,
    *,
    pause_request_timeout_seconds: float = 5,
    control_request_timeout_seconds: float = 2,
    defer_cleanup=None,
    confirm_cleanup=None,
) -> E2BSandboxBackend:
    return E2BSandboxBackend(
        sandbox,
        command_timeout_seconds=3,
        retry_backoff_seconds=0,
        pause_request_timeout_seconds=pause_request_timeout_seconds,
        control_request_timeout_seconds=control_request_timeout_seconds,
        defer_cleanup=defer_cleanup,
        confirm_cleanup=confirm_cleanup,
    )


async def wait_for_state(e2b_backend: E2BSandboxBackend, state: E2BSandboxState) -> None:
    async with asyncio.timeout(1):
        while e2b_backend.lifecycle_state is not state:
            await asyncio.sleep(0.001)


def clock_command_result(command: str, **_kwargs):
    timestamp = command.split("@", 1)[1].split()[0]
    return SimpleNamespace(stdout=f"{timestamp}\n{timestamp}\n", exit_code=0)


@pytest.mark.parametrize("run_seconds", [12.1, 21600])
def test_factory_creates_a_secure_internet_disabled_auto_pause_sandbox(run_seconds):
    async def exercise() -> tuple[E2BSandboxBackend, dict]:
        captured = {}
        from nurse_scheduling.ai.sandbox.e2b_cleanup import E2BSandboxCleanupManager

        cleanup = E2BSandboxCleanupManager(
            api_key="secret-key",
            request_timeout_seconds=2,
            retry_backoff_seconds=0,
            reaper_interval_seconds=30,
            wall_clock=lambda: 1000,
        )
        sandbox = FakeE2BSandbox()

        async def create_sandbox(**kwargs):
            captured.update(kwargs)
            return sandbox

        factory = E2BSandboxFactory(
            api_key="secret-key",
            template="template-name",
            cleanup_manager=cleanup,
            run_timeout_seconds=run_seconds,
            command_timeout_seconds=3,
            create_sandbox=create_sandbox,
        )
        return await factory.create(envs={"TZ": "Asia/Taipei"}), captured

    backend, captured = asyncio.run(exercise())
    assert backend.sandbox_id == "sandbox-123"
    metadata = captured.pop("metadata")
    assert metadata["nurse_scheduling_ai_managed"] == "true"
    assert float(metadata["nurse_scheduling_ai_hard_deadline"]) == 1000 + run_seconds
    assert captured == {
        "template": "template-name",
        "envs": {"TZ": "Asia/Taipei"},
        "timeout": 3600,
        "secure": True,
        "allow_internet_access": False,
        "lifecycle": {
            "on_timeout": {"action": "pause", "keep_memory": True},
            "auto_resume": True,
        },
        "api_key": "secret-key",
    }
    assert captured["envs"] == {"TZ": "Asia/Taipei"}


def test_factory_redacts_provider_creation_failures():
    attempts = 0

    async def create_sandbox(**_kwargs):
        nonlocal attempts
        attempts += 1
        raise RuntimeError("request contained secret-key")

    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key="secret-key",
            template="template-name",
            run_timeout_seconds=10,
            command_timeout_seconds=3,
            create_sandbox=create_sandbox,
        )
        with pytest.raises(SandboxError) as raised:
            await factory.create()
        assert "secret-key" not in str(raised.value)

    asyncio.run(exercise())
    assert attempts == 1


def test_factory_cancellation_kills_a_sandbox_created_by_the_in_flight_request():
    async def exercise() -> FakeE2BSandbox:
        entered = asyncio.Event()
        release = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def create_sandbox(**_kwargs):
            entered.set()
            await release.wait()
            return sandbox

        factory = E2BSandboxFactory(
            api_key="secret-key",
            template="template-name",
            run_timeout_seconds=10,
            command_timeout_seconds=3,
            create_sandbox=create_sandbox,
        )
        task = asyncio.create_task(factory.create())
        await entered.wait()
        task.cancel()
        release.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        return sandbox

    sandbox = asyncio.run(exercise())
    sandbox.kill.assert_awaited_once_with(request_timeout=2)


def test_backend_reads_writes_and_runs_in_the_workspace_as_user():
    async def exercise() -> tuple[FakeE2BSandbox, object]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        assert await e2b_backend.read_file("/workspace/schedule-spec.yaml") == b"schedule"
        result = await e2b_backend.run("rg P1 schedule-spec.yaml")
        await e2b_backend.close()
        return sandbox, result

    sandbox, result = asyncio.run(exercise())
    sandbox.files.write.assert_awaited_once_with("/workspace/schedule-spec.yaml", b"schedule", user="user")
    sandbox.files.read.assert_awaited_once_with("/workspace/schedule-spec.yaml", format="stream", user="user")
    sandbox.commands.run.assert_awaited_once_with(
        ANY,
        background=True,
        user="user",
        cwd="/workspace",
        timeout=0,
        request_timeout=2,
        on_stdout=ANY,
        on_stderr=ANY,
    )
    launched = sandbox.commands.run.call_args.args[0]
    assert "rg P1 schedule-spec.yaml" in launched
    assert launched.startswith("exec python3 -c ")
    assert result.stdout == "ok\n"
    assert result.exit_code == 0


def test_bash_uses_the_existing_sandbox_log_and_complete_line_counts():
    async def exercise():
        sandbox = FakeE2BSandbox()
        content = "".join(f"line-{line}\n" for line in range(30000))
        sandbox.handle.wait.return_value.stdout = output_report(content)
        backend = make_backend(sandbox)
        try:
            outcome = await SandboxPiTools(backend, 3).execute("bash", '{"command":"generate a long log"}')
            assert outcome.ok
            assert "Showing lines 28001-30000 of 30000" in outcome.text
            assert "Full output: /tmp/pi-bash-" in outcome.text
            assert "line-29999" in outcome.text
            sandbox.files.write.assert_not_awaited()
            assert sandbox.commands.run.await_count == 1
        finally:
            await backend.close()

    asyncio.run(exercise())


def test_backend_uploads_a_file_set_in_one_request_holding_one_mutation_slot():
    async def exercise() -> tuple[FakeE2BSandbox, int]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        concurrent_writes = 0

        async def record_overlap(*_args, **_kwargs):
            nonlocal concurrent_writes
            concurrent_writes += 1

        sandbox.files.write_files.side_effect = record_overlap
        await e2b_backend.write_files({"/reference/a.md": "a", "/reference/b.md": b"b"})
        await e2b_backend.write_files({})
        await e2b_backend.close()
        return sandbox, concurrent_writes

    sandbox, concurrent_writes = asyncio.run(exercise())
    # An empty set must not spend a request, and a populated one must spend exactly one.
    assert concurrent_writes == 1
    entries, keywords = sandbox.files.write_files.await_args
    assert keywords == {"user": "user"}
    assert [(entry["path"], entry["data"]) for entry in entries[0]] == [
        ("/reference/a.md", "a"),
        ("/reference/b.md", b"b"),
    ]


def test_backend_reports_a_failed_file_set_upload_without_naming_contents():
    async def exercise() -> None:
        sandbox = FakeE2BSandbox()
        sandbox.files.write_files.side_effect = InvalidArgumentException("bad path")
        e2b_backend = make_backend(sandbox)
        with pytest.raises(SandboxError, match="could not write 2 sandbox files"):
            await e2b_backend.write_files({"/reference/a.md": "a", "/reference/b.md": "b"})
        await e2b_backend.close()

    asyncio.run(exercise())


def test_backend_distinguishes_a_missing_file_from_a_service_failure():
    async def exercise() -> None:
        sandbox = FakeE2BSandbox()
        sandbox.files.read.side_effect = FileNotFoundException("missing")
        e2b_backend = make_backend(sandbox)

        with pytest.raises(SandboxFileNotFoundError, match="Sandbox file not found"):
            await e2b_backend.read_file("/workspace/missing.txt")
        await e2b_backend.close()

    asyncio.run(exercise())


def test_retries_a_replay_safe_file_request_with_logged_backoff(
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    delays: list[float] = []

    async def record_delay(delay: float) -> None:
        delays.append(delay)

    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        sandbox.files.write.side_effect = [
            SandboxException("500: temporary failure"),
            SandboxException("500: temporary failure"),
            None,
        ]
        e2b_backend = E2BSandboxBackend(
            sandbox,
            command_timeout_seconds=3,
            retry_backoff_seconds=0.25,
        )
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await e2b_backend.close()
        return sandbox

    caplog.set_level(logging.WARNING, logger="nurse_scheduling.ai.sandbox.e2b")
    monkeypatch.setattr(e2b_module.asyncio, "sleep", record_delay)
    sandbox = asyncio.run(exercise())

    assert sandbox.files.write.await_count == 3
    assert delays == [0.25, 0.5]
    assert "operation=write_file" in caplog.text
    assert "attempt=1 max_attempts=3" in caplog.text
    assert "error_type=SandboxException" in caplog.text
    assert "temporary failure" in caplog.text


def test_does_not_retry_an_optional_pause_failure(caplog: pytest.LogCaptureFixture):
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        attempted = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def fail_pause(**_kwargs):
            attempted.set()
            raise SandboxException("500: temporary failure")

        sandbox.pause.side_effect = fail_pause
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await attempted.wait()
        await asyncio.sleep(0)
        await e2b_backend.close()
        return sandbox, e2b_backend

    caplog.set_level(logging.WARNING, logger="nurse_scheduling.ai.sandbox.e2b")
    sandbox, backend = asyncio.run(exercise())

    assert sandbox.pause.await_count == 1
    assert backend.lifecycle_metrics.pause_count == 0
    assert "sandbox pause failed" in caplog.text


@pytest.mark.parametrize("client_timeout", [False, True], ids=["deadline", "httpx-read-timeout"])
def test_pause_deadline_reconciles_before_the_next_operation(caplog: pytest.LogCaptureFixture, client_timeout: bool):
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend, float]:
        sandbox = FakeE2BSandbox()
        pause_attempts = 0

        async def pause_forever(**_kwargs):
            nonlocal pause_attempts
            pause_attempts += 1
            if pause_attempts == 1:
                if client_timeout:
                    raise httpx.ReadTimeout("timed out")
                await asyncio.Event().wait()
            return True

        sandbox.pause.side_effect = pause_forever
        e2b_backend = make_backend(sandbox, pause_request_timeout_seconds=0.01)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSE_UNKNOWN)
        started = asyncio.get_running_loop().time()
        await e2b_backend.read_file("/workspace/schedule-spec.yaml")
        elapsed = asyncio.get_running_loop().time() - started
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        await e2b_backend.close()
        return sandbox, e2b_backend, elapsed

    caplog.set_level(logging.WARNING, logger="nurse_scheduling.ai.sandbox.e2b")
    sandbox, backend, elapsed = asyncio.run(exercise())

    assert elapsed < 0.5
    assert sandbox.pause.await_args_list[0].kwargs == {"keep_memory": True, "request_timeout": 0.01}
    assert sandbox.pause.await_count == 2
    sandbox.files.exists.assert_awaited_once_with("/workspace", user="user")
    assert backend.lifecycle_metrics.pause_count == 1
    assert backend.lifecycle_metrics.resume_count == 1
    assert "sandbox pause timed out" in caplog.text


def test_retries_a_bounded_resume_probe_before_failing():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend, float]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox, control_request_timeout_seconds=0.01)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)

        async def exists_forever(*_args, **_kwargs):
            await asyncio.Event().wait()

        sandbox.files.exists.side_effect = exists_forever
        started = asyncio.get_running_loop().time()
        with pytest.raises(SandboxError, match="could not resume"):
            await e2b_backend.read_file("/workspace/schedule-spec.yaml")
        elapsed = asyncio.get_running_loop().time() - started
        await e2b_backend.close()
        return sandbox, e2b_backend, elapsed

    sandbox, backend, elapsed = asyncio.run(exercise())

    assert elapsed < 0.5
    assert sandbox.files.exists.await_count == 3
    assert backend.lifecycle_state is E2BSandboxState.CLOSED


def test_retries_auto_resume_before_the_next_operation(caplog: pytest.LogCaptureFixture):
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        sandbox.files.exists.side_effect = [SandboxException("500: temporary failure"), True]
        await e2b_backend.read_file("/workspace/schedule-spec.yaml")
        await e2b_backend.close()
        return sandbox, e2b_backend

    caplog.set_level(logging.WARNING, logger="nurse_scheduling.ai.sandbox.e2b")
    sandbox, backend = asyncio.run(exercise())

    assert sandbox.files.exists.await_count == 2
    assert backend.lifecycle_metrics.resume_count == 1
    assert "operation=resume" in caplog.text


@pytest.mark.parametrize(
    "error",
    [SandboxException("500: temporary failure"), httpx.ReadTimeout("timed out")],
    ids=["sandbox-error", "httpx-read-timeout"],
)
def test_retries_idempotent_sandbox_destruction(caplog: pytest.LogCaptureFixture, error: Exception):
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        sandbox.kill.side_effect = [error, True]
        e2b_backend = make_backend(sandbox)
        await e2b_backend.close()
        return sandbox, e2b_backend

    caplog.set_level(logging.WARNING, logger="nurse_scheduling.ai.sandbox.e2b")
    sandbox, backend = asyncio.run(exercise())

    assert sandbox.kill.await_count == 2
    assert backend.lifecycle_state is E2BSandboxState.CLOSED
    assert "operation=kill" in caplog.text


def test_successful_destruction_schedules_independent_confirmation():
    async def exercise() -> list[str]:
        confirmations: list[str] = []
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox, confirm_cleanup=confirmations.append)
        await e2b_backend.close()
        return confirmations

    assert asyncio.run(exercise()) == ["sandbox-123"]


def test_defers_cleanup_when_kill_retries_are_exhausted():
    async def exercise() -> tuple[FakeE2BSandbox, list[str]]:
        deferred: list[str] = []
        sandbox = FakeE2BSandbox()
        sandbox.kill.side_effect = SandboxException("500: unavailable")
        e2b_backend = make_backend(sandbox, defer_cleanup=deferred.append)

        with pytest.raises(SandboxError, match="could not destroy"):
            await e2b_backend.close()
        return sandbox, deferred

    sandbox, deferred = asyncio.run(exercise())

    assert sandbox.kill.await_count == 3
    assert deferred == ["sandbox-123"]


def test_defers_cleanup_when_close_is_cancelled_during_kill():
    async def exercise() -> list[str]:
        deferred: list[str] = []
        kill_started = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def kill(**_kwargs):
            kill_started.set()
            await asyncio.Event().wait()

        sandbox.kill.side_effect = kill
        e2b_backend = make_backend(sandbox, defer_cleanup=deferred.append)
        close_task = asyncio.create_task(e2b_backend.close())
        await kill_started.wait()
        close_task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await close_task
        return deferred

    assert asyncio.run(exercise()) == ["sandbox-123"]


def test_does_not_retry_an_ambiguous_command_failure():
    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = SandboxException("500: unknown command outcome")
        e2b_backend = make_backend(sandbox)
        with pytest.raises(SandboxError, match="could not run"):
            await e2b_backend.run("python edit.py")
        await e2b_backend.close()
        return sandbox

    sandbox = asyncio.run(exercise())

    sandbox.commands.run.assert_awaited_once()


def test_backend_explicitly_pauses_with_warm_memory_after_an_operation(
    monkeypatch: pytest.MonkeyPatch,
):
    performance_time = 0.0
    monkeypatch.setattr(
        e2b_module,
        "time",
        SimpleNamespace(perf_counter=lambda: performance_time),
    )

    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        nonlocal performance_time
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        performance_time = 1.0
        await e2b_backend.close()
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.pause.assert_awaited_once_with(keep_memory=True, request_timeout=5)
    sandbox.connect.assert_not_awaited()
    assert e2b_backend.lifecycle_metrics.pause_count == 1
    assert e2b_backend.lifecycle_metrics.suspended_seconds == 1


def test_immediate_activity_cancels_a_pending_pause():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await e2b_backend.read_file("/workspace/schedule-spec.yaml")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        await e2b_backend.close()
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.pause.assert_awaited_once_with(keep_memory=True, request_timeout=5)
    assert e2b_backend.lifecycle_metrics.pause_count == 1


def test_activity_batch_defers_pause_until_all_operations_finish():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        async with e2b_backend.activity_batch():
            await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
            await asyncio.sleep(0)
            await e2b_backend.read_file("/workspace/schedule-spec.yaml")
            await asyncio.sleep(0)
            assert e2b_backend.lifecycle_state is E2BSandboxState.RUNNING
            sandbox.pause.assert_not_awaited()
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        await e2b_backend.close()
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.pause.assert_awaited_once_with(keep_memory=True, request_timeout=5)
    assert e2b_backend.lifecycle_metrics.pause_count == 1


def test_agent_multi_tool_batch_pauses_once_after_both_calls():
    class TwoCallProvider:
        def __init__(self) -> None:
            self.turns = 0

        async def stream_events(
            self,
            _messages: Sequence[ChatMessage],
            _tools=None,
        ) -> AsyncIterator[ToolCallRequest | TextDelta]:
            self.turns += 1
            if self.turns == 1:
                yield ToolCallRequest(
                    (
                        ToolCall("call-1", "read", '{"path":"schedule-spec.yaml"}'),
                        ToolCall("call-2", "read", '{"path":"schedule-spec.yaml"}'),
                    )
                )
            else:
                yield TextDelta("Done.")

    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)

        async def execute(_name: str, _arguments: str) -> AgentToolOutcome:
            await e2b_backend.read_file("/workspace/schedule-spec.yaml")
            return AgentToolOutcome("schedule", True)

        async for event in agent_loop(
            TwoCallProvider(),
            [{"role": "user", "content": "Read twice."}],
            bind_agent_tools([{"type": "function", "function": {"name": "read"}}], execute, frozenset()),
            e2b_backend.activity_batch,
        ):
            if isinstance(event, AgentToolUse):
                await asyncio.sleep(0.01)
                sandbox.pause.assert_not_awaited()

        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        await e2b_backend.close()
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    assert sandbox.files.read.await_count == 2
    sandbox.pause.assert_awaited_once_with(keep_memory=True, request_timeout=5)
    assert e2b_backend.lifecycle_metrics.pause_count == 1


def test_read_operations_can_overlap():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend, int]:
        sandbox = FakeE2BSandbox()
        active = 0
        max_active = 0
        both_started = asyncio.Event()

        async def read(*_args, **_kwargs):
            nonlocal active, max_active
            active += 1
            max_active = max(max_active, active)
            if active == 2:
                both_started.set()
            await both_started.wait()
            active -= 1
            return FakeFileStream()

        sandbox.files.read.side_effect = read
        e2b_backend = make_backend(sandbox)
        contents = await asyncio.gather(
            e2b_backend.read_file("/workspace/one"),
            e2b_backend.read_file("/workspace/two"),
        )
        await e2b_backend.close()
        assert contents == [b"schedule", b"schedule"]
        return sandbox, e2b_backend, max_active

    sandbox, backend, max_active = asyncio.run(exercise())
    assert sandbox.files.read.await_count == 2
    assert max_active == 2
    assert backend.lifecycle_metrics.execution_seconds >= 0


def test_mutation_waits_for_active_reads():
    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        read_started = asyncio.Event()
        release_read = asyncio.Event()
        write_started = asyncio.Event()

        async def read(*_args, **_kwargs):
            read_started.set()
            await release_read.wait()
            return FakeFileStream()

        sandbox.files.read.side_effect = read
        e2b_backend = make_backend(sandbox)

        async def write():
            write_started.set()
            await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"changed")

        read_task = asyncio.create_task(e2b_backend.read_file("/workspace/schedule-spec.yaml"))
        await asyncio.wait_for(read_started.wait(), timeout=1)
        write_task = asyncio.create_task(write())
        try:
            await asyncio.wait_for(write_started.wait(), timeout=1)
            assert not write_task.done()
            sandbox.files.write.assert_not_awaited()
        finally:
            release_read.set()
            await asyncio.gather(read_task, write_task)
            await e2b_backend.close()
        return sandbox

    sandbox = asyncio.run(exercise())
    sandbox.files.write.assert_awaited_once()


def test_close_waits_for_active_reads_before_destroying():
    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        read_started = asyncio.Event()
        release_read = asyncio.Event()
        close_started = asyncio.Event()

        async def read(*_args, **_kwargs):
            read_started.set()
            await release_read.wait()
            return FakeFileStream()

        sandbox.files.read.side_effect = read
        e2b_backend = make_backend(sandbox)

        async def close():
            close_started.set()
            await e2b_backend.close()

        read_task = asyncio.create_task(e2b_backend.read_file("/workspace/schedule-spec.yaml"))
        await asyncio.wait_for(read_started.wait(), timeout=1)
        close_task = asyncio.create_task(close())
        try:
            await asyncio.wait_for(close_started.wait(), timeout=1)
            assert not close_task.done()
            sandbox.kill.assert_not_awaited()
        finally:
            release_read.set()
            await asyncio.gather(read_task, close_task)
        return sandbox

    sandbox = asyncio.run(exercise())
    sandbox.kill.assert_awaited_once()


def test_activity_cancels_an_in_progress_pause_before_running():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend, float]:
        entered = asyncio.Event()
        cancelled = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def pause(*, keep_memory: bool, request_timeout: float):
            assert keep_memory
            assert request_timeout == 5
            entered.set()
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                cancelled.set()
                raise

        sandbox.pause.side_effect = pause
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await entered.wait()
        assert e2b_backend.lifecycle_state is E2BSandboxState.PAUSING

        started = asyncio.get_running_loop().time()
        await asyncio.gather(
            e2b_backend.run("echo ready"),
            e2b_backend.read_file("/workspace/schedule-spec.yaml"),
        )
        elapsed = asyncio.get_running_loop().time() - started
        await cancelled.wait()
        await e2b_backend.close()
        return sandbox, e2b_backend, elapsed

    sandbox, backend, elapsed = asyncio.run(exercise())

    assert elapsed < 0.5
    sandbox.commands.run.assert_awaited_once()
    sandbox.files.read.assert_awaited_once()
    assert backend.lifecycle_metrics.pause_count == 0
    assert backend.lifecycle_metrics.pause_cancel_count == 1
    assert backend.lifecycle_state is E2BSandboxState.CLOSED


def test_next_operation_resumes_the_same_sandbox_once_before_running():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        await asyncio.gather(
            e2b_backend.run("rg P1 schedule-spec.yaml"),
            e2b_backend.read_file("/workspace/schedule-spec.yaml"),
        )
        await e2b_backend.close()
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.files.exists.assert_awaited_once_with("/workspace", user="user")
    sandbox.connect.assert_not_awaited()
    sandbox.commands.run.assert_awaited_once()
    metrics = e2b_backend.lifecycle_metrics
    assert metrics.pause_count >= 1
    assert metrics.resume_count == 1
    assert metrics.resume_wait_seconds >= 0


def test_simulated_clock_advances_across_repeated_resumes(monkeypatch):
    timestamp = datetime(2026, 10, 31, 23, 59, 58, tzinfo=UTC).timestamp()
    monotonic_time = 500.0
    monkeypatch.setattr(
        e2b_module, "time", SimpleNamespace(monotonic=lambda: monotonic_time, perf_counter=lambda: monotonic_time)
    )

    async def exercise():
        nonlocal monotonic_time
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(timestamp)
        for elapsed in (4.25, 93.5):
            await wait_for_state(backend, E2BSandboxState.PAUSED)
            monotonic_time = 500.0 + elapsed
            async with backend.activity_batch():
                await backend.read_file("/workspace/first")
                await backend.read_file("/workspace/second")
        await wait_for_state(backend, E2BSandboxState.PAUSED)
        await backend.close()

        assert [call.args[0] for call in sandbox.commands.run.await_args_list] == [
            f"sudo -n date --set=@{expected:.6f} +%s && date +%s"
            for expected in (timestamp, timestamp + 4.25, timestamp + 93.5)
        ]
        assert sandbox.files.exists.await_count == 2
        assert backend.lifecycle_metrics.resume_count == 2
        assert backend.lifecycle_metrics.pause_count == 3
        sandbox.kill.assert_awaited_once()

    asyncio.run(exercise())


def test_parallel_reads_wait_for_one_verified_clock_restore():
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(1000.0)
        await wait_for_state(backend, E2BSandboxState.PAUSED)
        restore_started = asyncio.Event()
        release_restore = asyncio.Event()

        async def restore(command, **kwargs):
            restore_started.set()
            await release_restore.wait()
            return clock_command_result(command, **kwargs)

        sandbox.commands.run.side_effect = restore
        async with asyncio.timeout(1):
            read_first = asyncio.create_task(backend.read_file("/workspace/first"))
            await restore_started.wait()
            read_second = asyncio.create_task(backend.read_file("/workspace/second"))
            await asyncio.sleep(0)
            assert backend.lifecycle_state is E2BSandboxState.RESUMING
            sandbox.files.read.assert_not_awaited()
            release_restore.set()
            await asyncio.gather(read_first, read_second)
        assert sandbox.files.read.await_count == 2
        assert sandbox.commands.run.await_count == 2
        sandbox.files.exists.assert_awaited_once()
        await backend.close()

    asyncio.run(exercise())


def test_close_waits_for_in_flight_clock_restore():
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(1000.0)
        await wait_for_state(backend, E2BSandboxState.PAUSED)
        restore_started = asyncio.Event()
        release_restore = asyncio.Event()

        async def restore(command, **kwargs):
            restore_started.set()
            await release_restore.wait()
            return clock_command_result(command, **kwargs)

        sandbox.commands.run.side_effect = restore
        async with asyncio.timeout(1):
            read = asyncio.create_task(backend.read_file("/workspace/schedule-spec.yaml"))
            await restore_started.wait()
            close = asyncio.create_task(backend.close())
            await asyncio.sleep(0)
            sandbox.kill.assert_not_awaited()
            release_restore.set()
            await asyncio.gather(read, close)

        sandbox.kill.assert_awaited_once()
        assert backend.lifecycle_state is E2BSandboxState.CLOSED

    asyncio.run(exercise())


@pytest.mark.parametrize("pause_outcome", ["cancelled", "timed-out", "failed"])
def test_unconfirmed_pause_reconciles_the_clock_before_reading(pause_outcome):
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        pause_started = asyncio.Event()

        async def pause(**_kwargs):
            pause_started.set()
            if pause_outcome == "cancelled":
                await asyncio.Event().wait()
            if pause_outcome == "timed-out":
                raise httpx.ReadTimeout("pause acknowledgement timed out")
            raise SandboxException("pause request failed")

        sandbox.pause.side_effect = pause
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(1000.0)
        async with asyncio.timeout(1):
            await pause_started.wait()
            if pause_outcome != "cancelled":
                await wait_for_state(backend, E2BSandboxState.PAUSE_UNKNOWN)
            await backend.read_file("/workspace/schedule-spec.yaml")
        sandbox.files.exists.assert_awaited_once()
        assert sandbox.commands.run.await_count == 2
        assert backend.lifecycle_metrics.resume_count == 1
        await backend.close()

    asyncio.run(exercise())


def test_interrupted_dated_resume_probe_can_be_retried():
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(1000.0)
        await wait_for_state(backend, E2BSandboxState.PAUSED)
        probe_started = asyncio.Event()

        async def probe(*_args, **_kwargs):
            probe_started.set()
            await asyncio.Event().wait()

        sandbox.files.exists.side_effect = probe
        async with asyncio.timeout(1):
            read_task = asyncio.create_task(backend.read_file("/workspace/schedule-spec.yaml"))
            await probe_started.wait()
            read_task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await read_task
        assert backend.lifecycle_state is E2BSandboxState.PAUSED
        sandbox.commands.run.assert_awaited_once()
        sandbox.files.read.assert_not_awaited()

        sandbox.files.exists.side_effect = [SandboxException("temporary failure"), True]
        await backend.read_file("/workspace/schedule-spec.yaml")
        assert sandbox.files.exists.await_count == 3
        assert sandbox.commands.run.await_count == 2
        assert backend.lifecycle_metrics.resume_count == 1
        await backend.close()

    asyncio.run(exercise())


@pytest.mark.parametrize("failure", ["transport", "deadline", "cancelled"])
def test_unconfirmed_clock_restore_blocks_tools_until_disposal(monkeypatch, failure):
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.side_effect = clock_command_result
        backend = make_backend(sandbox)
        await backend.set_simulated_clock(1000.0)
        await wait_for_state(backend, E2BSandboxState.PAUSED)
        restore_started = asyncio.Event()

        async def restore(*_args, **_kwargs):
            restore_started.set()
            if failure == "transport":
                raise httpx.ReadTimeout("clock command acknowledgement timed out")
            await asyncio.Event().wait()

        sandbox.commands.run.side_effect = restore
        if failure == "deadline":
            monkeypatch.setattr(e2b_module, "CLOCK_COMMAND_TIMEOUT_SECONDS", 0.05)
        async with asyncio.timeout(1):
            read_task = asyncio.create_task(backend.read_file("/workspace/schedule-spec.yaml"))
            await restore_started.wait()
            if failure == "cancelled":
                read_task.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await read_task
            else:
                with pytest.raises(SandboxError, match="could not set and verify"):
                    await read_task

        sandbox.files.read.assert_not_awaited()
        assert backend.lifecycle_metrics.resume_count == 0
        with pytest.raises(SandboxError, match="is closed"):
            await backend.read_file("/workspace/schedule-spec.yaml")
        assert sandbox.commands.run.await_count == 2
        await backend.close()
        sandbox.kill.assert_awaited_once()

    asyncio.run(exercise())


@pytest.mark.parametrize(
    ("exit_code", "output"),
    [(1, "1000\n1000\n"), (0, "1000\n"), (0, "1000\ninvalid\n"), (0, "1000\nnan\n"), (0, "1000\n1200\n")],
    ids=["nonzero-exit", "missing-readback", "invalid-readback", "nonfinite-readback", "wrong-clock"],
)
def test_simulated_clock_rejects_unverified_setup(exit_code, output):
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.commands.run.return_value = SimpleNamespace(exit_code=exit_code, stdout=output)
        backend = make_backend(sandbox)
        with pytest.raises(SandboxError, match="could not set and verify"):
            await backend.set_simulated_clock(1000.0)
        with pytest.raises(SandboxError, match="is closed"):
            await backend.read_file("/workspace/schedule-spec.yaml")
        sandbox.commands.run.assert_awaited_once()
        sandbox.files.read.assert_not_awaited()
        await backend.close()
        sandbox.kill.assert_awaited_once()

    asyncio.run(exercise())


@pytest.mark.parametrize(
    "timestamp", [float("nan"), float("inf"), float("-inf")], ids=["nan", "positive-inf", "negative-inf"]
)
def test_simulated_clock_rejects_nonfinite_timestamps(timestamp):
    async def exercise():
        sandbox = FakeE2BSandbox()
        backend = make_backend(sandbox)
        with pytest.raises(ValueError, match="must be finite"):
            await backend.set_simulated_clock(timestamp)
        sandbox.commands.run.assert_not_awaited()
        await backend.close()

    asyncio.run(exercise())


@pytest.mark.parametrize("exit_code", [2, 124, 137])
def test_nonzero_command_exit_is_returned_instead_of_raised(exit_code):
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.handle.wait.side_effect = CommandExitException(
            stderr="", stdout=output_report("not found\n"), exit_code=exit_code, error=None
        )
        e2b_backend = make_backend(sandbox)
        result = await e2b_backend.run("rg missing schedule-spec.yaml")
        await e2b_backend.close()
        return result

    result = asyncio.run(exercise())
    assert result.exit_code == exit_code
    assert result.stdout == "not found\n"
    assert result.stderr == ""
    assert not result.timed_out


@pytest.mark.parametrize("cleanup", ["ok", "rejected", "hung", "error"])
def test_command_timeout_preserves_the_sandbox_only_after_confirmed_cleanup(cleanup):
    async def exercise():
        loop_errors = []
        asyncio.get_running_loop().set_exception_handler(lambda _loop, context: loop_errors.append(context))
        sandbox = FakeE2BSandbox()
        stopped = asyncio.Event()

        async def wait():
            await stopped.wait()
            raise CommandExitException(stdout="partial\n", stderr="note\n", exit_code=137, error=None)

        sandbox.handle.stdout = "partial\n"
        sandbox.handle.stderr = "note\n"
        sandbox.handle.wait.side_effect = wait

        async def run(_command, **kwargs):
            if kwargs.get("background"):
                return sandbox.handle
            if "snapshot" in _command:
                return SimpleNamespace(stdout=output_report("partial\nnote\n"), stderr="", exit_code=0)
            if cleanup == "hung":
                await asyncio.Event().wait()
            if cleanup == "error":
                raise SandboxException("cleanup request failed")
            stopped.set()
            return SimpleNamespace(exit_code=0 if cleanup == "ok" else 1)

        sandbox.commands.run.side_effect = run
        backend = make_backend(sandbox, control_request_timeout_seconds=0.05)
        result = await backend.run("sleep 99", timeout_seconds=0.01)
        if cleanup == "ok":
            assert await backend.read_file("/workspace/schedule-spec.yaml") == b"schedule"
            assert backend.lifecycle_state is not E2BSandboxState.CLOSED
            sandbox.kill.assert_not_awaited()
        else:
            assert backend.lifecycle_state is E2BSandboxState.CLOSED
            with pytest.raises(SandboxError, match="is closed"):
                await backend.run("echo late")
            sandbox.kill.assert_awaited_once_with(request_timeout=0.05)
        sandbox.handle.disconnect.assert_awaited_once()
        sandbox.handle.wait.assert_awaited_once()
        assert sandbox.commands.run.await_count == (3 if cleanup == "ok" else 2)  # Snapshot only after cleanup.
        await backend.close()
        await asyncio.sleep(0)
        assert not loop_errors, f"Unexpected event-loop exception: {loop_errors}"
        return result

    result = asyncio.run(exercise())
    assert result.exit_code == COMMAND_TIMEOUT_EXIT_CODE
    assert result.timed_out
    assert result.sandbox_terminated == (cleanup != "ok")
    assert result.stdout == ("partial\nnote\n" if cleanup == "ok" else "")
    assert result.stderr == ""


@pytest.mark.parametrize("report", ["", output_report("partial\n")])
def test_failed_timeout_snapshot_is_an_infrastructure_error(report):
    async def exercise():
        sandbox = FakeE2BSandbox()
        stopped = asyncio.Event()

        async def wait():
            await stopped.wait()
            raise CommandExitException(stdout="", stderr="", exit_code=137, error=None)

        sandbox.handle.wait.side_effect = wait

        async def run(command, **kwargs):
            if kwargs.get("background"):
                return sandbox.handle
            if "snapshot" in command:
                raise CommandExitException(stdout=report, stderr="snapshot failed", exit_code=13, error=None)
            stopped.set()
            return SimpleNamespace(exit_code=0)

        sandbox.commands.run.side_effect = run
        backend = make_backend(sandbox)
        try:
            with pytest.raises(SandboxError, match="could not recover sandbox command output"):
                await backend.run("sleep 99", timeout_seconds=0.001)
            assert backend.lifecycle_state is E2BSandboxState.CLOSED
            sandbox.kill.assert_awaited_once()
        finally:
            await backend.close()

    asyncio.run(exercise())


def timed_out_command_sandbox(snapshot_error: Exception) -> FakeE2BSandbox:
    """Stop a timed-out command group, then fail its output snapshot."""
    sandbox = FakeE2BSandbox()
    stopped = asyncio.Event()

    async def wait():
        await stopped.wait()
        raise CommandExitException(stdout="", stderr="", exit_code=137, error=None)

    sandbox.handle.wait.side_effect = wait

    async def run(command, **kwargs):
        if kwargs.get("background"):
            return sandbox.handle
        if "snapshot" in command:
            raise snapshot_error
        stopped.set()
        return SimpleNamespace(exit_code=0)

    sandbox.commands.run.side_effect = run
    return sandbox


def test_slow_timeout_snapshot_keeps_the_stopped_sandbox():
    async def exercise():
        sandbox = timed_out_command_sandbox(TimeoutError())
        backend = make_backend(sandbox)
        try:
            result = await backend.run("yes", timeout_seconds=0.001)
            assert await backend.read_file("/workspace/schedule-spec.yaml") == b"schedule"
            sandbox.kill.assert_not_awaited()
        finally:
            await backend.close()
        return result

    result = asyncio.run(exercise())
    assert result.exit_code == COMMAND_TIMEOUT_EXIT_CODE
    assert result.timed_out
    assert not result.sandbox_terminated
    assert result.stdout == ""


def test_sdk_timeout_during_the_output_snapshot_discards_the_sandbox():
    async def exercise():
        # The SDK raises this type when the sandbox times out during a request.
        sandbox = timed_out_command_sandbox(TimeoutException("This error is likely due to sandbox timeout."))
        backend = make_backend(sandbox)
        with pytest.raises(SandboxError, match="could not run"):
            await backend.run("yes", timeout_seconds=0.001)
        sandbox.kill.assert_awaited_once()

    asyncio.run(exercise())


@pytest.mark.parametrize("exception", [TimeoutException, TimeoutError])
def test_stream_timeout_is_an_infrastructure_failure_and_does_not_replay_the_command(exception):
    async def exercise():
        sandbox = FakeE2BSandbox()
        sandbox.handle.wait.side_effect = exception("stream connection lost")
        backend = make_backend(sandbox)
        with pytest.raises(SandboxError, match="could not run"):
            await backend.run("sleep 99")
        sandbox.kill.assert_awaited_once()
        sandbox.commands.run.assert_awaited_once()
        sandbox.handle.disconnect.assert_awaited_once()

    asyncio.run(exercise())


def test_close_is_idempotent():
    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await e2b_backend.close()
        await e2b_backend.close()
        await asyncio.sleep(0.02)
        return sandbox

    sandbox = asyncio.run(exercise())
    sandbox.kill.assert_awaited_once_with(request_timeout=2)
    sandbox.pause.assert_not_awaited()


def test_managed_cleanup_cancels_a_terminal_pause_before_it_starts():
    async def exercise() -> FakeE2BSandbox:
        sandbox = FakeE2BSandbox()
        e2b_backend = make_backend(sandbox)
        factory = SimpleNamespace(create=AsyncMock(return_value=e2b_backend))
        async with managed_sandbox(factory):
            await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await asyncio.sleep(0)
        return sandbox

    sandbox = asyncio.run(exercise())
    sandbox.pause.assert_not_awaited()
    sandbox.kill.assert_awaited_once_with(request_timeout=2)


def test_close_waits_for_a_running_operation_before_destroying():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        entered = asyncio.Event()
        release = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def run_command(*_args, **_kwargs):
            entered.set()
            await release.wait()
            return sandbox.handle

        sandbox.commands.run.side_effect = run_command
        e2b_backend = make_backend(sandbox)
        run_task = asyncio.create_task(e2b_backend.run("sleep briefly"))
        await entered.wait()
        close_task = asyncio.create_task(e2b_backend.close())
        await asyncio.sleep(0)
        sandbox.kill.assert_not_awaited()
        release.set()
        await run_task
        await close_task
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.kill.assert_awaited_once_with(request_timeout=2)
    assert e2b_backend.lifecycle_state is E2BSandboxState.CLOSED


def test_close_cancels_an_in_progress_pause_then_kills():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        entered = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def pause(*, keep_memory: bool, request_timeout: float):
            assert keep_memory
            assert request_timeout == 5
            entered.set()
            await asyncio.Event().wait()

        sandbox.pause.side_effect = pause
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await entered.wait()
        assert e2b_backend.lifecycle_state is E2BSandboxState.PAUSING
        close_task = asyncio.create_task(e2b_backend.close())
        await asyncio.wait_for(close_task, timeout=0.5)
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.pause.assert_awaited_once_with(keep_memory=True, request_timeout=5)
    sandbox.kill.assert_awaited_once_with(request_timeout=2)
    assert e2b_backend.lifecycle_state is E2BSandboxState.CLOSED


def test_close_waits_for_an_in_progress_auto_resume_then_destroys():
    async def exercise() -> tuple[FakeE2BSandbox, E2BSandboxBackend]:
        entered = asyncio.Event()
        release = asyncio.Event()
        sandbox = FakeE2BSandbox()

        async def exists(path: str, *, user: str):
            assert path == "/workspace"
            assert user == "user"
            entered.set()
            await release.wait()
            return True

        sandbox.files.exists.side_effect = exists
        e2b_backend = make_backend(sandbox)
        await e2b_backend.write_file("/workspace/schedule-spec.yaml", b"schedule")
        await wait_for_state(e2b_backend, E2BSandboxState.PAUSED)
        read_task = asyncio.create_task(e2b_backend.read_file("/workspace/schedule-spec.yaml"))
        await entered.wait()
        assert e2b_backend.lifecycle_state is E2BSandboxState.RESUMING
        close_task = asyncio.create_task(e2b_backend.close())
        await asyncio.sleep(0)
        sandbox.kill.assert_not_awaited()
        release.set()
        await read_task
        await close_task
        return sandbox, e2b_backend

    sandbox, e2b_backend = asyncio.run(exercise())
    sandbox.files.exists.assert_awaited_once()
    sandbox.connect.assert_not_awaited()
    sandbox.kill.assert_awaited_once_with(request_timeout=2)
    assert e2b_backend.lifecycle_state is E2BSandboxState.CLOSED


def test_cancelled_command_disconnects_its_stream_before_managed_teardown():
    async def exercise():
        sandbox = FakeE2BSandbox()
        entered = asyncio.Event()
        cancelled = asyncio.Event()

        async def wait():
            entered.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        sandbox.handle.wait.side_effect = wait
        backend = make_backend(sandbox)
        async with managed_sandbox(SimpleNamespace(create=AsyncMock(return_value=backend))):
            task = asyncio.create_task(backend.run("sleep 99"))
            await entered.wait()
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert cancelled.is_set()
            sandbox.handle.disconnect.assert_awaited_once()
        sandbox.kill.assert_awaited_once()

    asyncio.run(exercise())


def test_bounded_file_read_stops_and_closes_the_stream():
    class Stream:
        closed = False

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            self.closed = True

        async def __aiter__(self):
            yield b"abc"
            yield b"def"
            raise AssertionError("The oversized read must stop before the next chunk")

    async def exercise():
        sandbox = FakeE2BSandbox()
        stream = Stream()
        sandbox.files.read.return_value = stream
        backend = make_backend(sandbox)
        try:
            with pytest.raises(SandboxFileSizeError, match="read limit"):
                await backend.read_file("/workspace/download.zip", max_bytes=4)
            assert stream.closed
            sandbox.files.read.assert_awaited_once_with("/workspace/download.zip", format="stream", user="user")
        finally:
            await backend.close()

    asyncio.run(exercise())


def test_default_file_read_stops_before_buffering_the_rest(monkeypatch):
    monkeypatch.setattr(e2b_module, "DEFAULT_MAX_FILE_BYTES", 4, raising=False)

    class Stream:
        closed = False

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            self.closed = True

        async def __aiter__(self):
            yield b"1234"
            yield b"5"
            pytest.fail("The default file limit did not stop the stream")

    async def exercise():
        sandbox = FakeE2BSandbox()
        stream = Stream()
        sandbox.files.read.return_value = stream
        backend = make_backend(sandbox)
        try:
            with pytest.raises(SandboxFileSizeError):
                await backend.read_file("/workspace/large.txt")
            assert stream.closed
        finally:
            await backend.close()

    asyncio.run(exercise())


@pytest.mark.parametrize("cleanup", [False, True])
def test_invalid_oversized_command_reports_stop_sdk_streams(monkeypatch, cleanup):
    monkeypatch.setattr(e2b_module, "MAX_COMMAND_REPORT_BYTES", 4)

    async def exercise():
        sandbox = FakeE2BSandbox()
        closed = asyncio.Event()

        async def events():
            try:
                for channel, chunk in (("stdout", "é".encode()), ("stderr", b"123")):
                    yield SimpleNamespace(
                        event=SimpleNamespace(
                            event=Oneof(field="data", value=SimpleNamespace(output=Oneof(field=channel, value=chunk)))
                        )
                    )
                pytest.fail("The SDK kept buffering after the command report transport limit")
            finally:
                closed.set()

        async def run(_command, **kwargs):
            sandbox.handle = AsyncCommandHandle(
                pid=42,
                handle_kill=AsyncMock(),
                events=events(),
                on_stdout=kwargs["on_stdout"],
                on_stderr=kwargs["on_stderr"],
            )
            if kwargs.get("background"):
                return sandbox.handle
            try:
                return await sandbox.handle.wait()
            finally:
                await sandbox.handle.disconnect()

        sandbox.commands.run.side_effect = run
        backend = make_backend(sandbox)
        try:
            if cleanup:
                assert not await backend._stop_command_group(42)
                sandbox.kill.assert_not_awaited()
            else:
                with pytest.raises(SandboxError, match="report.*limit"):
                    await backend.run("generate output")
                sandbox.kill.assert_awaited_once()
            assert closed.is_set()
            assert sandbox.commands.run.await_count == 1
        finally:
            await backend.close()

    asyncio.run(exercise())
