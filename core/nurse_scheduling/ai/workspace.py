"""Lazy sandbox allocation, hydration, candidate review, and file retention."""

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

# This file is mostly AI generated.

import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import AsyncGenerator, Awaitable, Callable, Mapping, Sequence
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass, replace
from pathlib import Path

from .agent_types import AgentToolOutcome
from .candidate import REQUIRED_RULE_NOTICE, SCHEDULE_SPEC_FILENAME, review_schedule_spec_candidate
from .config import MAX_DOWNLOAD_BYTES, MAX_HISTORY_CHARS, AiSettings
from .optimizer import WORKSPACE_OPTIMIZER_RESULT
from .result_context import build_result_context
from .sandbox import (
    CommandResult,
    SandboxBackend,
    SandboxError,
    SandboxFactory,
    SandboxFileNotFoundError,
    SandboxFileSizeError,
    SandboxLifecycleMetrics,
    managed_sandbox,
)
from .schema import (
    SCHEMA_REFERENCE_FILES,
    TAIWAN_HOLIDAYS_SOURCE,
    load_schedule_spec_example,
    load_schedule_spec_reference,
    load_taiwan_holidays_reference,
    load_user_guide_references,
)
from .system_prompt import compose_system_prompt

logger = logging.getLogger("nurse_scheduling.ai.sandbox_agent")
WORKSPACE_SCHEDULE_SPEC = f"/workspace/{SCHEDULE_SPEC_FILENAME}"
WORKSPACE_LAST_ACCEPTED_SPEC = "/workspace/last-accepted-schedule-spec.yaml"
WORKSPACE_ATTACHMENTS = "/workspace/attachments"
WORKSPACE_ANALYSIS = "/workspace/analysis.md"
MAX_ANALYSIS_BYTES = 64 * 1024
REFERENCE_SCHEMAS = {group: f"/reference/{path.name}" for group, path in SCHEMA_REFERENCE_FILES.items()}
REFERENCE_SCHEMAS["taiwan-holidays"] = f"/reference/{TAIWAN_HOLIDAYS_SOURCE.name}"
REFERENCE_USER_GUIDE = "/reference/user-guide"
REFERENCE_SCHEDULE_EXAMPLE = "/reference/examples/large-ward-with-87-people-2025-11.yaml"
ATTACHMENT_TOOL_DIRECTORY = Path(__file__).with_name("attachment_tools")
INSPECTION_HELPERS = {
    "build_taiwan_holiday_groups.py": "Read-only Taiwan WORKDAY/FREEDAY group generation from the bundled calendar, including official holidays and makeup workdays. Preserves custom groups. Defaults to current Schedule Spec. --start/--end override the range. Rejects unsupported dates.",
    "inspect_request_tiers.py": "Current YAML inventory of all nonzero shift-request weight tiers, with entry and expanded target counts. --max-tiers bounds returned tiers.",
    "inspect_shift_requests.py": "Current YAML nonzero shift-request counts and resolved selectors. Repeat --weight, --person or --date to filter. --max-requests 0 returns counts only.",
    "inspect_xlsx.py": "XLSX sheets, cells, formulas and saved caches. Use --overview for sheet names, visibility and reported sizes. Use --comments --range Sheet!A1:H20 for stored legacy comments, including blank cells, source parts and truncation, without scanning worksheet cells. Use --styles for stored formatting. Use --summary --range A1:B10 for typed value frequencies and optional --axis row|column counts. With --styles, summaries separate values by style. Reports blanks and truncation without recalculating formulas.",
    "inspect_pdf.py": "PDF page text and rendered page images. Use --find TEXT for bounded literal search with matching page numbers and excerpts. Reports search truncation and pages without text. No OCR.",
    "inspect_optimizer_result.py": "Optimizer assignments, signed request counts and available staffing/succession audits using compiled Schedule Spec context. Use --statistics for shift totals, longest work/OFF run distributions and per-person counts over all scheduled dates. --summary-only omits person rows. --include-history uses only matching source history. Statistics are not a policy audit.",
}
REFERENCE_ATTACHMENT_TOOLS = {
    f"/reference/tools/{name}": ATTACHMENT_TOOL_DIRECTORY / name for name in INSPECTION_HELPERS
}
WORKSPACE_SOURCE_CONTEXT = "/workspace/schedule-context.json"
WORKSPACE_RESULT_CONTEXT = "/workspace/optimizer-results/schedule-context.json"


def inspection_helper_catalog() -> str:
    """Advertise only the inspection scripts hydrated by this server."""
    return (
        "# Inspection helpers\n\n"
        + "\n".join(
            f"- `/reference/tools/{name}`: {description} Run with `--help` for usage."
            for name, description in INSPECTION_HELPERS.items()
        )
        + "\n\nThe result reader uses Original Assignments when present. For other workbooks, it looks for a roster with person IDs and date headers.\n"
        + "\nAssignment query: `python /reference/tools/inspect_optimizer_result.py --source-sha256 <completion hash> --person <exact ID> --date <YYYY-MM-DD>`. Person and date filters are repeatable. Omitted filters select the full dimension, with bounded output.\n"
    )


SANDBOX_SYSTEM_PROMPT = compose_system_prompt()


@dataclass(frozen=True)
class AgentAnalysis:
    """Bounded untrusted notes tied to the inputs that were analyzed."""

    source_sha256: str
    content: bytes


@dataclass(frozen=True)
class AgentDownload:
    """One validated ZIP captured before sandbox cleanup."""

    content: bytes


class SandboxDownloadError(SandboxError):
    """The generated ZIP could not be captured safely."""


class SandboxAttachmentUnavailableError(SandboxError):
    """A retained attachment could not be loaded into the sandbox."""


class SandboxDownloadValidationError(SandboxDownloadError):
    """The assistant generated a ZIP that violates the download contract."""


class SandboxCandidateError(SandboxError):
    """The final untrusted Schedule Spec failed trusted server-side review."""

    def __init__(self, message: str, *, user_message: str | None = None) -> None:
        super().__init__(message)
        self.user_message = user_message


class SandboxCommandTimeoutError(SandboxError):
    """A command timeout terminated the sandbox and the remaining turn."""


class SandboxTurnTimeoutError(SandboxError):
    """The complete disposable agent turn exceeded its deadline."""


@dataclass(frozen=True)
class AgentScheduleSpecChange:
    """A server-validated working copy safe to preview in the UI."""

    schedule_spec_yaml: str


@dataclass(frozen=True)
class SandboxAttachment:
    """One bounded untrusted file copied into a disposable sandbox."""

    filename: str
    media_type: str
    data: bytes | None
    id: str = ""
    # Includes the source filename and media type, before retention renames duplicate filenames.
    request_sha256: str | None = None
    size_bytes: int = 0

    @property
    def byte_count(self) -> int:
        """Return the source size without loading persisted bytes."""
        return len(self.data) if self.data is not None else self.size_bytes

    def reference(self) -> "SandboxAttachment":
        """Keep metadata and the source size without retaining file contents."""
        return replace(self, data=None, size_bytes=self.byte_count)


AttachmentLoader = Callable[[SandboxAttachment], Awaitable[bytes]]


def analysis_source_sha256(schedule_spec_yaml: str, attachments: Sequence[SandboxAttachment]) -> str:
    """Identify the exact Schedule Spec and upload files for reusable analysis."""
    # A session rejects a retained upload ID with different bytes, so its path identifies
    # the file even when a run snapshot holds only the persisted reference.
    sources = [
        (
            attachment_path(item, index),
            item.media_type,
            item.byte_count if item.id else hashlib.sha256(item.data or b"").hexdigest(),
        )
        for index, item in enumerate(attachments, start=1)
    ]
    return hashlib.sha256(json.dumps([schedule_spec_yaml, sources], ensure_ascii=False).encode()).hexdigest()


@dataclass(frozen=True)
class WorkspaceLimits:
    """Trusted orchestration and AI-context limits for one sandbox run."""

    max_schedule_bytes: int
    turn_timeout_seconds: float
    cleanup_timeout_seconds: float
    bash_command_timeout_seconds: float
    max_tool_rounds: int
    max_tool_calls: int
    max_parallel_tools: int = 16
    optimizer_default_timeout_seconds: int = 300
    max_download_bytes: int = MAX_DOWNLOAD_BYTES
    history_limit: int = MAX_HISTORY_CHARS
    compaction_reserve_tokens: int = 16384
    compaction_keep_recent_tokens: int = 20000

    @classmethod
    def from_settings(cls, settings: AiSettings) -> "WorkspaceLimits":
        """Collect sandbox-turn limits from validated application settings."""
        return cls(
            max_schedule_bytes=settings.max_schedule_bytes,
            max_download_bytes=settings.max_download_bytes,
            compaction_reserve_tokens=settings.compaction_reserve_tokens,
            compaction_keep_recent_tokens=settings.compaction_keep_recent_tokens,
            history_limit=settings.max_history_chars,
            turn_timeout_seconds=settings.sandbox_turn_timeout_seconds,
            cleanup_timeout_seconds=settings.sandbox_cleanup_timeout_seconds,
            bash_command_timeout_seconds=settings.sandbox_command_timeout_seconds,
            max_tool_rounds=settings.agent_max_tool_rounds,
            max_tool_calls=settings.agent_max_tool_calls,
            max_parallel_tools=settings.agent_max_parallel_tools,
            optimizer_default_timeout_seconds=settings.optimizer_default_timeout_seconds,
        )


@dataclass
class WorkspaceMetrics:
    """Measured lifecycle and operation time for one disposable sandbox."""

    provisioning_seconds: float = 0.0
    execution_seconds: float = 0.0
    pause_transition_seconds: float = 0.0
    warm_waiting_seconds: float = 0.0
    suspended_seconds: float = 0.0
    resume_wait_seconds: float = 0.0
    max_resume_wait_seconds: float = 0.0
    teardown_seconds: float = 0.0
    lifetime_seconds: float = 0.0
    pause_count: int = 0
    pause_cancel_count: int = 0
    resume_count: int = 0


@asynccontextmanager
async def _measured_sandbox_run(
    factory: SandboxFactory,
    cleanup_timeout_seconds: float,
    metrics: WorkspaceMetrics,
    schedule_spec_yaml: str,
    attachments: Sequence[SandboxAttachment],
    optimizer_result: bytes | None,
    optimizer_context: bytes | None,
    load_attachment: AttachmentLoader | None = None,
    analysis: AgentAnalysis | None = None,
    timezone: str = "UTC",
) -> AsyncGenerator["_LazySandboxRun", None]:
    """Create, hydrate, and measure a sandbox only when a tool needs it."""
    stack = AsyncExitStack()
    sandbox = _LazySandboxRun(
        factory,
        cleanup_timeout_seconds,
        metrics,
        stack,
        schedule_spec_yaml,
        attachments,
        optimizer_result,
        optimizer_context,
        load_attachment,
        analysis,
        timezone,
    )
    try:
        async with stack:
            try:
                yield sandbox
            finally:
                sandbox.mark_cleanup_started()
    finally:
        sandbox.finish_metrics()


class _LazySandboxRun:
    """Sandbox protocol adapter that defers allocation until tool execution."""

    def __init__(
        self,
        factory: SandboxFactory,
        cleanup_timeout_seconds: float,
        metrics: WorkspaceMetrics,
        stack: AsyncExitStack,
        schedule_spec_yaml: str,
        attachments: Sequence[SandboxAttachment],
        optimizer_result: bytes | None,
        optimizer_context: bytes | None,
        load_attachment: AttachmentLoader | None = None,
        analysis: AgentAnalysis | None = None,
        timezone: str = "UTC",
    ) -> None:
        self._factory = factory
        self._timezone = timezone
        self._cleanup_timeout_seconds = cleanup_timeout_seconds
        self._metrics = metrics
        self._stack = stack
        self._schedule_spec_yaml = schedule_spec_yaml
        self._attachments = tuple(attachments)
        self._optimizer_result = optimizer_result
        self._optimizer_context = optimizer_context
        self._load_attachment = load_attachment
        self._analysis = analysis
        self._sandbox: SandboxBackend | None = None
        self._hydrated = False
        self._start_lock = asyncio.Lock()
        self._activity_stack: AsyncExitStack | None = None
        self._activity_started = False
        self._lifecycle_started: float | None = None
        self._cleanup_started: float | None = None

    @property
    def started(self) -> bool:
        return self._sandbox is not None

    @property
    def sandbox_id(self) -> str:
        return self._require_sandbox().sandbox_id

    async def _start(self) -> SandboxBackend:
        # Parallel reads share allocation, hydration, and one activity scope.
        async with self._start_lock:
            if self._sandbox is None:
                self._lifecycle_started = time.perf_counter()
                try:
                    self._sandbox = await self._stack.enter_async_context(
                        managed_sandbox(
                            self._factory,
                            cleanup_timeout_seconds=self._cleanup_timeout_seconds,
                            envs={"TZ": self._timezone},
                        )
                    )
                finally:
                    self._metrics.provisioning_seconds = time.perf_counter() - self._lifecycle_started
            if self._activity_stack is not None and not self._activity_started:
                await self._activity_stack.enter_async_context(self._sandbox.activity_batch())
                self._activity_started = True
            if not self._hydrated:
                await hydrate_sandbox(
                    self._sandbox,
                    self._schedule_spec_yaml,
                    self._attachments,
                    self._optimizer_result,
                    self._optimizer_context,
                    self._load_attachment,
                    self._analysis,
                )
                self._hydrated = True
            return self._sandbox

    def _require_sandbox(self) -> SandboxBackend:
        if self._sandbox is None:  # pragma: no cover - callers start before synchronous access
            raise RuntimeError("sandbox has not started")
        return self._sandbox

    @asynccontextmanager
    async def activity_batch(self) -> AsyncGenerator[None, None]:
        async with AsyncExitStack() as stack:
            self._activity_stack = stack
            self._activity_started = False
            try:
                yield
            finally:
                self._activity_stack = None
                self._activity_started = False

    async def write_file(self, path: str, content: str | bytes) -> None:
        await (await self._start()).write_file(path, content)

    async def write_files(self, files: Mapping[str, str | bytes]) -> None:
        await (await self._start()).write_files(files)

    async def read_file(self, path: str, *, max_bytes: int | None = None) -> bytes:
        backend = await self._start()
        if max_bytes is None:
            return await backend.read_file(path)
        return await backend.read_file(path, max_bytes=max_bytes)

    async def run(self, command: str, *, timeout_seconds: float | None = None) -> CommandResult:
        return await (await self._start()).run(command, timeout_seconds=timeout_seconds)

    async def close(self) -> None:
        """Let the owning exit stack close the underlying sandbox."""

    def mark_cleanup_started(self) -> None:
        if self.started:
            self._cleanup_started = time.perf_counter()

    def finish_metrics(self) -> None:
        if self._lifecycle_started is None:
            return
        now = time.perf_counter()
        self._metrics.lifetime_seconds = now - self._lifecycle_started
        if self._cleanup_started is not None:
            self._metrics.teardown_seconds = now - self._cleanup_started

        lifecycle = getattr(self._sandbox, "lifecycle_metrics", SandboxLifecycleMetrics())
        self._metrics.execution_seconds = lifecycle.execution_seconds
        self._metrics.pause_count = lifecycle.pause_count
        self._metrics.pause_cancel_count = lifecycle.pause_cancel_count
        self._metrics.pause_transition_seconds = lifecycle.pause_transition_seconds
        self._metrics.resume_count = lifecycle.resume_count
        self._metrics.resume_wait_seconds = lifecycle.resume_wait_seconds
        self._metrics.max_resume_wait_seconds = lifecycle.max_resume_wait_seconds
        self._metrics.suspended_seconds = lifecycle.suspended_seconds
        if lifecycle.teardown_seconds > 0:
            self._metrics.teardown_seconds = lifecycle.teardown_seconds
        accounted_seconds = (
            self._metrics.provisioning_seconds
            + self._metrics.execution_seconds
            + self._metrics.pause_transition_seconds
            + self._metrics.suspended_seconds
            + self._metrics.resume_wait_seconds
            + self._metrics.teardown_seconds
        )
        self._metrics.warm_waiting_seconds = max(0.0, self._metrics.lifetime_seconds - accounted_seconds)


async def hydrate_sandbox(
    sandbox: SandboxBackend,
    schedule_spec_yaml: str,
    attachments: Sequence[SandboxAttachment] = (),
    optimizer_result: bytes | None = None,
    optimizer_context: bytes | None = None,
    load_attachment: AttachmentLoader | None = None,
    analysis: AgentAnalysis | None = None,
) -> None:
    """Copy trusted application state and searchable references into one turn."""
    started = time.perf_counter()
    files: dict[str, str | bytes] = {
        WORKSPACE_SCHEDULE_SPEC: schedule_spec_yaml,
        WORKSPACE_LAST_ACCEPTED_SPEC: schedule_spec_yaml,
    }
    if (
        analysis is not None
        and analysis.content
        and len(analysis.content) <= MAX_ANALYSIS_BYTES
        and analysis.source_sha256 == analysis_source_sha256(schedule_spec_yaml, attachments)
    ):
        files[WORKSPACE_ANALYSIS] = analysis.content
    files[REFERENCE_SCHEDULE_EXAMPLE] = load_schedule_spec_example()
    try:
        # Compiling a large Schedule Spec on the event loop would stall every session's stream.
        files[WORKSPACE_SOURCE_CONTEXT] = await asyncio.to_thread(_inspection_context_json, schedule_spec_yaml)
    except Exception:
        # A draft may not compile. Its YAML remains available for direct inspection.
        logger.debug("Current Schedule Spec inspection context unavailable", exc_info=True)
    for group, path in REFERENCE_SCHEMAS.items():
        reference = (
            load_taiwan_holidays_reference() if group == "taiwan-holidays" else load_schedule_spec_reference(group)
        )
        if reference is None:  # pragma: no cover - constants are defined together
            raise ValueError(f"unknown Schedule Spec reference group: {group}")
        files[path] = reference
    for relative_path, reference in load_user_guide_references().items():
        files[f"{REFERENCE_USER_GUIDE}/{relative_path}"] = reference
    for destination, source in REFERENCE_ATTACHMENT_TOOLS.items():
        files[destination] = source.read_text(encoding="utf-8")
    files["/reference/tools/README.md"] = inspection_helper_catalog()
    for index, attachment in enumerate(attachments, start=1):
        if attachment.data is not None:
            files[attachment_path(attachment, index)] = attachment.data
    if optimizer_result is not None:
        files[WORKSPACE_OPTIMIZER_RESULT] = optimizer_result
        files[WORKSPACE_RESULT_CONTEXT] = (
            optimizer_context
            if optimizer_context is not None
            else await asyncio.to_thread(_inspection_context_json, schedule_spec_yaml, optimizer_result)
        )
    # Batch trusted references before loading attachments.
    await sandbox.write_files(files)
    # Load and deliver persisted files one at a time.
    for index, attachment in enumerate(attachments, start=1):
        if attachment.data is not None:
            continue
        if load_attachment is None:
            raise SandboxAttachmentUnavailableError("Uploaded file storage is unavailable.")
        data = await load_attachment(attachment)
        try:
            await sandbox.write_file(attachment_path(attachment, index), data)
        finally:
            del data
    logger.info(
        "sandbox hydrated sandbox_id=%s files=%s schedule_bytes=%s latency_seconds=%.3f",
        sandbox.sandbox_id,
        len(files) + sum(attachment.data is None for attachment in attachments),
        len(schedule_spec_yaml.encode("utf-8")),
        time.perf_counter() - started,
    )


def attachment_path(attachment: SandboxAttachment, index: int) -> str:
    """Return a deterministic path below the fixed attachment directory, prefixed by the upload ID or position."""
    basename = attachment.filename.replace("\\", "/").rsplit("/", 1)[-1]
    sanitized = re.sub(r"[^A-Za-z0-9._-]+", "_", basename).strip("._")
    if not sanitized:
        sanitized = "attachment"
    return f"{WORKSPACE_ATTACHMENTS}/{attachment.id or f'{index:02d}'}-{sanitized[:120]}"


async def _read_candidate(sandbox: SandboxBackend, max_schedule_bytes: int) -> str:
    started = time.perf_counter()
    try:
        candidate = await sandbox.read_file(WORKSPACE_SCHEDULE_SPEC, max_bytes=max_schedule_bytes)
    except SandboxFileSizeError as exc:
        raise SandboxCandidateError(
            f"The sandbox candidate exceeds the {max_schedule_bytes}-byte Schedule Spec limit."
        ) from exc
    except SandboxFileNotFoundError as exc:
        # The model owns the working copy and can delete it, which is a failed
        # turn rather than a sandbox failure.
        raise SandboxCandidateError(f"The sandbox working copy {WORKSPACE_SCHEDULE_SPEC} no longer exists.") from exc
    logger.info(
        "sandbox candidate read sandbox_id=%s candidate_bytes=%s latency_seconds=%.3f",
        sandbox.sandbox_id,
        len(candidate),
        time.perf_counter() - started,
    )
    if len(candidate) > max_schedule_bytes:
        raise SandboxCandidateError(f"The sandbox candidate exceeds the {max_schedule_bytes}-byte Schedule Spec limit.")
    try:
        return candidate.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise SandboxCandidateError("The sandbox candidate is not valid UTF-8.") from exc


def _inspection_context_json(schedule_spec_yaml: str, workbook: bytes | None = None) -> str:
    return json.dumps(build_result_context(schedule_spec_yaml, workbook=workbook), ensure_ascii=False, allow_nan=False)


class _ScheduleSpecCandidateTracker:
    """Review drafts and keep authoritative recovery contents outside the sandbox."""

    def __init__(self, sandbox: SandboxBackend, base_text: str, max_bytes: int) -> None:
        self._sandbox = sandbox
        self._base_text = base_text
        self._max_bytes = max_bytes
        # The application's starting Schedule Spec is accepted even when incomplete.
        self._last_accepted = base_text.encode("utf-8")
        self._last_checked = (self._last_accepted, None)
        self.rejection: str | None = None

    async def _sync_accepted_copy(self) -> None:
        # Rewrite after every mutating call, including calls that changed only this copy.
        await self._sandbox.write_file(WORKSPACE_LAST_ACCEPTED_SPEC, self._last_accepted)

    async def _reject(self, message: str) -> tuple[AgentToolOutcome, None]:
        await self._sync_accepted_copy()
        self.rejection = (
            f"{message}\nYour edits are kept. "
            f"The server keeps the last accepted Schedule Spec at {WORKSPACE_LAST_ACCEPTED_SPEC}. "
            "Continue editing the draft or copy the last accepted Schedule Spec back to it. "
            "The draft must pass trusted review before finishing or starting optimization."
        )
        return AgentToolOutcome(self.rejection, False), None

    async def review_if_changed(self) -> tuple[AgentToolOutcome, str | None] | None:
        prefix = "Trusted Schedule Spec check after this command:"
        read_problem = None
        try:
            content = await self._sandbox.read_file(WORKSPACE_SCHEDULE_SPEC, max_bytes=self._max_bytes)
        except SandboxFileSizeError:
            content, read_problem = b"", f"The candidate exceeds the {self._max_bytes}-byte Schedule Spec limit."
        except SandboxFileNotFoundError:
            content, read_problem = b"", f"The working copy {WORKSPACE_SCHEDULE_SPEC} no longer exists."
        checked = (content, read_problem)
        if checked == self._last_checked:
            await self._sync_accepted_copy()
            return None
        self._last_checked = checked
        if read_problem is not None:
            return await self._reject(f"{prefix}\n{read_problem}")
        if len(content) > self._max_bytes:
            return await self._reject(
                f"{prefix}\nThe candidate exceeds the {self._max_bytes}-byte Schedule Spec limit."
            )
        try:
            candidate = content.decode("utf-8")
        except UnicodeDecodeError:
            return await self._reject(f"{prefix}\nThe candidate is not valid UTF-8.")

        # Validating or compiling a large Schedule Spec would otherwise block every session's stream.
        review = await asyncio.to_thread(review_schedule_spec_candidate, self._base_text, candidate, self._max_bytes)
        logger.info(
            "sandbox intermediate candidate validated sandbox_id=%s valid=%s changed=%s",
            self._sandbox.sandbox_id,
            review.outcome.ok,
            review.proposal is not None,
        )
        if not review.outcome.ok:
            return await self._reject(f"{prefix}\n{review.outcome.text}")
        self.rejection = None
        restored = review.proposal is not None and review.proposal.text != candidate
        if restored:
            candidate = review.proposal.text
            await self._sandbox.write_file(WORKSPACE_SCHEDULE_SPEC, candidate)
        self._last_accepted = candidate.encode("utf-8")
        self._last_checked = (self._last_accepted, None)
        await self._sync_accepted_copy()
        if review.outcome.ok:
            try:
                context = await asyncio.to_thread(_inspection_context_json, candidate)
            except Exception:
                # Accepted incomplete drafts can still require direct YAML inspection.
                logger.debug("Updated Schedule Spec inspection context unavailable", exc_info=True)
            else:
                try:
                    await self._sandbox.write_file(WORKSPACE_SOURCE_CONTEXT, context)
                except SandboxError:
                    # The context is optional, and its helpers reject a copy for other YAML.
                    logger.warning(
                        "Updated Schedule Spec inspection context not written sandbox_id=%s",
                        self._sandbox.sandbox_id,
                        exc_info=True,
                    )
        if review.proposal is not None:
            return (
                AgentToolOutcome(
                    f"{prefix}\nThe candidate passed trusted server-side validation and differs from the base Schedule Spec."
                    f"\nThe server updated {WORKSPACE_LAST_ACCEPTED_SPEC}."
                    + (f"\n{REQUIRED_RULE_NOTICE}" if restored else ""),
                    True,
                ),
                candidate,
            )

        return (
            AgentToolOutcome(f"{prefix}\n{review.outcome.text}", review.outcome.ok),
            candidate if review.outcome.ok else None,
        )
