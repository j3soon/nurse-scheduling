"""Check that worktree previews pick separate ports and names, track changes, and stop cleanly."""

# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This test is mostly AI generated.

import contextlib
import importlib.util
import io
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts/preview_worktree.py"
SPEC = importlib.util.spec_from_file_location("preview_worktree", SCRIPT)
preview = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(preview)

# Stands in for scripts/start_dev.sh: serve the three ports and record the preset environment.
FAKE_START_DEV = """#!/usr/bin/env bash
set -euo pipefail
for port in "$DEV_FRONTEND_PORT" "$DEV_OPTIMIZER_PORT" "$DEV_AI_PORT"; do
  python3 -m http.server --bind 127.0.0.1 "$port" >/dev/null 2>&1 &
done
trap 'kill $(jobs -p) 2>/dev/null; exit 143' TERM
for port in "$DEV_FRONTEND_PORT" "$DEV_OPTIMIZER_PORT" "$DEV_AI_PORT"; do
  until python3 -c 'import socket, sys; socket.create_connection(("127.0.0.1", int(sys.argv[1])), 1)' "$port" 2>/dev/null; do
    sleep 0.1
  done
done
printf '%s\\n' "$NEXT_PUBLIC_OPTIMIZE_API_URL" "$NEXT_PUBLIC_AI_API_URL" "$NEXT_PUBLIC_DISABLE_HOSTED_OPTIMIZE_API" \\
  "$AI_AUTH_TOKEN" "$NEXT_PUBLIC_DEV_AI_TOKEN" "$AI_ENV_FILE" > artifacts/fake-env.txt
echo 'Dev stack ready.'
wait
"""

# Use the real start_dev.sh, but hold each service until all three launchers run.
FAKE_DEV_SERVICE = """#!/usr/bin/env bash
set -euo pipefail
name=${0##*/}
port=${@PORT@}
printf '%s\\n' "$port" > "artifacts/$name.port"
deadline=$((SECONDS + 8))
for peer in start_backend.sh start_ai_backend.sh start_frontend.sh; do
  until [[ -s "artifacts/$peer.port" ]]; do
    if ((SECONDS >= deadline)); then
      echo "Timed out waiting for $peer to launch." >&2
      exit 1
    fi
    sleep 0.05
  done
done
if [[ ${PREVIEW_TEST_FAIL_LAUNCHER:-} == "$name" ]]; then exit 23; fi
exec python3 -m http.server --bind 127.0.0.1 --directory artifacts/service-http "$port"
"""

DEV_SERVICE_PORTS = {
    "start_backend.sh": "DEV_OPTIMIZER_PORT",
    "start_ai_backend.sh": "DEV_AI_PORT",
    "start_frontend.sh": "DEV_FRONTEND_PORT",
}

FAKE_COMPOSE_CONFIG_ID = """#!/bin/sh
if [ "$1" = config-id ]; then
    printf '%s\\0' "$BROWSER_E2E_PROVIDER" "$E2E_AI_TOKEN" "$AI_PROVIDER_BASE_URL" "$AI_PROVIDER_MODEL" \
        "$AI_MAX_CONCURRENT_REQUESTS" |
        python3 -c 'import hashlib, sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())'
    exit $?
fi
"""


def listening(port: int) -> bool:
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) == 0


class PreviewHelperTests(unittest.TestCase):
    def test_slug_names_the_branch_as_one_dns_label(self):
        checkout_id = "123456789abc"
        self.assertEqual(preview.slug_for("feat/Software_Factory", checkout_id), f"feat-software-factory-{checkout_id}")
        long_slug = preview.slug_for("feat/" + "x" * 80, checkout_id)
        self.assertLessEqual(len(long_slug), 63)
        self.assertRegex(long_slug, rf"^feat-x+-{checkout_id}$")
        self.assertEqual(preview.slug_for("", checkout_id), f"checkout-{checkout_id}")

    def test_ports_reuse_the_last_block_and_skip_a_busy_block(self):
        identity = ".worktrees/feat/a"
        with (
            preview.reserve_ports(identity, is_free=lambda port: True) as first,
            preview.reserve_ports(identity, is_free=lambda port: True) as concurrent,
        ):
            self.assertTrue(set(first.values()).isdisjoint(concurrent.values()))
        with preview.reserve_ports(identity, is_free=lambda port: True) as next_ports:
            self.assertEqual(first, next_ports)
        self.assertEqual(sorted(first.values()), list(range(first["frontend"], first["frontend"] + 3)))
        with preview.reserve_ports(identity, is_free=lambda port: port != first["ai"]) as moved:
            self.assertNotIn(first["ai"], moved.values())
        with preview.reserve_ports(identity, moved, is_free=lambda port: True) as next_ports:
            self.assertEqual(next_ports, moved)

    def test_only_dependency_and_launcher_changes_need_a_restart(self):
        changed = [
            "core/uv.lock",
            "core/nurse_scheduling/serve.py",
            "core/nurse_scheduling/ai/prompts/steps/assistant-identity.md",
            "scripts/check_terminology.sh",
            "scripts/start_dev.sh",
            "web-frontend/src/a.ts",
        ]
        self.assertEqual(
            preview.needs_restart(changed),
            ["core/uv.lock", "core/nurse_scheduling/ai/prompts/steps/assistant-identity.md", "scripts/start_dev.sh"],
        )


    def test_a_checkout_does_not_claim_processes_of_its_linked_worktrees(self):
        with tempfile.TemporaryDirectory() as tmp:
            main = Path(tmp).resolve() / "main"
            worktree = main / ".worktrees/feat/other"
            (main / ".git").mkdir(parents=True)
            (main / "web-frontend").mkdir()
            (worktree / "core").mkdir(parents=True)
            (worktree / ".git").write_text("gitdir: ../../../.git/worktrees/other\n")
            processes = {
                path: subprocess.Popen(["sleep", "30"], cwd=path) for path in (main / "web-frontend", worktree / "core")
            }
            try:
                self.assertTrue(preview.runs_in_checkout(processes[main / "web-frontend"].pid, main))
                self.assertFalse(preview.runs_in_checkout(processes[worktree / "core"].pid, main))
                self.assertTrue(preview.runs_in_checkout(processes[worktree / "core"].pid, worktree))
            finally:
                for process in processes.values():
                    process.kill()
                    process.wait()


    def test_env_file_output_does_not_change_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text("echo 'Loading settings'\nAI_PROVIDER_API_KEY=fixture\n", encoding="utf-8")
            self.assertEqual(preview.preview_settings(env_file), {"AI_PROVIDER_API_KEY": "fixture"})

    def test_an_env_file_with_an_error_stops_the_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text("AI_PROVIDER_API_KEY=key\nAI_PROVIDER_MODEL= secret-value\n", encoding="utf-8")
            with self.assertRaises(SystemExit) as raised:
                preview.read_env_values(env_file, ("AI_PROVIDER_API_KEY",))
            self.assertEqual(
                str(raised.exception), f"Could not load {env_file}. Bash reported an error on line 2. Fix the file, then rerun."
            )
            env_file.write_text("AI_PROVIDER_API_KEY=key\nif true; then\n", encoding="utf-8")
            with self.assertRaises(SystemExit) as raised:
                preview.read_env_values(env_file, ("AI_PROVIDER_API_KEY",))
            self.assertIn(f"Could not load {env_file}.", str(raised.exception))


class PreviewCommandTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        base = Path(self.temporary.name)
        self.root = base / "main clone"
        bin_dir = base / "bin"
        bin_dir.mkdir()
        self.bun_log = base / "bun.log"
        for tool in ("bun", "uvicorn", "pg_config"):
            (bin_dir / tool).write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            (bin_dir / tool).chmod(0o755)
        (bin_dir / "bun").write_text(f'#!/bin/sh\necho "$*" >> "{self.bun_log}"\n', encoding="utf-8")
        self.env = {key: value for key, value in os.environ.items() if key not in {"AI_ENV_FILE", "E2B_TEMPLATE"}}
        self.env["PATH"] = f"{bin_dir}{os.pathsep}{self.env['PATH']}"
        self.root.mkdir()
        self.git(self.root, "init", "-q", "-b", "feat/demo")
        self.git(self.root, "config", "user.name", "Preview Test")
        self.git(self.root, "config", "user.email", "preview-test@example.invalid")
        self.write(self.root, ".gitignore", "/artifacts/\n/.worktrees/\nnode_modules/\ndocker/.env\ndocker/.env.*\n")
        self.write(self.root, "scripts/start_dev.sh", FAKE_START_DEV, executable=True)
        self.write(self.root, "docker/e2b/e2b.Dockerfile", "FROM e2bdev/base:latest\n")
        self.write(self.root, "core/app.py", "VALUE = 1\n")
        self.write(
            self.root,
            "docker/.env",
            "SENTRY_ENVIRONMENT=production\nMAILGUN_API_KEY=mail-key\n"
            "AI_PROVIDER_BASE_URL=http://provider.invalid\nAI_PROVIDER_API_KEY='key with space'\n"
            "E2B_API_KEY=e2b-key\nE2B_TEMPLATE=production-template\n",
        )
        (self.root / "web-frontend/node_modules").mkdir(parents=True)
        self.git(self.root, "add", ".")
        self.git(self.root, "commit", "-q", "-m", "init")

    def git(self, cwd: Path, *args: str) -> str:
        return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout

    def write(self, root: Path, name: str, text: str, executable: bool = False) -> None:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        if executable:
            path.chmod(0o755)

    def run_preview(self, cwd: Path, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(SCRIPT), *args],
            cwd=cwd,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )

    def start(self, cwd: Path) -> dict:
        self.addCleanup(self.run_preview, cwd, "down")
        result = self.run_preview(cwd, "up")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Preview ready", result.stdout)
        self.started = result
        return json.loads((cwd / "artifacts/preview/state.json").read_text(encoding="utf-8"))

    def preview_settings(self, root: Path | None = None) -> dict[str, str]:
        """Read docker/.env.preview the way the AI launcher does, by sourcing it in Bash."""
        env_file = (root or self.root) / "docker/.env.preview"
        return preview.read_env_values(env_file, tuple(preview.setting_names(env_file)))

    def test_up_status_and_down_manage_one_preview(self):
        tree = preview.working_tree_id(self.root)
        state = self.start(self.root)

        self.assertEqual((self.root / "artifacts/preview/state.json").stat().st_mode & 0o777, 0o600)
        self.assertRegex(
            state["urls"]["frontend"], rf"^http://feat-demo-[0-9a-f]{{12}}\.localhost:{state['ports']['frontend']}$"
        )
        self.assertIn(f"-L {state['ports']['ai']}:127.0.0.1:{state['ports']['ai']} USER@HOST", self.started.stdout)
        optimizer_url, ai_url, hosted_off, ai_token, page_token, env_file = (
            (self.root / "artifacts/fake-env.txt").read_text(encoding="utf-8").splitlines()
        )
        self.assertEqual((optimizer_url, ai_url, hosted_off), (state["urls"]["optimizer"], state["urls"]["ai"], "1"))
        self.assertEqual(ai_token, page_token)
        self.assertGreaterEqual(len(ai_token), 16)
        template = preview.template_alias(self.root)
        self.assertRegex(template, r"^nurse-scheduling-ai-sandbox-preview-[0-9a-f]{12}$")
        self.assertEqual(Path(env_file), self.root / "docker/.env.preview")
        self.assertEqual(Path(env_file).stat().st_mode & 0o777, 0o600)
        settings = self.preview_settings()
        self.assertEqual(
            settings,
            {
                "AI_PROVIDER_API_KEY": "key with space",
                "AI_PROVIDER_BASE_URL": "http://provider.invalid",
                "E2B_API_KEY": "e2b-key",
                "E2B_TEMPLATE": template,
            },
        )
        self.assertEqual(self.git(self.root, "status", "--porcelain"), "")
        self.assertEqual(preview.working_tree_id(self.root), tree)

        status = self.run_preview(self.root, "status")
        self.assertEqual(status.returncode, 0, status.stdout + status.stderr)
        self.assertEqual(status.stdout.count("served by this preview"), 3)
        self.assertIn("Environment:", status.stdout)

        self.write(self.root, "core/app.py", "VALUE = 2\n")
        status = self.run_preview(self.root, "status")
        self.assertEqual(status.returncode, 0, status.stdout)
        self.assertIn("reloaded 1 changed files", status.stdout)
        self.assertNotEqual(preview.working_tree_id(self.root), tree)
        self.assertEqual(self.git(self.root, "diff", "--cached", "--name-only"), "")

        # Settings that the preview does not copy need no restart.
        env_path = self.root / "docker/.env"
        env_path.write_text(env_path.read_text(encoding="utf-8") + "MAILGUN_DOMAIN=mail.invalid\n", encoding="utf-8")
        self.assertEqual(self.run_preview(self.root, "status").returncode, 0)
        env_path.write_text(env_path.read_text(encoding="utf-8") + "AI_PROVIDER_MODEL=other\n", encoding="utf-8")
        status = self.run_preview(self.root, "status")
        self.assertEqual(status.returncode, preview.EXIT_STALE, status.stdout)
        self.assertIn("Restart for: the AI settings in docker/.env", status.stdout)
        self.assertEqual(self.run_preview(self.root, "up").returncode, 0)
        self.assertEqual(self.preview_settings()["AI_PROVIDER_MODEL"], "other")

        self.write(self.root, "scripts/start_dev.sh", FAKE_START_DEV + "# Changed launcher.\n", executable=True)
        status = self.run_preview(self.root, "status")
        self.assertEqual(status.returncode, preview.EXIT_STALE, status.stdout)
        self.assertIn("Restart for: scripts/start_dev.sh", status.stdout)

        restarted = self.run_preview(self.root, "up")
        self.assertEqual(restarted.returncode, 0, restarted.stdout + restarted.stderr)
        self.assertIn("Restarting the preview", restarted.stdout)
        state = json.loads((self.root / "artifacts/preview/state.json").read_text(encoding="utf-8"))

        down = self.run_preview(self.root, "down")
        self.assertEqual(down.returncode, 0, down.stdout + down.stderr)
        self.assertFalse((self.root / "artifacts/preview/state.json").exists())
        self.assertFalse(any(listening(port) for port in state["ports"].values()))
        self.assertEqual(self.run_preview(self.root, "status").returncode, preview.EXIT_NOT_RUNNING)

    def test_dev_reuse_compares_effective_provider_settings(self):
        self.write(self.root, "docker/.env", "AI_PROVIDER_MODEL=file-model\n")
        first = self.start(self.root)
        self.env["AI_PROVIDER_MODEL"] = "exported-model"

        result = self.run_preview(self.root, "status")
        self.assertEqual(result.returncode, preview.EXIT_STALE, result.stdout + result.stderr)
        restarted = self.start(self.root)
        self.assertNotEqual(restarted["pid"], first["pid"])

        self.write(self.root, "docker/.env", "AI_PROVIDER_MODEL=shadowed-model\n")
        result = self.run_preview(self.root, "up")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("The preview already runs", result.stdout)

    def test_up_installs_frontend_packages_after_the_package_files_change(self):
        def installs() -> int:
            return self.bun_log.read_text(encoding="utf-8").count("install") if self.bun_log.exists() else 0

        self.write(self.root, "web-frontend/bun.lock", "lock 1\n")
        self.start(self.root)
        self.assertEqual(installs(), 1)
        self.assertEqual(self.run_preview(self.root, "down").returncode, 0)
        self.start(self.root)
        self.assertEqual(installs(), 1)
        self.assertEqual(self.run_preview(self.root, "down").returncode, 0)
        self.write(self.root, "web-frontend/bun.lock", "lock 2\n")
        self.start(self.root)
        self.assertEqual(installs(), 2)

    def test_ai_launcher_keeps_shell_overrides_with_readonly_exports(self):
        launcher = ROOT / "scripts/start_ai_backend.sh"
        self.write(self.root, "scripts/start_ai_backend.sh", launcher.read_text(encoding="utf-8"), executable=True)
        self.write(
            self.root,
            "docker/.env",
            "AI_PROVIDER_BASE_URL=http://provider.invalid\nAI_PROVIDER_API_KEY=fixture\nAI_PROVIDER_MODEL=file-model\n",
        )
        bin_dir = Path(self.env["PATH"].split(os.pathsep)[0])
        self.write(bin_dir, "uvicorn", '#!/bin/sh\nprintf "%s\\n" "$AI_PROVIDER_MODEL"\n', executable=True)
        result = subprocess.run(
            ["bash", str(self.root / "scripts/start_ai_backend.sh")],
            env={**self.env, "SHELLOPTS": "braceexpand", "AI_PROVIDER_MODEL": "exported-model"},
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "exported-model")

    def test_tree_id_sees_an_edit_with_the_same_size_and_time(self):
        path = self.root / "core/app.py"
        old = time.time_ns() - 100 * 10**9
        os.utime(path, ns=(old, old))
        self.git(self.root, "update-index", "--refresh")
        before = preview.working_tree_id(self.root)
        # Git trusts the size and time of an index entry unless the entry is as new as the index.
        path.write_text("VALUE = 2\n", encoding="utf-8")
        os.utime(path, ns=(old, old))
        os.utime(self.root / ".git/index", ns=(old, old))
        self.assertNotEqual(preview.working_tree_id(self.root), before)

    def test_worktrees_run_previews_side_by_side(self):
        worktree = self.root / ".worktrees/feat/other"
        self.git(self.root, "worktree", "add", "-q", "-b", "feat/other", str(worktree))
        (worktree / "web-frontend/node_modules").mkdir(parents=True)
        self.write(self.root, "docker/.env.staging", "AI_PROVIDER_BASE_URL=http://staging.invalid\n")
        first = self.start(self.root)
        self.assertEqual(self.preview_settings()["AI_PROVIDER_BASE_URL"], "http://staging.invalid")
        # The worktree has no env files, so it reads the main clone's staging file.
        second = self.start(worktree)
        self.assertEqual(self.preview_settings(worktree)["AI_PROVIDER_BASE_URL"], "http://staging.invalid")
        self.assertIn(str(self.root / "docker/.env.staging"), (worktree / "docker/.env.preview").read_text())

        self.assertTrue(set(first["ports"].values()).isdisjoint(second["ports"].values()))
        self.assertRegex(second["urls"]["ai"], rf"^http://feat-other-[0-9a-f]{{12}}\.localhost:{second['ports']['ai']}$")
        for cwd in (self.root, worktree):
            status = self.run_preview(cwd, "status")
            self.assertEqual(status.returncode, 0, status.stdout + status.stderr)
            self.assertEqual(status.stdout.count("served by this preview"), 3)

    def test_colliding_branch_names_have_distinct_stable_hostnames(self):
        self.git(self.root, "branch", "-m", "feat/shift-plan")
        other = self.root / ".worktrees/feat/shift.plan"
        self.git(self.root, "worktree", "add", "-qb", "feat/shift.plan", str(other))
        ports = {"frontend": 24000}
        first = preview.Preview(self.root).urls(ports)["frontend"]
        second = preview.Preview(other).urls(ports)["frontend"]
        self.assertNotEqual(first, second)
        self.assertEqual(first, preview.Preview(self.root).urls(ports)["frontend"])
        self.assertEqual(second, preview.Preview(other).urls(ports)["frontend"])

    def test_concurrent_cold_starts_reserve_ports_before_the_servers_bind(self):
        other = self.root.with_name("separate clone")
        self.git(self.root, "clone", "-q", str(self.root), str(other))
        self.write(other, "docker/.env", "AI_PROVIDER_API_KEY=fixture\n")
        (other / "web-frontend/node_modules").mkdir(parents=True)
        self.addCleanup(self.run_preview, self.root, "down")
        self.addCleanup(self.run_preview, other, "down")

        # Keep the first preview between port selection and binding while the second starts.
        release_file = self.root / "artifacts/release-startup"
        delayed_start = FAKE_START_DEV.replace(
            "set -euo pipefail",
            "set -euo pipefail\nuntil [[ -f artifacts/release-startup ]]; do sleep 0.05; done",
        )
        self.write(self.root, "scripts/start_dev.sh", delayed_start, executable=True)
        with ThreadPoolExecutor(max_workers=1) as worker:
            first = worker.submit(self.run_preview, self.root, "up")
            try:
                first_state = self.root / "artifacts/preview/state.json"
                deadline = time.monotonic() + 10
                while not first_state.exists():
                    self.assertFalse(first.done())
                    self.assertLess(time.monotonic(), deadline, "The first preview did not select its ports")
                    time.sleep(0.05)
                first_ports = json.loads(first_state.read_text(encoding="utf-8"))["ports"].values()
                second_result = self.run_preview(other, "up")
                self.assertEqual(second_result.returncode, 0, second_result.stderr)
                second_state = other / "artifacts/preview/state.json"
                second_ports = json.loads(second_state.read_text(encoding="utf-8"))["ports"].values()
                self.assertTrue(set(first_ports).isdisjoint(second_ports))
            finally:
                release_file.touch()
            first_result = first.result(timeout=30)
            self.assertEqual(first_result.returncode, 0, first_result.stderr)
        for checkout in (self.root, other):
            status = self.run_preview(checkout, "status")
            self.assertEqual(status.returncode, 0, status.stdout + status.stderr)

    def install_dev_service_fixtures(self):
        launcher = (ROOT / "scripts/start_dev.sh").read_text(encoding="utf-8")
        self.write(self.root, "scripts/start_dev.sh", launcher, executable=True)
        for name, port_var in DEV_SERVICE_PORTS.items():
            self.write(self.root, f"scripts/{name}", FAKE_DEV_SERVICE.replace("@PORT@", port_var), executable=True)
        for endpoint in ("ready", "health", "ai-assistant"):
            self.write(self.root, f"artifacts/service-http/{endpoint}", "ready\n")

    def test_dev_launcher_starts_all_services_before_waiting_for_readiness(self):
        self.install_dev_service_fixtures()
        state = self.start(self.root)
        self.assertTrue(all(listening(port) for port in state["ports"].values()))

    def test_dev_launcher_stops_other_services_when_one_exits_during_startup(self):
        self.install_dev_service_fixtures()
        self.env["PREVIEW_TEST_FAIL_LAUNCHER"] = "start_ai_backend.sh"
        self.addCleanup(self.run_preview, self.root, "down")
        result = self.run_preview(self.root, "up")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertNotIn("Preview ready:", result.stdout)
        self.assertIn("AI backend exited during startup.", result.stderr)
        for name in DEV_SERVICE_PORTS:
            port = int((self.root / f"artifacts/{name}.port").read_text(encoding="utf-8"))
            self.assertFalse(listening(port))

    def test_readiness_line_without_listeners_does_not_report_success(self):
        self.write(
            self.root,
            "scripts/start_dev.sh",
            "#!/bin/sh\ntrap 'exit 0' TERM\necho 'Dev stack ready.'\nwhile true; do sleep 0.05; done\n",
            executable=True,
        )
        checkout = preview.Preview(self.root)
        self.addCleanup(self.run_preview, self.root, "down")
        with (
            mock.patch.dict(os.environ, self.env, clear=True),
            mock.patch.object(preview, "READY_TIMEOUT_SECONDS", 1),
            contextlib.redirect_stdout(io.StringIO()) as stdout,
            contextlib.redirect_stderr(io.StringIO()) as stderr,
        ):
            self.assertEqual(checkout.up("dev", live=False), 1)
        self.assertIn(preview.READY_LINE, stderr.getvalue())
        self.assertNotIn("Preview ready:", stdout.getvalue())
        self.assertIsNone(checkout.read_state())

    def wait_for_preview(self) -> subprocess.Popen:
        process = subprocess.Popen(
            [sys.executable, str(SCRIPT), "up", "--wait"],
            cwd=self.root,
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        self.addCleanup(self.run_preview, self.root, "down")
        self.addCleanup(process.kill)
        self.addCleanup(process.stdout.close)
        output = ""
        while "Waiting while the preview runs" not in output:
            line = process.stdout.readline()
            self.assertTrue(line, output)
            output += line
        return process

    def test_wait_stops_the_preview_with_its_task(self):
        process = self.wait_for_preview()
        state = json.loads((self.root / "artifacts/preview/state.json").read_text(encoding="utf-8"))
        self.assertTrue(all(listening(port) for port in state["ports"].values()))
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(timeout=60), 0)
        self.assertIn("Stopped the preview", process.stdout.read())
        self.assertFalse((self.root / "artifacts/preview/state.json").exists())
        self.assertFalse(any(listening(port) for port in state["ports"].values()))

        # Another command can stop the preview, and the waiting command then ends without an error.
        process = self.wait_for_preview()
        self.assertEqual(self.run_preview(self.root, "down").returncode, 0)
        self.assertEqual(process.wait(timeout=60), 0)
        self.assertIn("The preview was stopped", process.stdout.read())

    def test_wait_cancellation_during_handoff_and_after_replacement(self):
        checkout = preview.Preview(self.root)
        dev_state = {
            "mode": "dev",
            "environment": checkout.environment,
            "machine": checkout.machine,
            "pid": 123,
            "urls": {"frontend": "http://example.localhost"},
        }
        with (
            mock.patch.object(preview.Path, "cwd", return_value=self.root),
            mock.patch.object(preview, "Preview", return_value=checkout),
            mock.patch.object(preview.signal, "signal"),
            mock.patch.object(checkout, "dev_running", return_value=True),
            mock.patch.object(checkout, "dev_status", return_value=0),
            mock.patch.object(checkout, "check_docker"),
            mock.patch.object(checkout, "stop_dev") as stop_dev,
            mock.patch.object(checkout, "stop_compose") as stop_compose,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            with self.subTest("interrupt at the handoff"), mock.patch.object(checkout, "wait", side_effect=KeyboardInterrupt):
                checkout.write_state(dev_state)
                self.assertEqual(preview.main(["up", "--wait"]), 0)
                stop_dev.assert_called_once_with(dev_state)
                self.assertIsNone(checkout.read_state())

            replacements = (
                {**dev_state, "mode": "compose", "live": False},
                {**dev_state, "run_id": "replacement"},
            )
            for replacement in replacements:
                def replace_and_interrupt(_seconds, state=replacement):
                    checkout.write_state(state)
                    raise KeyboardInterrupt

                with (
                    self.subTest("interrupt after replacement", mode=replacement["mode"]),
                    mock.patch.object(preview.time, "sleep", side_effect=replace_and_interrupt),
                ):
                    checkout.write_state(dev_state)
                    self.assertEqual(preview.main(["up", "--wait"]), 130)
                    stop_dev.assert_called_once_with(dev_state)
                    stop_compose.assert_not_called()
                    self.assertEqual(checkout.read_state(), replacement)

    def test_cancelling_wait_during_startup_stops_the_preview(self):
        start_dev = FAKE_START_DEV.replace("echo 'Dev stack ready.'", "while true; do sleep 0.1; done")
        self.write(self.root, "scripts/start_dev.sh", start_dev, executable=True)
        self.addCleanup(self.run_preview, self.root, "down")
        state_file = self.root / "artifacts/preview/state.json"
        with subprocess.Popen(
            [sys.executable, str(SCRIPT), "up", "--wait"],
            cwd=self.root,
            env=self.env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ) as process:
            try:
                deadline = time.monotonic() + 10
                while not (self.root / "artifacts/fake-env.txt").exists():
                    self.assertIsNone(process.poll())
                    self.assertLess(time.monotonic(), deadline, "The preview did not start its servers")
                    time.sleep(0.05)
                state = json.loads(state_file.read_text(encoding="utf-8"))
                self.assertTrue(all(listening(port) for port in state["ports"].values()))
                process.send_signal(signal.SIGTERM)
                process.wait(timeout=30)
            finally:
                if process.poll() is None:
                    process.kill()
            self.assertFalse(state_file.exists())
            self.assertFalse(any(listening(port) for port in state["ports"].values()))

    def test_wait_needs_up_in_dev_mode(self):
        result = self.run_preview(self.root, "status", "--wait")
        self.assertEqual(result.returncode, 2)
        self.assertIn("--wait applies only to up in dev mode", result.stderr)

    def test_dev_preview_requires_linux_process_information(self):
        checkout = preview.Preview(self.root)
        with (
            mock.patch.object(preview.sys, "platform", "darwin"),
            mock.patch.object(checkout, "start_dev", return_value=0) as start,
        ):
            with self.assertRaisesRegex(SystemExit, r"Linux.+--mode compose"):
                checkout.up("dev", live=False)
            start.assert_not_called()
            checkout.write_state({"mode": "dev", "environment": checkout.environment, "machine": checkout.machine})
            for action in (checkout.status, checkout.down):
                with self.assertRaisesRegex(SystemExit, r"Linux.+--mode compose"):
                    action()

    def test_live_compose_preview_defaults_the_model_like_the_launcher(self):
        recorded = self.root / "artifacts/compose-env.txt"
        self.write(
            self.root,
            "docker/tests/browser_e2e_compose.sh",
            FAKE_COMPOSE_CONFIG_ID + f'printf "%s\\n" "$AI_PROVIDER_MODEL" "$AI_PROVIDER_BASE_URL" > "{recorded}"\nexit 1\n',
            executable=True,
        )
        env = {key: value for key, value in self.env.items() if not key.startswith("AI_PROVIDER_")}
        with (
            mock.patch.dict(os.environ, env, clear=True),
            mock.patch.object(preview, "in_container", return_value=False),
            mock.patch.object(preview.shutil, "which", return_value="/usr/bin/docker"),
            contextlib.redirect_stderr(io.StringIO()),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(preview.Preview(self.root).start_compose(live=True), 1)
            self.assertEqual(recorded.read_text(encoding="utf-8").splitlines(), ["local-model", "http://provider.invalid"])
            with mock.patch.dict(os.environ, {"AI_PROVIDER_MODEL": ""}):
                self.assertEqual(preview.Preview(self.root).start_compose(live=True), 1)
        self.assertEqual(recorded.read_text(encoding="utf-8").splitlines(), ["local-model", "http://provider.invalid"])

    def test_two_main_clones_get_separate_compose_projects(self):
        other = Path(self.temporary.name) / "other clone"
        other.mkdir()
        self.git(other, "init", "-q", "-b", "feat/demo")
        first, second = preview.Preview(self.root), preview.Preview(other)
        self.assertEqual(first.identity, second.identity)
        self.assertNotEqual(first.compose_project(), second.compose_project())
        self.assertEqual(first.compose_project(), preview.Preview(self.root).compose_project())

    def test_compose_preview_restarts_when_the_provider_mode_changes(self):
        checkout = preview.Preview(self.root)
        state = {"mode": "compose", "live": False}
        with (
            mock.patch.object(preview.Preview, "read_state", return_value=state),
            mock.patch.object(preview.Preview, "same_place", return_value=True),
            mock.patch.object(preview.Preview, "compose_port", return_value=24000),
            mock.patch.object(preview.Preview, "compose_status", return_value=0),
            mock.patch.object(preview.Preview, "start_compose", return_value=0) as start,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(checkout.up("compose", live=False), 0)
            start.assert_not_called()
            self.assertEqual(checkout.up("compose", live=True), 0)
            start.assert_called_once_with(True, state)

    def test_scripted_compose_preview_overrides_an_exported_live_mode(self):
        checkout = preview.Preview(self.root)
        self.write(
            self.root,
            "docker/tests/browser_e2e_compose.sh",
            FAKE_COMPOSE_CONFIG_ID + 'printf "%s\\n" "$BROWSER_E2E_PROVIDER" > artifacts/provider-mode\n'
            'echo http://127.0.0.1:24000\n',
            executable=True,
        )
        with (
            mock.patch.dict(os.environ, {"BROWSER_E2E_PROVIDER": "live"}),
            mock.patch.object(checkout, "check_docker"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(checkout.start_compose(live=False), 0)
        self.assertEqual((self.root / "artifacts/provider-mode").read_text(encoding="utf-8").strip(), "scripted")

    def test_live_compose_preview_restarts_when_effective_settings_change(self):
        checkout = preview.Preview(self.root)
        recorded = self.root / "artifacts/provider-model"
        self.write(
            self.root,
            "docker/tests/browser_e2e_compose.sh",
            FAKE_COMPOSE_CONFIG_ID + 'printf "%s\\n" "$AI_PROVIDER_MODEL" > artifacts/provider-model\n'
            'echo http://127.0.0.1:24000\n',
            executable=True,
        )
        env = {key: value for key, value in self.env.items() if not key.startswith("AI_PROVIDER_")}
        output = io.StringIO()
        with (
            mock.patch.dict(os.environ, env, clear=True),
            mock.patch.object(checkout, "check_docker"),
            mock.patch.object(checkout, "compose_port", return_value=24000),
            contextlib.redirect_stdout(output),
        ):
            self.assertEqual(checkout.up("compose", live=True), 0)
            self.assertEqual(checkout.status(), 0)
            self.assertEqual(recorded.read_text(encoding="utf-8").strip(), "local-model")
            self.write(self.root, "docker/.env.staging", "AI_PROVIDER_MODEL=updated-model\n")
            self.assertEqual(checkout.status(), preview.EXIT_STALE)
            self.assertIn("up --mode compose --live", output.getvalue())
            self.assertEqual(checkout.up("compose", live=True), 0)
            self.assertEqual(recorded.read_text(encoding="utf-8").strip(), "updated-model")
            with mock.patch.dict(os.environ, {"AI_PROVIDER_MODEL": "exported-model"}):
                self.assertEqual(checkout.status(), preview.EXIT_STALE)
                self.assertEqual(checkout.up("compose", live=True), 0)
                self.assertEqual(recorded.read_text(encoding="utf-8").strip(), "exported-model")
                self.assertEqual(checkout.status(), 0)
            self.assertEqual(checkout.up("compose", live=True), 0)
            with mock.patch.dict(os.environ, {"AI_MAX_CONCURRENT_REQUESTS": "2"}):
                self.assertEqual(checkout.status(), preview.EXIT_STALE)
                self.assertEqual(checkout.up("compose", live=True), 0)
                token = checkout.read_state()["token"]
                with mock.patch.dict(os.environ, {"REVIEW_UNRELATED_EXPORT": "fixture"}):
                    self.assertEqual(checkout.up("compose", live=True), 0)
                self.assertEqual(checkout.read_state()["token"], token)

    def test_compose_does_not_reuse_state_after_an_incomplete_replacement(self):
        checkout = preview.Preview(self.root)
        self.write(
            self.root,
            "docker/tests/browser_e2e_compose.sh",
            FAKE_COMPOSE_CONFIG_ID + 'printf "%s\\n" "$E2E_AI_TOKEN" > artifacts/actual-token\n'
            '[ ! -f artifacts/fail-port-query ] || exit 1\n'
            'echo http://127.0.0.1:24000\n',
            executable=True,
        )
        fail_port_query = self.root / "artifacts/fail-port-query"
        with (
            mock.patch.object(checkout, "check_docker"),
            mock.patch.object(checkout, "compose_port", return_value=24000),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(checkout.up("compose", live=False), 0)
            old_token = checkout.read_state()["token"]
            fail_port_query.touch()
            self.assertEqual(checkout.up("compose", live=True), 1)
            fail_port_query.unlink()
            self.assertEqual(checkout.status(), preview.EXIT_STALE)
            self.assertEqual(checkout.up("compose", live=False), 0)
        active_token = (self.root / "artifacts/actual-token").read_text(encoding="utf-8").strip()
        self.assertNotEqual(active_token, old_token)
        self.assertEqual(checkout.read_state()["token"], active_token)

    def test_foreign_pending_compose_state_without_ports_is_preserved(self):
        checkout = preview.Preview(self.root)
        pending = {"mode": "compose", "environment": "host", "machine": "another-host", "pending": True, "ports": {}}
        checkout.write_state(pending)
        with self.assertRaisesRegex(SystemExit, "another-host"):
            checkout.status()
        self.assertEqual(checkout.read_state(), pending)

    def test_compose_mode_needs_the_host(self):
        if not Path("/.dockerenv").exists():
            self.skipTest("Runs only in a dev container.")
        result = self.run_preview(self.root, "up", "--mode", "compose")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Run this command on the host", result.stderr)


if __name__ == "__main__":
    unittest.main()
