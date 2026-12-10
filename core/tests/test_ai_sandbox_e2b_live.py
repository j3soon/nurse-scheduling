"""Opt-in live lifecycle check for the prebuilt E2B Cloud sandbox."""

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
import os
import re
import shlex
from datetime import UTC, datetime
from time import monotonic, time

import pytest
from e2b import AsyncSandbox
from e2b.api.client.models.sandbox_state import SandboxState
from e2b.exceptions import SandboxException, SandboxNotFoundException

from nurse_scheduling.ai.pi.bash import BASH_TOOL
from nurse_scheduling.ai.pi.edit import EDIT_TOOL
from nurse_scheduling.ai.pi.read import READ_TOOL
from nurse_scheduling.ai.pi.write import WRITE_TOOL
from nurse_scheduling.ai.sandbox import managed_sandbox
from nurse_scheduling.ai.sandbox.e2b import E2BSandboxBackend, E2BSandboxFactory, E2BSandboxState
from nurse_scheduling.ai.sandbox.e2b_cleanup import (
    HARD_DEADLINE_METADATA_KEY,
    MANAGED_METADATA_KEY,
    MANAGED_METADATA_VALUE,
    E2BSandboxCleanupManager,
)
from nurse_scheduling.ai.sandbox_tools import SandboxPiTools
from tests.ai.runner import DatedFactory, _timezone

E2B_API_KEY = os.getenv("E2B_API_KEY", "").strip()
RUN_LIVE = os.getenv("RUN_E2B_INTEGRATION", "") == "1"

pytestmark = pytest.mark.skipif(
    not E2B_API_KEY or not RUN_LIVE,
    reason="set E2B_API_KEY and RUN_E2B_INTEGRATION=1 for the live E2B check",
)


async def wait_until_paused(sandbox: E2BSandboxBackend) -> None:
    async with asyncio.timeout(10):
        while sandbox.lifecycle_state is not E2BSandboxState.PAUSED:
            await asyncio.sleep(0.05)


def test_prebuilt_e2b_template_supports_the_raw_backend_lifecycle():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=30,
            command_timeout_seconds=5,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as sandbox:
            await sandbox.write_file("/workspace/schedule-spec.yaml", b"people:\n  - id: P1\n")
            await sandbox.write_file(
                "/reference/schema-core.md",
                "# Core schema\n\nPath: people.items\nPeople available for scheduling.\n",
            )
            result = await sandbox.run(
                "rg -n 'P1' schedule-spec.yaml && "
                'python3 -c "import importlib.util; from io import StringIO; from ruamel.yaml import YAML; '
                "assert importlib.util.find_spec('yaml') is None; "
                "yaml = YAML(typ='safe'); assert yaml.load('on: off') == {'on': 'off'}; "
                "data = yaml.load(open('schedule-spec.yaml')); "
                "output = StringIO(); yaml.dump(data, output); "
                "assert yaml.load(output.getvalue()) == data; "
                "print(data['people'][0]['id'])\" && "
                "cat /reference/schema-core.md && "
                "if command -v nsctl >/dev/null; then exit 1; fi"
            )
            assert result.exit_code == 0
            assert result.stdout == (
                "2:  - id: P1\nP1\n# Core schema\n\nPath: people.items\nPeople available for scheduling.\n"
            )
            assert await sandbox.read_file("/workspace/schedule-spec.yaml") == b"people:\n  - id: P1\n"

    asyncio.run(exercise())


def test_prebuilt_e2b_template_supports_the_selected_pi_tools():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=30,
            command_timeout_seconds=5,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as sandbox:
            tools = SandboxPiTools(sandbox, 5)
            write = await tools.execute(
                WRITE_TOOL,
                '{"path":"scratch/note.txt","content":"one\\ntwo\\nthree"}',
            )
            edit = await tools.execute(
                EDIT_TOOL,
                '{"path":"scratch/note.txt","edits":[{"oldText":"two","newText":"TWO"}]}',
            )
            read = await tools.execute(READ_TOOL, '{"path":"scratch/note.txt","offset":2,"limit":1}')
            bash = await tools.execute(BASH_TOOL, '{"command":"wc -l scratch/note.txt"}')

            assert write.ok
            assert write.text == "Successfully wrote to scratch/note.txt"
            assert edit.ok
            assert edit.text == "Successfully replaced 1 block(s) in scratch/note.txt."
            assert read.ok
            assert read.text == "TWO\n\n[1 more lines in file. Use offset=3 to continue.]"
            assert bash.ok
            assert bash.text == "2 scratch/note.txt\n"

    asyncio.run(exercise())


def test_large_command_output_stays_in_the_sandbox_and_remains_searchable():
    async def exercise():
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=60,
            command_timeout_seconds=15,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as sandbox:
            tools = SandboxPiTools(sandbox, 15)
            script = (
                "import sys; chunk=b'x'*65536; "
                "exec('for _ in range(3200): sys.stdout.buffer.write(chunk)'); "
                "sys.stdout.flush(); sys.stderr.write('\\nfinished\\n'); sys.exit(7)"
            )
            outcome = await tools.execute(BASH_TOOL, json.dumps({"command": shlex.join(["python3", "-c", script])}))
            assert not outcome.ok
            assert "finished" in outcome.text
            assert "Command exited with code 7" in outcome.text
            assert len(outcome.text.encode()) < 52 * 1024
            match = re.search(r"Full output: (/tmp/pi-bash-[a-f0-9]{16}\.log)", outcome.text)
            assert match is not None
            path = shlex.quote(match.group(1))
            check = await sandbox.run(f"wc -c < {path}; tail -c 10 {path}")
            assert check.exit_code == 0
            assert check.stdout == "209715210\n\nfinished\n"

    asyncio.run(exercise())


def test_prebuilt_e2b_template_creates_and_extracts_zip_bytes():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=30,
            command_timeout_seconds=5,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as sandbox:
            content = b"name,date\nP1,2031-03-01\n"
            await sandbox.write_file("/workspace/sample.csv", content)
            result = await sandbox.run("zip -q sample.zip sample.csv && unzip -q sample.zip -d extracted")
            assert result.exit_code == 0, result.stderr
            assert await sandbox.read_file("/workspace/extracted/sample.csv") == content
            import io
            import zipfile

            with zipfile.ZipFile(io.BytesIO(await sandbox.read_file("/workspace/sample.zip"))) as archive:
                assert archive.namelist() == ["sample.csv"]
                assert archive.read("sample.csv") == content

    asyncio.run(exercise())


def test_long_run_settings_repeatedly_pause_and_resume_the_same_sandbox():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=21600,
            command_timeout_seconds=60,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as raw_sandbox:
            assert isinstance(raw_sandbox, E2BSandboxBackend)
            sandbox_id = raw_sandbox.sandbox_id
            await raw_sandbox.write_file("/workspace/timeout-check.txt", b"preserved")
            for _ in range(3):
                await wait_until_paused(raw_sandbox)
                assert await raw_sandbox.read_file("/workspace/timeout-check.txt") == b"preserved"
                assert raw_sandbox.sandbox_id == sandbox_id
            metrics = raw_sandbox.lifecycle_metrics
            assert metrics.pause_count == 3
            assert metrics.resume_count == 3
            assert metrics.resume_wait_seconds > 0
        assert raw_sandbox.lifecycle_state is E2BSandboxState.CLOSED

    asyncio.run(exercise())


def test_application_deadline_explicitly_kills_and_prevents_resume():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=21600,
            command_timeout_seconds=60,
        )
        raw_sandbox: E2BSandboxBackend | None = None
        deadline_started = False
        with pytest.raises(TimeoutError):
            async with managed_sandbox(factory, cleanup_timeout_seconds=10) as created:
                assert isinstance(created, E2BSandboxBackend)
                raw_sandbox = created
                await created.write_file("/workspace/deadline-check.txt", b"preserved until deadline")
                await wait_until_paused(created)
                deadline_started = True
                async with asyncio.timeout(0.1):
                    await asyncio.Event().wait()
        assert deadline_started
        assert raw_sandbox is not None
        assert raw_sandbox.lifecycle_state is E2BSandboxState.CLOSED
        with pytest.raises(SandboxNotFoundException):
            await AsyncSandbox.connect(raw_sandbox.sandbox_id, timeout=5, api_key=E2B_API_KEY)

    asyncio.run(exercise())


def test_manual_pause_survives_kill_timeout_but_explicit_kill_is_terminal():
    """Record observed timeout behavior and the authoritative cleanup boundary."""

    async def exercise() -> None:
        sandbox = await AsyncSandbox.create(
            os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            timeout=5,
            lifecycle={"on_timeout": "kill", "auto_resume": False},
            allow_internet_access=False,
            api_key=E2B_API_KEY,
        )
        sandbox_id = sandbox.sandbox_id
        killed = False
        try:
            await sandbox.files.write("/workspace/timeout-check.txt", "preserved", user="user")
            await sandbox.pause(keep_memory=True)
            await asyncio.sleep(5.5)

            await sandbox.connect(timeout=5)
            assert await sandbox.files.read("/workspace/timeout-check.txt", user="user") == "preserved"
            await sandbox.pause(keep_memory=True)
            assert await sandbox.kill()
            killed = True

            with pytest.raises(SandboxNotFoundException):
                await AsyncSandbox.connect(sandbox_id, timeout=5, api_key=E2B_API_KEY)
        finally:
            if not killed:
                await sandbox.kill()

    asyncio.run(exercise())


class _SimulatedClockReset(AssertionError):
    """E2B restored the actual wall clock after resuming a dated VM."""


@pytest.mark.xfail(
    raises=_SimulatedClockReset,
    strict=True,
    reason="E2B synchronizes the guest clock to real time on resume",
)
def test_simulated_clock_across_manual_pause_resume():
    async def exercise() -> None:
        sandbox = await AsyncSandbox.create(
            os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            timeout=30,
            lifecycle={"on_timeout": "kill", "auto_resume": False},
            allow_internet_access=False,
            api_key=E2B_API_KEY,
        )
        try:
            configured = datetime(2026, 10, 28, 1, tzinfo=UTC).timestamp()
            started = monotonic()
            setup = await sandbox.commands.run(
                f"sudo -n date --set=@{configured} +%s && date +%s", user="user", timeout=10
            )
            assert setup.exit_code == 0
            readings = setup.stdout.splitlines()
            assert len(readings) == 2
            assert all(abs(float(value) - configured) <= 10 for value in readings)

            sandbox_id = sandbox.sandbox_id
            assert await sandbox.pause(keep_memory=True)
            assert (await sandbox.get_info()).state == SandboxState.PAUSED
            sandbox = await sandbox.connect(timeout=30)
            assert sandbox.sandbox_id == sandbox_id

            result = await sandbox.commands.run("date +%s", user="user", timeout=10)
            assert result.exit_code == 0
            observed = int(result.stdout.strip())
            expected = configured + (monotonic() - started)
            if abs(observed - expected) > 10 and abs(observed - time()) <= 10:
                raise _SimulatedClockReset(
                    f"expected {datetime.fromtimestamp(expected, UTC).isoformat()}, "
                    f"observed {datetime.fromtimestamp(observed, UTC).isoformat()} after resume"
                )
            assert abs(observed - expected) <= 10
        finally:
            await sandbox.kill()

    asyncio.run(exercise())


def test_dated_sandbox_restores_clock_before_first_tool_after_each_resume():
    async def exercise() -> None:
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=60,
            command_timeout_seconds=10,
        )
        date = datetime.fromisoformat("2026-10-28T09:00:00+05:30")
        dated = DatedFactory(factory)
        dated.date = date
        async with managed_sandbox(dated, envs={"TZ": _timezone(date)}) as sandbox:
            assert isinstance(sandbox, E2BSandboxBackend)
            started = monotonic()
            for resume_count in (1, 2):
                await wait_until_paused(sandbox)
                result = await sandbox.run("date +%s; date +%z")
                assert result.exit_code == 0
                epoch, offset = result.stdout.splitlines()
                assert abs(int(epoch) - (date.timestamp() + monotonic() - started)) <= 10
                assert offset == date.strftime("%z")
                assert sandbox.lifecycle_metrics.resume_count == resume_count

    asyncio.run(exercise())


def test_reaper_finds_and_kills_an_owned_overdue_sandbox():
    async def exercise() -> None:
        sandbox = await AsyncSandbox.create(
            os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            timeout=60,
            metadata={
                MANAGED_METADATA_KEY: MANAGED_METADATA_VALUE,
                HARD_DEADLINE_METADATA_KEY: "0",
            },
            allow_internet_access=False,
            api_key=E2B_API_KEY,
        )
        sandbox_id = str(sandbox.sandbox_id)
        manager = E2BSandboxCleanupManager(
            api_key=E2B_API_KEY,
            request_timeout_seconds=5,
            retry_backoff_seconds=0.1,
            reaper_interval_seconds=30,
        )
        killed = False
        try:
            await manager.reconcile_once()
            assert manager.pending_count >= 1
            await manager.retry_deferred_once()
            assert manager.pending_count == 0
            killed = True
            with pytest.raises(SandboxNotFoundException):
                await AsyncSandbox.connect(sandbox_id, timeout=5, api_key=E2B_API_KEY)
        finally:
            if not killed:
                await sandbox.kill()

    asyncio.run(exercise())


@pytest.mark.parametrize("attempt", range(3))
@pytest.mark.parametrize("escaped", [False, True], ids=["recoverable", "detached-child-fallback"])
def test_command_timeout_recovers_only_after_process_cleanup(attempt, escaped, monkeypatch):
    async def exercise():
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=30,
            command_timeout_seconds=1,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as sandbox:
            assert isinstance(sandbox, E2BSandboxBackend)
            await sandbox.write_file("/workspace/kept.txt", b"working files survive")
            sdk = sandbox._sandbox
            launch = sdk.commands.run
            child_ready = False

            async def launch_when_child_ready(command, **kwargs):
                nonlocal child_ready
                handle = await launch(command, **kwargs)
                if kwargs.get("background") and not child_ready:
                    try:
                        # SDK launch latency must not consume the cleanup test's deadline.
                        async with asyncio.timeout(10):
                            while not await sdk.files.exists("/workspace/child-ready", user="user", request_timeout=2):
                                await asyncio.sleep(0.05)
                        child_ready = True
                    except BaseException:
                        async with asyncio.timeout(2):
                            await handle.disconnect()
                        raise
                return handle

            monkeypatch.setattr(sdk.commands, "run", launch_when_child_ready)
            tools = SandboxPiTools(sandbox, 1)
            child = (
                "import os,time,pathlib; "
                + ("os.setsid(); " if escaped else "")
                + "pathlib.Path('/workspace/child-ready.tmp').write_text(str(os.getpid())); "
                "pathlib.Path('/workspace/child-ready.tmp').rename('/workspace/child-ready'); time.sleep(30)"
            )
            command = (
                "printf 'once\\n' >> /workspace/executions.txt; printf 'before-timeout\\n'; "
                + "python3 -c "
                + shlex.quote(child)
                + " & wait"
            )
            outcome = await tools.execute(BASH_TOOL, json.dumps({"command": command, "timeout": 10}))
            assert not outcome.ok
            assert outcome.terminal == escaped
            if not escaped:
                assert "before-timeout" in outcome.text
            assert "Command timed out after 1 seconds" in outcome.text
            sandbox_id = sandbox.sandbox_id
            if escaped:
                assert sandbox.lifecycle_state is E2BSandboxState.CLOSED
            else:
                assert await sandbox.read_file("/workspace/kept.txt") == b"working files survive"
                child_pid = int(await sandbox.read_file("/workspace/child-ready"))
                probe = (
                    "from pathlib import Path\n"
                    "try:\n"
                    f"    state = Path('/proc/{child_pid}/stat').read_text().rsplit(')', 1)[1].split()[0]\n"
                    "except (FileNotFoundError, ProcessLookupError):\n"
                    "    state = 'X'\n"
                    "assert state in {'Z', 'X'}, state\n"
                )
                check = await sandbox.run(
                    f"python3 -c {shlex.quote(probe)} && cat executions.txt && printf 'recovered\\n'",
                    timeout_seconds=5,
                )
                assert check.exit_code == 0
                assert check.stdout == "once\nrecovered\n"
                assert sandbox.sandbox_id == sandbox_id
        with pytest.raises(SandboxNotFoundException):
            await AsyncSandbox.connect(sandbox_id, api_key=E2B_API_KEY)

    asyncio.run(exercise())


def test_timeout_pause_after_a_failed_explicit_pause_auto_resumes(monkeypatch):
    # Scale the active timeout to three seconds while keeping the real E2B API.
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.ACTIVE_TIMEOUT_SECONDS", 3)

    async def exercise():
        factory = E2BSandboxFactory(
            api_key=E2B_API_KEY,
            template=os.getenv("E2B_TEMPLATE", "nurse-scheduling-ai-sandbox"),
            run_timeout_seconds=21600,
            command_timeout_seconds=2,
        )
        async with managed_sandbox(factory, cleanup_timeout_seconds=10) as raw_sandbox:
            assert isinstance(raw_sandbox, E2BSandboxBackend)
            pause_attempted = asyncio.Event()

            async def fail_pause(**_kwargs):
                pause_attempted.set()
                raise SandboxException("simulated pause failure")

            monkeypatch.setattr(raw_sandbox._sandbox, "pause", fail_pause)
            await raw_sandbox.write_file("/workspace/timeout-check.txt", b"preserved")
            async with asyncio.timeout(30):
                await pause_attempted.wait()
                while (await AsyncSandbox.get_info(raw_sandbox.sandbox_id, api_key=E2B_API_KEY)).state != (
                    SandboxState.PAUSED
                ):
                    await asyncio.sleep(0.5)
            # The application still sees a running VM, and file and command requests auto-resume it.
            assert raw_sandbox.lifecycle_state is E2BSandboxState.RUNNING
            assert await raw_sandbox.read_file("/workspace/timeout-check.txt") == b"preserved"
            result = await raw_sandbox.run("cat /workspace/timeout-check.txt")
            assert result.exit_code == 0
            assert result.stdout == "preserved"

    asyncio.run(exercise())
