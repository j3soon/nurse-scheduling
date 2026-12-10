"""E2B Cloud implementation of the disposable sandbox contract."""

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

import asyncio
import json
import logging
import math
import os
import secrets
import shlex
import subprocess
import sys
import time
from collections.abc import AsyncGenerator, Awaitable, Callable, Coroutine, Mapping
from contextlib import asynccontextmanager
from dataclasses import replace
from enum import Enum
from pathlib import Path
from typing import Any, TypeVar

from e2b import AsyncSandbox
from e2b.exceptions import (
    AuthenticationException,
    FileNotFoundException,
    InvalidArgumentException,
    NotEnoughSpaceException,
    NotFoundException,
    SandboxException,
    SandboxNotFoundException,
    TemplateException,
)
from e2b.sandbox.commands.command_handle import CommandExitException
from e2b.sandbox.filesystem.filesystem import WriteEntry

from ..config import AiSettings
from ..pi.bash import DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, PreparedBashOutput, prepare_bash_output
from .base import (
    DEFAULT_MAX_FILE_BYTES,
    CommandResult,
    SandboxError,
    SandboxFileNotFoundError,
    SandboxFileSizeError,
    SandboxLifecycleMetrics,
)
from .e2b_cleanup import E2B_REQUEST_TIMEOUT_ERRORS, E2BSandboxCleanupManager
from .e2b_commands import isolated_command, stop_command_group

logger = logging.getLogger("nurse_scheduling.ai.sandbox.e2b")
E2B_USER = "user"
E2B_WORKSPACE = "/workspace"
COMMAND_TIMEOUT_EXIT_CODE = 124
MAX_COMMAND_REPORT_BYTES = 1024 * 1024
CLOCK_COMMAND_TIMEOUT_SECONDS = 10
CLOCK_VERIFICATION_TOLERANCE_SECONDS = 10
COMMAND_OUTPUT_SOURCE = Path(__file__).with_name("command_output.py").read_text(encoding="utf-8")
# E2B pauses the VM when this active timeout expires, and each auto-resume
# restarts it. One hour is the E2B Hobby tier maximum.
ACTIVE_TIMEOUT_SECONDS = 3600
CreateSandbox = Callable[..., Coroutine[Any, Any, AsyncSandbox]]
RequestResult = TypeVar("RequestResult")
NON_RETRYABLE_E2B_ERRORS = (
    AuthenticationException,
    InvalidArgumentException,
    NotEnoughSpaceException,
    NotFoundException,
    TemplateException,
)


def _command_report_limiter() -> Callable[[str], None]:
    output_bytes = 0

    def bound_output(chunk: str) -> None:
        # The SDK retains chunks before invoking callbacks. Stop its stream on
        # the first excess chunk, including output from cleanup commands.
        nonlocal output_bytes
        output_bytes += len(chunk.encode("utf-8"))
        if output_bytes > MAX_COMMAND_REPORT_BYTES:
            raise SandboxError("Sandbox command report exceeds its transport limit.")

    return bound_output


def _output_command(mode: str, path: str, command: str | None = None) -> str:
    arguments = ["python3", "-c", COMMAND_OUTPUT_SOURCE, mode, path]
    if command is not None:
        arguments.append(command)
    return "exec " + shlex.join(arguments)


def _prepare_output_report(report: str) -> PreparedBashOutput:
    try:
        data = json.loads(report)
        tail = data["tail"]
        total_bytes, total_lines, last_line_bytes = (
            data[name] for name in ("total_bytes", "total_lines", "last_line_bytes")
        )
        if not isinstance(tail, str) or len(tail.encode()) > 100 * 1024:
            raise ValueError("Invalid tail")
        if any(type(value) is not int or value < 0 for value in (total_bytes, total_lines, last_line_bytes)):
            raise ValueError("Invalid output counts")
        if total_bytes < len(tail.encode()) or last_line_bytes > total_bytes:
            raise ValueError("Inconsistent output counts")
        prepared = prepare_bash_output(tail)
        truncated = total_bytes > DEFAULT_MAX_BYTES or total_lines > DEFAULT_MAX_LINES
        truncation = replace(
            prepared.truncation,
            total_bytes=total_bytes,
            total_lines=total_lines,
            truncated=truncated,
            truncated_by=(prepared.truncation.truncated_by or ("bytes" if total_bytes > DEFAULT_MAX_BYTES else "lines"))
            if truncated
            else None,
        )
        return PreparedBashOutput(truncation, last_line_bytes)
    except (KeyError, TypeError, ValueError) as exc:
        raise SandboxError("E2B returned an invalid command output report.") from exc


def _is_retryable_e2b_error(error: BaseException) -> bool:
    return isinstance(error, E2B_REQUEST_TIMEOUT_ERRORS) or (
        isinstance(error, SandboxException) and not isinstance(error, NON_RETRYABLE_E2B_ERRORS)
    )


async def _retry_e2b_request(
    operation: Callable[[], Awaitable[RequestResult]],
    *,
    operation_name: str,
    sandbox_id: str,
    max_attempts: int,
    backoff_seconds: float,
) -> RequestResult:
    """Retry replay-safe E2B requests and log each retried failure with its exception."""
    for attempt in range(1, max_attempts + 1):
        try:
            return await operation()
        except asyncio.CancelledError:
            raise
        except Exception as error:
            if not _is_retryable_e2b_error(error) or attempt == max_attempts:
                raise
            delay = backoff_seconds * (2 ** (attempt - 1))
            logger.warning(
                "E2B request failed operation=%s sandbox_id=%s attempt=%s max_attempts=%s "
                "retry_in_seconds=%.3f error_type=%s",
                operation_name,
                sandbox_id,
                attempt,
                max_attempts,
                delay,
                type(error).__name__,
                exc_info=True,
            )
            if delay > 0:
                await asyncio.sleep(delay)
    raise AssertionError("unreachable")


class E2BSandboxState(str, Enum):
    """Serialized application view of one E2B sandbox lifecycle."""

    RUNNING = "running"
    PAUSING = "pausing"
    PAUSE_UNKNOWN = "pause_unknown"
    PAUSED = "paused"
    RESUMING = "resuming"
    CLOSING = "closing"
    CLOSED = "closed"


class E2BSandboxFactory:
    """Create one internet-disabled E2B Cloud sandbox for an agent run."""

    def __init__(
        self,
        *,
        api_key: str,
        template: str,
        run_timeout_seconds: float,
        command_timeout_seconds: float,
        max_attempts: int = 3,
        retry_backoff_seconds: float = 0.5,
        pause_request_timeout_seconds: float = 5.0,
        control_request_timeout_seconds: float = 2.0,
        reaper_interval_seconds: float = 30.0,
        cleanup_manager: E2BSandboxCleanupManager | None = None,
        create_sandbox: CreateSandbox | None = None,
    ) -> None:
        if not api_key:
            raise ValueError("api_key must not be empty")
        if not template:
            raise ValueError("template must not be empty")
        if run_timeout_seconds <= 0:
            raise ValueError("run_timeout_seconds must be positive")
        if command_timeout_seconds <= 0:
            raise ValueError("command_timeout_seconds must be positive")
        if max_attempts <= 0:
            raise ValueError("max_attempts must be positive")
        if retry_backoff_seconds < 0:
            raise ValueError("retry_backoff_seconds must be non-negative")
        if pause_request_timeout_seconds <= 0:
            raise ValueError("pause_request_timeout_seconds must be positive")
        if control_request_timeout_seconds <= 0:
            raise ValueError("control_request_timeout_seconds must be positive")
        if reaper_interval_seconds <= 0:
            raise ValueError("reaper_interval_seconds must be positive")
        self._api_key = api_key
        self._template = template
        self._run_timeout_seconds = run_timeout_seconds
        self._command_timeout_seconds = command_timeout_seconds
        self._max_attempts = max_attempts
        self._retry_backoff_seconds = retry_backoff_seconds
        self._pause_request_timeout_seconds = pause_request_timeout_seconds
        self._control_request_timeout_seconds = control_request_timeout_seconds
        self._cleanup_manager = cleanup_manager or E2BSandboxCleanupManager(
            api_key=api_key,
            request_timeout_seconds=control_request_timeout_seconds,
            retry_backoff_seconds=retry_backoff_seconds,
            reaper_interval_seconds=reaper_interval_seconds,
        )
        self._create_sandbox = create_sandbox or AsyncSandbox.create

    @classmethod
    def from_settings(cls, settings: AiSettings) -> "E2BSandboxFactory":
        """Create a factory from validated application settings."""
        return cls(
            api_key=settings.e2b_api_key,
            template=settings.e2b_template,
            run_timeout_seconds=settings.sandbox_turn_timeout_seconds,
            command_timeout_seconds=settings.sandbox_command_timeout_seconds,
            max_attempts=settings.sandbox_max_attempts,
            retry_backoff_seconds=settings.sandbox_retry_backoff_seconds,
            pause_request_timeout_seconds=settings.sandbox_pause_request_timeout_seconds,
            control_request_timeout_seconds=settings.sandbox_control_request_timeout_seconds,
            reaper_interval_seconds=settings.sandbox_reaper_interval_seconds,
        )

    async def prepare(self) -> None:
        """Publish the configured template before the service accepts work."""
        build_script = Path(__file__).resolve().parents[4] / "docker/e2b/build_template.py"
        build_env = {**os.environ, "E2B_API_KEY": self._api_key, "E2B_TEMPLATE": self._template}
        await asyncio.to_thread(subprocess.run, [sys.executable, str(build_script)], check=True, env=build_env)

    async def start_cleanup(self) -> None:
        """Start startup and periodic stale-sandbox reconciliation."""
        await self._cleanup_manager.start()

    async def stop_cleanup(self) -> None:
        """Stop this process's cleanup worker."""
        await self._cleanup_manager.stop()

    async def create(self, *, envs: dict[str, str] | None = None) -> "E2BSandboxBackend":
        started = time.perf_counter()
        creation = asyncio.create_task(
            self._create_sandbox(
                template=self._template,
                envs=envs,
                timeout=ACTIVE_TIMEOUT_SECONDS,
                secure=True,
                allow_internet_access=False,
                metadata=self._cleanup_manager.metadata_for_run(self._run_timeout_seconds),
                lifecycle={
                    # Retain memory because filesystem-only snapshots cold-boot on resume.
                    "on_timeout": {"action": "pause", "keep_memory": True},
                    "auto_resume": True,
                },
                api_key=self._api_key,
            )
        )
        try:
            sandbox = await asyncio.shield(creation)
        except asyncio.CancelledError:
            await self._destroy_after_cancelled_creation(creation)
            raise
        except Exception as exc:
            raise SandboxError("E2B could not create a sandbox.") from exc
        backend = E2BSandboxBackend(
            sandbox,
            command_timeout_seconds=self._command_timeout_seconds,
            max_attempts=self._max_attempts,
            retry_backoff_seconds=self._retry_backoff_seconds,
            pause_request_timeout_seconds=self._pause_request_timeout_seconds,
            control_request_timeout_seconds=self._control_request_timeout_seconds,
            defer_cleanup=self._cleanup_manager.defer,
            confirm_cleanup=self._cleanup_manager.confirm,
        )
        logger.info(
            "sandbox created sandbox_id=%s provider=e2b latency_seconds=%.3f",
            backend.sandbox_id,
            time.perf_counter() - started,
        )
        return backend

    async def _destroy_after_cancelled_creation(self, creation: asyncio.Task[AsyncSandbox]) -> None:
        """Finish an in-flight create request so its sandbox can be killed."""
        try:
            sandbox = await asyncio.shield(creation)
        except BaseException:
            logger.exception("cancelled sandbox creation did not return a sandbox")
            return
        try:
            await asyncio.shield(
                _retry_e2b_request(
                    lambda: sandbox.kill(request_timeout=self._control_request_timeout_seconds),
                    operation_name="kill_after_cancelled_create",
                    sandbox_id=str(sandbox.sandbox_id),
                    max_attempts=self._max_attempts,
                    backoff_seconds=self._retry_backoff_seconds,
                )
            )
        except BaseException:
            self._cleanup_manager.defer(str(sandbox.sandbox_id))
            logger.exception(
                "sandbox cleanup failed after creation cancellation sandbox_id=%s",
                sandbox.sandbox_id,
            )
        else:
            logger.info(
                "sandbox destroyed after creation cancellation sandbox_id=%s provider=e2b",
                sandbox.sandbox_id,
            )


class E2BSandboxBackend:
    """Expose raw E2B file, command, and lifecycle operations."""

    def __init__(
        self,
        sandbox: Any,
        *,
        command_timeout_seconds: float,
        max_attempts: int = 3,
        retry_backoff_seconds: float = 0.5,
        pause_request_timeout_seconds: float = 5.0,
        control_request_timeout_seconds: float = 2.0,
        defer_cleanup: Callable[[str], None] | None = None,
        confirm_cleanup: Callable[[str], None] | None = None,
    ) -> None:
        if command_timeout_seconds <= 0:
            raise ValueError("command_timeout_seconds must be positive")
        if max_attempts <= 0:
            raise ValueError("max_attempts must be positive")
        if retry_backoff_seconds < 0:
            raise ValueError("retry_backoff_seconds must be non-negative")
        if pause_request_timeout_seconds <= 0:
            raise ValueError("pause_request_timeout_seconds must be positive")
        if control_request_timeout_seconds <= 0:
            raise ValueError("control_request_timeout_seconds must be positive")
        self._sandbox = sandbox
        self._command_timeout_seconds = command_timeout_seconds
        self._max_attempts = max_attempts
        self._retry_backoff_seconds = retry_backoff_seconds
        self._pause_request_timeout_seconds = pause_request_timeout_seconds
        self._control_request_timeout_seconds = control_request_timeout_seconds
        self._defer_cleanup = defer_cleanup
        self._confirm_cleanup = confirm_cleanup
        self._simulated_clock: tuple[float, float] | None = None
        self._state = E2BSandboxState.RUNNING
        self._close_started = False
        self._lifecycle_lock = asyncio.Lock()
        self._operation_condition = asyncio.Condition(self._lifecycle_lock)
        self._active_operations = 0
        self._mutation_active = False
        self._waiting_mutations = 0
        self._execution_started_at: float | None = None
        self._pause_task: asyncio.Task[None] | None = None
        self._activity_cancelled_pause_task: asyncio.Task[None] | None = None
        self._activity_batch_depth = 0
        self._paused_at: float | None = None
        self._commands = 0
        self._created_at = time.perf_counter()
        self._execution_seconds = 0.0
        self._pause_count = 0
        self._pause_cancel_count = 0
        self._pause_transition_seconds = 0.0
        self._resume_count = 0
        self._resume_wait_seconds = 0.0
        self._max_resume_wait_seconds = 0.0
        self._suspended_seconds = 0.0
        self._teardown_seconds = 0.0

    @property
    def sandbox_id(self) -> str:
        return str(self._sandbox.sandbox_id)

    @property
    def lifecycle_state(self) -> E2BSandboxState:
        """Expose the current transition state for telemetry and tests."""
        return self._state

    @property
    def lifecycle_metrics(self) -> SandboxLifecycleMetrics:
        """Snapshot provider lifecycle costs without expanding SandboxBackend."""
        execution_seconds = self._execution_seconds
        if self._execution_started_at is not None:
            execution_seconds += time.perf_counter() - self._execution_started_at
        suspended_seconds = self._suspended_seconds
        if self._paused_at is not None:
            suspended_seconds += time.perf_counter() - self._paused_at
        return SandboxLifecycleMetrics(
            execution_seconds=execution_seconds,
            pause_count=self._pause_count,
            pause_cancel_count=self._pause_cancel_count,
            pause_transition_seconds=self._pause_transition_seconds,
            resume_count=self._resume_count,
            resume_wait_seconds=self._resume_wait_seconds,
            max_resume_wait_seconds=self._max_resume_wait_seconds,
            suspended_seconds=suspended_seconds,
            teardown_seconds=self._teardown_seconds,
        )

    @asynccontextmanager
    async def activity_batch(self) -> AsyncGenerator[None, None]:
        """Keep the sandbox warm until a related batch of operations finishes."""
        self._cancel_pending_pause(for_activity=True)
        async with self._lifecycle_lock:
            self._cancel_pending_pause_locked()
            self._ensure_open()
            await self._resume_locked()
            self._activity_batch_depth += 1
        try:
            yield
        finally:
            async with self._lifecycle_lock:
                self._activity_batch_depth -= 1
                if (
                    self._activity_batch_depth == 0
                    and self._active_operations == 0
                    and self._state not in {E2BSandboxState.CLOSING, E2BSandboxState.CLOSED}
                ):
                    self._schedule_pause_locked()

    async def set_simulated_clock(self, timestamp: float) -> None:
        """Set a test clock that advances with host monotonic time."""
        if not math.isfinite(timestamp):
            raise ValueError("The simulated clock timestamp must be finite.")
        async with self._active_operation():
            started = time.monotonic()
            await self._write_simulated_clock(timestamp)
            self._simulated_clock = (timestamp, started)

    async def _write_simulated_clock(self, timestamp: float) -> None:
        # Use the SDK directly because resume holds the lifecycle lock.
        try:
            async with asyncio.timeout(CLOCK_COMMAND_TIMEOUT_SECONDS):
                result = await self._sandbox.commands.run(
                    f"sudo -n date --set=@{timestamp:.6f} +%s && date +%s",
                    user=E2B_USER,
                    timeout=CLOCK_COMMAND_TIMEOUT_SECONDS,
                    request_timeout=self._control_request_timeout_seconds,
                )
            readings = result.stdout.splitlines()
            if (
                result.exit_code != 0
                or len(readings) != 2
                or not all(abs(float(value) - timestamp) <= CLOCK_VERIFICATION_TOLERANCE_SECONDS for value in readings)
            ):
                raise ValueError("The guest clock did not report the simulated time.")
        except asyncio.CancelledError:
            self._close_started = True
            raise
        except Exception as exc:
            # A lost acknowledgement can leave the clock command in flight. Discard
            # the sandbox so the testcase runner can retry with a fresh one.
            self._close_started = True
            raise SandboxError("E2B could not set and verify the simulated sandbox clock.") from exc

    async def write_file(self, path: str, content: str | bytes) -> None:
        async with self._active_operation():
            try:
                await self._request_with_retry(
                    "write_file",
                    lambda: self._sandbox.files.write(path, content, user=E2B_USER),
                )
            except Exception as exc:
                raise SandboxError(f"E2B could not write sandbox file: {path}") from exc

    async def write_files(self, files: Mapping[str, str | bytes]) -> None:
        """Upload a whole file set in one provider request.

        Run hydration writes roughly twenty files, and a per-file request would pay a
        round trip each while holding the exclusive mutation slot.
        """
        if not files:
            return
        entries = [WriteEntry(path=path, data=content) for path, content in files.items()]
        async with self._active_operation():
            try:
                await self._request_with_retry(
                    "write_files",
                    lambda: self._sandbox.files.write_files(entries, user=E2B_USER),
                )
            except Exception as exc:
                raise SandboxError(f"E2B could not write {len(entries)} sandbox files") from exc

    async def read_file(self, path: str, *, max_bytes: int | None = None) -> bytes:
        max_bytes = DEFAULT_MAX_FILE_BYTES if max_bytes is None else max_bytes
        if max_bytes <= 0:
            raise ValueError("max_bytes must be positive")
        async with self._active_operation(read_only=True):
            try:
                content = bytearray()
                stream_reader = await self._request_with_retry(
                    "read_file", lambda: self._sandbox.files.read(path, format="stream", user=E2B_USER)
                )
                async with stream_reader as stream:
                    async for chunk in stream:
                        if len(content) + len(chunk) > max_bytes:
                            raise SandboxFileSizeError(f"The sandbox file exceeds the {max_bytes}-byte read limit.")
                        content.extend(chunk)
            except FileNotFoundException as exc:
                raise SandboxFileNotFoundError(f"Sandbox file not found: {path}") from exc
            except SandboxError:
                raise
            except Exception as exc:
                raise SandboxError(f"E2B could not read sandbox file: {path}") from exc
        return bytes(content)

    async def run(self, command: str, *, timeout_seconds: float | None = None) -> CommandResult:
        timeout = timeout_seconds if timeout_seconds is not None else self._command_timeout_seconds
        if timeout <= 0:
            raise ValueError("timeout_seconds must be positive")

        bound_output = _command_report_limiter()
        output_path = f"/tmp/pi-bash-{secrets.token_hex(8)}.log"

        async with self._active_operation():
            self._commands += 1
            started = time.perf_counter()
            handle = None
            waiting = None
            try:
                handle = await self._sandbox.commands.run(
                    isolated_command(_output_command("run", output_path, command)),
                    background=True,
                    user=E2B_USER,
                    cwd=E2B_WORKSPACE,
                    timeout=0,
                    request_timeout=self._control_request_timeout_seconds,
                    on_stdout=bound_output,
                    on_stderr=bound_output,
                )
                waiting = asyncio.create_task(handle.wait())
                # wait() keeps ownership of the task without shield's detached-exception
                # logging when the deadline expires and SIGKILL produces a nonzero exit.
                completed, _ = await asyncio.wait({waiting}, timeout=timeout)
                if completed:
                    result = waiting.result()
                else:
                    cleaned = await self._stop_command_group(handle.pid)
                    if cleaned:
                        # Let the stream drain after SIGKILL, but never wait indefinitely.
                        try:
                            drained, _ = await asyncio.wait({waiting}, timeout=self._control_request_timeout_seconds)
                            if not drained:
                                raise TimeoutError("Command stream did not drain after cleanup")
                            waiting.result()
                        except CommandExitException:
                            pass
                        except Exception:
                            logger.warning(
                                "sandbox command stream did not drain sandbox_id=%s", self.sandbox_id, exc_info=True
                            )
                    else:
                        async with self._lifecycle_lock:
                            await self._destroy_locked()
                    duration = time.perf_counter() - started
                    logger.warning(
                        "sandbox command timed out sandbox_id=%s command_number=%s duration_seconds=%.3f recovered=%s",
                        self.sandbox_id,
                        self._commands,
                        duration,
                        cleaned,
                    )
                    if not cleaned:
                        return CommandResult(
                            "",
                            "",
                            COMMAND_TIMEOUT_EXIT_CODE,
                            duration_seconds=duration,
                            timed_out=True,
                            sandbox_terminated=True,
                        )
                    try:
                        async with asyncio.timeout(self._control_request_timeout_seconds):
                            partial = await self._sandbox.commands.run(
                                _output_command("snapshot", output_path),
                                user=E2B_USER,
                                cwd=E2B_WORKSPACE,
                                timeout=self._control_request_timeout_seconds,
                                request_timeout=self._control_request_timeout_seconds,
                                on_stdout=_command_report_limiter(),
                                on_stderr=_command_report_limiter(),
                            )
                    except CommandExitException as exc:
                        raise SandboxError("E2B could not recover sandbox command output.") from exc
                    except TimeoutError:
                        # A large log can outlast this deadline, which expires before the SDK's own.
                        # The command group already stopped. An SDK timeout can mean that the sandbox ended.
                        return CommandResult(
                            "", "", COMMAND_TIMEOUT_EXIT_CODE, duration_seconds=duration, timed_out=True
                        )
                    prepared = _prepare_output_report(partial.stdout)
                    return CommandResult(
                        prepared.truncation.content,
                        "",
                        COMMAND_TIMEOUT_EXIT_CODE,
                        duration_seconds=duration,
                        timed_out=True,
                        prepared_output=prepared,
                        full_output_path=output_path if prepared.truncation.truncated else None,
                    )
            except CommandExitException as exc:
                result = exc
            except Exception as exc:
                # A lost start/stream acknowledgement leaves command execution uncertain.
                async with self._lifecycle_lock:
                    await self._destroy_locked()
                if isinstance(exc, SandboxError):
                    raise
                raise SandboxError("E2B could not run the sandbox command.") from exc
            finally:
                if waiting is not None:
                    waiting.cancel()
                    await asyncio.gather(waiting, return_exceptions=True)
                if handle is not None:
                    try:
                        async with asyncio.timeout(self._control_request_timeout_seconds):
                            await handle.disconnect()
                    except Exception:
                        logger.warning(
                            "sandbox command stream disconnect failed sandbox_id=%s", self.sandbox_id, exc_info=True
                        )

            duration = time.perf_counter() - started
            prepared = _prepare_output_report(result.stdout)
            logger.info(
                "sandbox command finished sandbox_id=%s command_number=%s exit_code=%s duration_seconds=%.3f",
                self.sandbox_id,
                self._commands,
                result.exit_code,
                duration,
            )
            return CommandResult(
                stdout=prepared.truncation.content,
                stderr="",
                exit_code=result.exit_code,
                duration_seconds=duration,
                prepared_output=prepared,
                full_output_path=output_path if prepared.truncation.truncated else None,
            )

    async def _stop_command_group(self, pid: int) -> bool:
        """Bound cleanup independently of execution and never replay the user command."""
        bound_output = _command_report_limiter()
        try:
            async with asyncio.timeout(self._control_request_timeout_seconds):
                result = await self._sandbox.commands.run(
                    stop_command_group(pid),
                    user=E2B_USER,
                    cwd=E2B_WORKSPACE,
                    timeout=self._control_request_timeout_seconds,
                    request_timeout=self._control_request_timeout_seconds,
                    on_stdout=bound_output,
                    on_stderr=bound_output,
                )
            return result.exit_code == 0
        except Exception:
            logger.warning("sandbox command group cleanup unconfirmed sandbox_id=%s", self.sandbox_id, exc_info=True)
            return False

    async def close(self) -> None:
        if self._state is E2BSandboxState.CLOSED:
            return
        self._close_started = True
        self._cancel_pending_pause()
        try:
            async with self._operation_condition:
                self._operation_condition.notify_all()
                await self._operation_condition.wait_for(lambda: self._active_operations == 0)
                if self._state is E2BSandboxState.CLOSED:
                    return
                if not await self._destroy_locked():
                    raise SandboxError(f"E2B could not destroy sandbox {self.sandbox_id}.")
                if self._confirm_cleanup is not None:
                    self._confirm_cleanup(self.sandbox_id)
        except BaseException:
            if self._defer_cleanup is not None:
                self._defer_cleanup(self.sandbox_id)
            raise

    @asynccontextmanager
    async def _active_operation(self, *, read_only: bool = False) -> AsyncGenerator[None, None]:
        """Coordinate one operation with exclusive mutations and lifecycle transitions."""
        self._cancel_pending_pause(for_activity=True)
        async with self._operation_condition:
            if read_only:
                await self._operation_condition.wait_for(
                    lambda: self._close_started or (not self._mutation_active and self._waiting_mutations == 0)
                )
            else:
                self._waiting_mutations += 1
                try:
                    await self._operation_condition.wait_for(
                        lambda: self._close_started or (self._active_operations == 0 and not self._mutation_active)
                    )
                finally:
                    self._waiting_mutations -= 1
                    self._operation_condition.notify_all()
            self._cancel_pending_pause_locked()
            self._ensure_open()
            await self._resume_locked()
            if not read_only:
                self._mutation_active = True
            if self._active_operations == 0:
                self._execution_started_at = time.perf_counter()
            self._active_operations += 1
        try:
            yield
        finally:
            async with self._operation_condition:
                self._active_operations -= 1
                if not read_only:
                    self._mutation_active = False
                if self._active_operations == 0:
                    if self._execution_started_at is not None:
                        self._execution_seconds += time.perf_counter() - self._execution_started_at
                        self._execution_started_at = None
                    self._operation_condition.notify_all()
                if (
                    self._active_operations == 0
                    and self._waiting_mutations == 0
                    and self._activity_batch_depth == 0
                    and self._state not in {E2BSandboxState.CLOSING, E2BSandboxState.CLOSED}
                ):
                    self._schedule_pause_locked()

    def _schedule_pause_locked(self) -> None:
        if (
            self._close_started
            or self._active_operations > 0
            or self._waiting_mutations > 0
            or self._state is not E2BSandboxState.RUNNING
        ):
            return
        self._cancel_pending_pause_locked()
        self._pause_task = asyncio.create_task(self._pause_when_idle())

    async def _pause_when_idle(self) -> None:
        """Explicitly warm-pause unless another operation arrives first."""
        current_task = asyncio.current_task()
        try:
            # Cleanup runs in a separate cancellation-shielded task. Yield once so
            # it can mark the sandbox as closing and cancel this terminal pause
            # before the request reaches E2B.
            await asyncio.sleep(0)
            async with self._lifecycle_lock:
                if (
                    self._close_started
                    or self._active_operations > 0
                    or self._state is not E2BSandboxState.RUNNING
                    or self._pause_task is not current_task
                ):
                    return
                self._state = E2BSandboxState.PAUSING
                # Reconcile an unconfirmed pause before exposing a dated guest again.
                unconfirmed_state = (
                    E2BSandboxState.PAUSE_UNKNOWN if self._simulated_clock is not None else E2BSandboxState.RUNNING
                )
                started = time.perf_counter()
                try:
                    async with asyncio.timeout(self._pause_request_timeout_seconds):
                        await self._sandbox.pause(
                            keep_memory=True,
                            request_timeout=self._pause_request_timeout_seconds,
                        )
                except asyncio.CancelledError:
                    self._state = unconfirmed_state
                    raise
                except E2B_REQUEST_TIMEOUT_ERRORS:
                    self._pause_transition_seconds += time.perf_counter() - started
                    # The control plane may have accepted pause even though its
                    # response missed our deadline. Probe auto-resume before the
                    # next operation instead of treating the sandbox as running.
                    self._state = E2BSandboxState.PAUSE_UNKNOWN
                    logger.warning(
                        "sandbox pause timed out sandbox_id=%s timeout_seconds=%.3f outcome=unknown",
                        self.sandbox_id,
                        self._pause_request_timeout_seconds,
                    )
                    return
                except Exception:
                    self._state = unconfirmed_state
                    logger.exception("sandbox pause failed sandbox_id=%s", self.sandbox_id)
                    return
                now = time.perf_counter()
                latency = now - started
                self._pause_count += 1
                self._pause_transition_seconds += latency
                self._paused_at = now
                self._state = E2BSandboxState.PAUSED
                logger.info(
                    "sandbox paused sandbox_id=%s pause_count=%s pause_transition_seconds=%.3f",
                    self.sandbox_id,
                    self._pause_count,
                    latency,
                )
        finally:
            if self._activity_cancelled_pause_task is current_task:
                self._activity_cancelled_pause_task = None
            if self._pause_task is current_task:
                self._pause_task = None

    async def _resume_locked(self) -> None:
        previous_state = self._state
        if previous_state not in {E2BSandboxState.PAUSED, E2BSandboxState.PAUSE_UNKNOWN}:
            return
        self._state = E2BSandboxState.RESUMING
        started = time.perf_counter()
        try:
            # This filesystem request exercises E2B auto-resume without an explicit connect call.
            async def resume_probe() -> bool:
                async with asyncio.timeout(self._control_request_timeout_seconds):
                    return await self._sandbox.files.exists(E2B_WORKSPACE, user=E2B_USER)

            await self._request_with_retry(
                "resume",
                resume_probe,
            )
        except asyncio.CancelledError:
            self._state = previous_state
            raise
        except Exception as exc:
            self._state = previous_state
            raise SandboxError(f"E2B could not resume sandbox {self.sandbox_id}.") from exc

        if self._simulated_clock is not None:
            timestamp, clock_started = self._simulated_clock
            try:
                await self._write_simulated_clock(timestamp + (time.monotonic() - clock_started))
            except BaseException:
                self._state = previous_state
                raise

        now = time.perf_counter()
        latency = now - started
        self._resume_count += 1
        self._resume_wait_seconds += latency
        self._max_resume_wait_seconds = max(self._max_resume_wait_seconds, latency)
        if self._paused_at is not None:
            self._suspended_seconds += started - self._paused_at
            self._paused_at = None
        self._state = E2BSandboxState.RUNNING
        logger.info(
            "sandbox resumed sandbox_id=%s resume_count=%s resume_wait_seconds=%.3f suspended_seconds=%.3f",
            self.sandbox_id,
            self._resume_count,
            latency,
            self._suspended_seconds,
        )

    async def _destroy_locked(self) -> bool:
        self._close_started = True
        self._cancel_pending_pause_locked()
        previous_state = self._state
        self._state = E2BSandboxState.CLOSING
        started = time.perf_counter()
        try:
            await self._request_with_retry(
                "kill",
                lambda: self._sandbox.kill(request_timeout=self._control_request_timeout_seconds),
            )
        except SandboxNotFoundException:
            pass
        except Exception:
            self._state = previous_state
            logger.exception("sandbox cleanup failed sandbox_id=%s", self.sandbox_id)
            return False

        now = time.perf_counter()
        teardown_seconds = now - started
        self._teardown_seconds += teardown_seconds
        if self._paused_at is not None:
            self._suspended_seconds += started - self._paused_at
            self._paused_at = None
        self._state = E2BSandboxState.CLOSED
        logger.info(
            "sandbox destroyed sandbox_id=%s provider=e2b commands=%s pause_count=%s pause_cancel_count=%s "
            "pause_transition_seconds=%.3f resume_wait_seconds=%.3f suspended_seconds=%.3f "
            "teardown_seconds=%.3f lifetime_seconds=%.3f",
            self.sandbox_id,
            self._commands,
            self._pause_count,
            self._pause_cancel_count,
            self._pause_transition_seconds,
            self._resume_wait_seconds,
            self._suspended_seconds,
            teardown_seconds,
            now - self._created_at,
        )
        return True

    async def _request_with_retry(
        self,
        operation_name: str,
        operation: Callable[[], Awaitable[RequestResult]],
    ) -> RequestResult:
        return await _retry_e2b_request(
            operation,
            operation_name=operation_name,
            sandbox_id=self.sandbox_id,
            max_attempts=self._max_attempts,
            backoff_seconds=self._retry_backoff_seconds,
        )

    def _cancel_pending_pause(self, *, for_activity: bool = False) -> None:
        task = self._pause_task
        if (
            for_activity
            and self._state is E2BSandboxState.PAUSING
            and task is not None
            and not task.done()
            and task is not self._activity_cancelled_pause_task
        ):
            self._activity_cancelled_pause_task = task
            self._pause_cancel_count += 1
            logger.info(
                "sandbox pause cancelled by activity sandbox_id=%s pause_cancel_count=%s",
                self.sandbox_id,
                self._pause_cancel_count,
            )
        self._cancel_pending_pause_locked()

    def _cancel_pending_pause_locked(self) -> None:
        task = self._pause_task
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()
        self._pause_task = None

    def _ensure_open(self) -> None:
        if self._close_started or self._state in {E2BSandboxState.CLOSING, E2BSandboxState.CLOSED}:
            raise SandboxError(f"E2B sandbox {self.sandbox_id} is closed")
