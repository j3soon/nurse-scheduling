#!/usr/bin/env python3
"""Start, check, or stop a preview of this checkout on its own ports and localhost name."""

# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

from __future__ import annotations

import argparse
import contextlib
import errno
import fcntl
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

PORT_BASE = 20000
PORT_BLOCKS = 1000
PORT_STRIDE = 10
SERVICES = ("frontend", "optimizer", "ai")
READY_LINE = "Dev stack ready."
COMPOSE_LAUNCHER = "docker/tests/browser_e2e_compose.sh"
# Covers the startup limits in scripts/start_dev.sh, which are 30, 600, and 60 seconds.
READY_TIMEOUT_SECONDS = 750
STOP_TIMEOUT_SECONDS = 20
# The dev servers reload other source files. Changes under these paths need a restart.
RESTART_PATHS = (
    "core/pyproject.toml",
    "core/uv.lock",
    "docker/e2b/",
    "scripts/preview_worktree.py",
    "scripts/start_",
    "web-frontend/bun.lock",
    "web-frontend/next.config.ts",
    "web-frontend/package.json",
)
# A preview copies only the AI provider and E2B settings from an env file. Other production settings, such as
# Sentry, Mailgun, tunnel tokens, and capacity limits, stay out, so the preview runs the checkout's code defaults.
PREVIEW_SETTING_PREFIXES = ("AI_PROVIDER_", "E2B_")
# Each preview names its own template.
PREVIEW_SETTING_EXCLUDED = frozenset({"E2B_TEMPLATE"})
EXIT_NOT_RUNNING = 1
EXIT_STALE = 3


def git(root: Path, *args: str, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, env=env, check=False)
    if result.returncode:
        raise SystemExit(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout.strip()


def in_container() -> bool:
    return Path("/.dockerenv").exists()


def check_dev_platform() -> None:
    if sys.platform != "linux" or not Path("/proc/self/stat").is_file():
        raise SystemExit("Dev previews require Linux with /proc mounted. On this host, use up --mode compose.")


def main_clone(root: Path) -> Path:
    common = Path(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    return common.parent if common.name == ".git" else root


def checkout_identity(root: Path) -> str:
    """Name the checkout by its path in the main clone, which stays the same on the host and in Docker."""
    try:
        return root.relative_to(main_clone(root)).as_posix() or "."
    except ValueError:
        return root.as_posix()


def slug_for(branch: str, checkout_id: str) -> str:
    """Return a DNS label that names this checkout under localhost."""
    label = re.sub(r"[^a-z0-9]+", "-", branch.lower()).strip("-") or "checkout"
    limit = 63 - len(checkout_id) - 1
    return f"{label[:limit].rstrip('-')}-{checkout_id}"


def port_is_free(port: int) -> bool:
    """Check both loopback addresses, because browsers may try either one for a localhost name."""
    for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            probe = socket.socket(family, socket.SOCK_STREAM)
        except OSError:
            continue
        with probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind((address, port))
            except OSError as error:
                if family == socket.AF_INET6 and error.errno == errno.EADDRNOTAVAIL:
                    continue
                return False
    return True


def port_candidates(identity: str, preferred: dict[str, int] | None):
    if preferred and set(preferred) == set(SERVICES):
        yield preferred
    start = int(hashlib.sha256(identity.encode()).hexdigest()[:8], 16) % PORT_BLOCKS
    for offset in range(PORT_BLOCKS):
        base = PORT_BASE + (start + offset) % PORT_BLOCKS * PORT_STRIDE
        yield {service: base + index for index, service in enumerate(SERVICES)}


@contextlib.contextmanager
def reserve_ports(identity: str, preferred: dict[str, int] | None = None, is_free=port_is_free):
    """Keep other preview launches out of the chosen port block until the services bind."""
    for ports in port_candidates(identity, preferred):
        # A fourth loopback port acts as the lock across checkouts and host-network containers.
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as reservation:
            try:
                reservation.bind(("127.0.0.1", ports["frontend"] + len(SERVICES)))
            except OSError as error:
                if error.errno != errno.EADDRINUSE:
                    raise
                continue
            if all(is_free(port) for port in ports.values()):
                yield ports
                return
    raise SystemExit(f"No free preview ports between {PORT_BASE} and {PORT_BASE + PORT_BLOCKS * PORT_STRIDE - 1}.")


def working_tree_id(root: Path) -> str:
    """Hash every file Git would see, including uncommitted and untracked files, without touching the index."""
    index = Path(git(root, "rev-parse", "--path-format=absolute", "--git-path", "index"))
    with tempfile.TemporaryDirectory() as temporary:
        temporary_index = Path(temporary) / "index"
        if index.exists():
            # Keep the modification time, so that Git still rechecks files edited in the same second as the index.
            shutil.copy2(index, temporary_index)
        env = {**os.environ, "GIT_INDEX_FILE": str(temporary_index)}
        git(root, "add", "--all", env=env)
        return git(root, "write-tree", env=env)


def changed_paths(root: Path, old_tree: str, new_tree: str) -> list[str]:
    if old_tree == new_tree:
        return []
    return git(root, "diff", "--name-only", old_tree, new_tree).splitlines()


def needs_restart(paths: list[str]) -> list[str]:
    """Uvicorn reloads only Python files. The backends read other package files, such as prompts, at import."""
    return [
        path
        for path in paths
        if any(path == prefix or path.startswith(prefix) for prefix in RESTART_PATHS)
        or (path.startswith("core/nurse_scheduling/") and not path.endswith(".py"))
    ]


def file_digest(path: Path | None) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest() if path and path.is_file() else ""


def settings_digest(settings: dict[str, str]) -> str:
    return hashlib.sha256(json.dumps(settings, sort_keys=True).encode()).hexdigest()


def template_alias(root: Path) -> str:
    """Name the AI sandbox template by its content, so a preview never replaces another template."""
    digest = hashlib.sha256()
    for name in ("build_template.py", "e2b.Dockerfile"):
        digest.update(file_digest(root / "docker/e2b" / name).encode())
    return f"nurse-scheduling-ai-sandbox-preview-{digest.hexdigest()[:12]}"


def find_env_source(root: Path) -> Path | None:
    """Prefer AI_ENV_FILE, then the staging file, then docker/.env, each in the checkout before the main clone."""
    configured = os.environ.get("AI_ENV_FILE")
    if configured:
        return Path(configured)
    for name in ("docker/.env.staging", "docker/.env"):
        for base in dict.fromkeys((root, main_clone(root))):
            if (base / name).is_file():
                return base / name
    return None


def setting_names(env_file: Path) -> list[str]:
    pattern = re.compile(r"^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)=", re.MULTILINE)
    return list(dict.fromkeys(pattern.findall(env_file.read_text(encoding="utf-8"))))


def preview_settings(env_file: Path) -> dict[str, str]:
    names = tuple(
        name
        for name in setting_names(env_file)
        if name.startswith(PREVIEW_SETTING_PREFIXES) and name not in PREVIEW_SETTING_EXCLUDED
    )
    return read_env_values(env_file, names)


def effective_provider_settings(settings: dict[str, str]) -> dict[str, str]:
    effective = settings.copy()
    effective.update({
        name: value for name, value in os.environ.items() if name.startswith(PREVIEW_SETTING_PREFIXES)
    })
    effective["AI_PROVIDER_MODEL"] = effective.get("AI_PROVIDER_MODEL") or "local-model"
    return effective


def render_preview_env(source: Path, settings: dict[str, str]) -> str:
    lines = [
        f"# Generated by scripts/preview_worktree.py from {source}.",
        "# Each up rewrites this file. Export a variable to override it.",
        *(f"{name}={shlex.quote(value)}" for name, value in sorted(settings.items())),
    ]
    return "\n".join(lines) + "\n"


def read_env_values(env_file: Path, names: tuple[str, ...]) -> dict[str, str]:
    """Read settings the way the AI launcher does, by sourcing the file in Bash."""
    # -e stops at an error in the file, as the AI launcher does, instead of returning partial settings.
    script = 'set -ea; source "$1" >/dev/null; set +a; shift; for name; do printf "%s\\0" "${!name-}"; done'
    result = subprocess.run(["bash", "-c", script, "_", str(env_file), *names], capture_output=True, check=False)
    if result.returncode:
        # Name only the lines. Bash error text can quote a secret value from the file.
        lines = sorted(set(re.findall(r": line (\d+): ", result.stderr.decode())), key=int)
        where = f" Bash reported an error on line {', '.join(lines)}." if lines else ""
        raise SystemExit(f"Could not load {env_file}.{where} Fix the file, then rerun.")
    values = result.stdout.decode().split("\0")[: len(names)]
    return {name: value for name, value in zip(names, values, strict=True) if value}


def process_stat(pid: int) -> list[str] | None:
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
    except OSError:
        return None
    return stat.rsplit(")", 1)[1].split()


def alive(pid: int) -> bool:
    """Treat a zombie as gone. A container init may never reap a preview's launcher."""
    stat = process_stat(pid)
    return stat is not None and stat[0] not in {"Z", "X"}


def session_of(pid: int) -> int | None:
    stat = process_stat(pid)
    return int(stat[3]) if stat else None


def descends_from(pid: int, ancestor: int) -> bool:
    """Check the session and the parent chain, because a server may start its own session."""
    if session_of(pid) == ancestor:
        return True
    while pid > 1:
        stat = process_stat(pid)
        if stat is None:
            return False
        pid = int(stat[1])
        if pid == ancestor:
            return True
    return False


def runs_in_checkout(pid: int, root: Path) -> bool:
    """Check that the process works in this checkout, not in a linked worktree inside it."""
    try:
        cwd = Path(os.readlink(f"/proc/{pid}/cwd"))
    except OSError:
        return False
    checkout = next((path for path in (cwd, *cwd.parents) if (path / ".git").exists()), None)
    return checkout == root


def session_members(session: int) -> list[int]:
    members = []
    for entry in Path("/proc").iterdir():
        if entry.name.isdigit() and session_of(int(entry.name)) == session and alive(int(entry.name)):
            members.append(int(entry.name))
    return members


def listening_inodes(port: int) -> set[str]:
    inodes = set()
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            rows = Path(table).read_text(encoding="utf-8").splitlines()[1:]
        except OSError:
            continue
        for row in rows:
            fields = row.split()
            if fields[3] == "0A" and int(fields[1].rsplit(":", 1)[1], 16) == port:
                inodes.add(fields[9])
    return inodes


def port_listeners(port: int) -> set[int] | None:
    """Return the visible processes that listen on a port, or None when nothing listens."""
    inodes = listening_inodes(port)
    if not inodes:
        return None
    targets = {f"socket:[{inode}]" for inode in inodes}
    listeners = set()
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            for fd in (entry / "fd").iterdir():
                with contextlib.suppress(FileNotFoundError):
                    if os.readlink(fd) in targets:
                        listeners.add(int(entry.name))
                        break
        except OSError:
            continue
    return listeners


def owned_listeners(port: int, launcher: int) -> bool:
    listeners = port_listeners(port)
    return bool(listeners) and all(descends_from(pid, launcher) for pid in listeners)


def dev_run_id(state: dict) -> str:
    return state.get("run_id") or str(state["pid"])


class Preview:
    def __init__(self, root: Path):
        self.root = root
        self.state_dir = root / "artifacts/preview"
        self.state_file = self.state_dir / "state.json"
        self.env_file = root / "docker/.env.preview"
        self.identity = checkout_identity(root)
        self.branch = git(root, "branch", "--show-current")
        self.environment = "dev container" if in_container() else "host"
        self.machine = socket.gethostname()
        self.attached_run_id: str | None = None

    def read_state(self) -> dict | None:
        try:
            return json.loads(self.state_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def write_state(self, state: dict) -> None:
        self.write_private(self.state_file, json.dumps(state, indent=2))

    @staticmethod
    def write_private(path: Path, text: str) -> None:
        """Replace a file that only the owner can read, because it can hold tokens or keys."""
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.tmp")
        temporary.unlink(missing_ok=True)
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
            file.write(text)
        temporary.replace(path)

    def dev_settings(self) -> tuple[Path, dict[str, str]]:
        """Return the source and settings for docker/.env.preview."""
        source = find_env_source(self.root)
        if source is None or not source.is_file():
            raise SystemExit(
                "The AI backend needs its provider settings. Create docker/.env.staging or docker/.env "
                "in the main clone, or set AI_ENV_FILE."
            )
        return source, {**preview_settings(source), "E2B_TEMPLATE": template_alias(self.root)}

    def same_place(self, state: dict) -> bool:
        return state.get("environment") == self.environment and state.get("machine") == self.machine

    def lock(self):
        self.state_dir.mkdir(parents=True, exist_ok=True)
        handle = (self.state_dir / "lock").open("w")
        fcntl.flock(handle, fcntl.LOCK_EX)
        return handle

    def stop_leftovers(self, ports: dict[str, int]) -> None:
        """Stop servers from an earlier preview of this checkout that outlived their launcher."""
        leftovers = {pid for port in ports.values() for pid in port_listeners(port) or () if runs_in_checkout(pid, self.root)}
        for pid in leftovers:
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGTERM)
        deadline = time.monotonic() + STOP_TIMEOUT_SECONDS
        while any(alive(pid) for pid in leftovers) and time.monotonic() < deadline:
            time.sleep(0.2)
        for pid in leftovers:
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)

    def urls(self, ports: dict[str, int]) -> dict[str, str]:
        # Share the same hostname across restarts and when the checkout is mounted in Docker.
        identity_file = self.state_dir / "hostname-id"
        try:
            checkout_id = identity_file.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            checkout_id = secrets.token_hex(6)
            self.write_private(identity_file, checkout_id + "\n")
        hostname = f"{slug_for(self.branch, checkout_id)}.localhost"
        return {service: f"http://{hostname}:{port}" for service, port in ports.items()}

    def revision(self) -> tuple[str, str]:
        return git(self.root, "rev-parse", "HEAD"), working_tree_id(self.root)

    def describe_revision(self, head: str, tree: str) -> str:
        clean = git(self.root, "rev-parse", f"{head}^{{tree}}") == tree
        return head[:12] if clean else f"{head[:12]} plus uncommitted changes"

    # Dev mode

    def dev_running(self, state: dict) -> bool:
        pid = state.get("pid")
        if not isinstance(pid, int) or session_of(pid) != pid or not alive(pid):
            return False
        try:
            command = Path(f"/proc/{pid}/cmdline").read_bytes()
        except OSError:
            return False
        return b"start_dev.sh" in command

    def check_tools(self) -> None:
        missing = []
        if shutil.which("bun") is None:
            missing.append("bun")
        venv = self.root / "core/.venv/bin/uvicorn"
        if not venv.exists() and shutil.which("uvicorn") is None:
            missing.append("uvicorn")
        # scripts/start_postgres.sh finds the server tools for the chat history through pg_config.
        if shutil.which("pg_config") is None:
            missing.append("the PostgreSQL server tools")
        if missing:
            advice = (
                "Rebuild the dev image."
                if in_container()
                else "Run ./scripts/setup_env.sh and install the PostgreSQL server, or use --mode compose."
            )
            raise SystemExit(f"Missing {', '.join(missing)}. {advice}")

    def install_frontend(self, log) -> None:
        """Install the frontend packages when they are missing or the package files changed since the last install."""
        frontend = self.root / "web-frontend"
        marker = self.state_dir / "frontend-packages.sha256"
        digest = "".join(file_digest(frontend / name) for name in ("package.json", "bun.lock"))
        if (frontend / "node_modules").is_dir() and marker.is_file() and marker.read_text(encoding="utf-8") == digest:
            return
        print("Installing frontend dependencies in this checkout.", flush=True)
        result = subprocess.run(
            ["bun", "install", "--frozen-lockfile"], cwd=frontend, stdout=log, stderr=subprocess.STDOUT, check=False
        )
        if result.returncode:
            raise SystemExit(f"bun install failed. See {self.relative(self.state_dir / 'dev.log')}.")
        marker.write_text(digest, encoding="utf-8")

    def start_dev(self, previous: dict | None) -> int:
        self.check_tools()
        source, settings = self.dev_settings()
        self.write_private(self.env_file, render_preview_env(source, settings))
        if previous and previous.get("mode") == "dev":
            self.stop_leftovers(previous["ports"])
        self.state_dir.mkdir(parents=True, exist_ok=True)
        with (self.state_dir / "dev.log").open("ab") as log:
            self.install_frontend(log)
        with reserve_ports(self.identity, (previous or {}).get("ports")) as ports:
            # A restart keeps the waiter attached. An explicit down removes the run.
            self.attached_run_id = dev_run_id(previous) if previous else secrets.token_hex(16)
            return self.launch_dev(ports, source, settings_digest(effective_provider_settings(settings)))

    def launch_dev(self, ports: dict[str, int], source: Path, env_digest: str) -> int:
        urls = self.urls(ports)
        token = secrets.token_urlsafe(24)
        env = {
            **os.environ,
            "AI_ENV_FILE": str(self.env_file),
            "DEV_FRONTEND_PORT": str(ports["frontend"]),
            "DEV_OPTIMIZER_PORT": str(ports["optimizer"]),
            "DEV_AI_PORT": str(ports["ai"]),
            # The launcher keeps these exported values over the environment file.
            "AI_AUTH_TOKEN": token,
            "AI_AUTH_TOKENS": "",
            "AI_AUTH_REQUIRED": "true",
            "AI_COOKIE_SECURE": "0",
            "NEXT_PUBLIC_AI_API_URL": urls["ai"],
            "NEXT_PUBLIC_DEV_AI_TOKEN": token,
            "NEXT_PUBLIC_OPTIMIZE_API_URL": urls["optimizer"],
            "NEXT_PUBLIC_DISABLE_HOSTED_OPTIMIZE_API": "1",
        }
        log_path = self.state_dir / "dev.log"
        head, tree = self.revision()
        state = {
            "mode": "dev",
            "environment": self.environment,
            "machine": self.machine,
            "checkout": str(self.root),
            "run_id": self.attached_run_id,
            "ports": ports,
            "urls": urls,
            "head": head,
            "tree": tree,
            "env_source": str(source),
            "env_digest": env_digest,
            "started_at": int(time.time()),
        }
        process = None
        ready = False
        try:
            with log_path.open("ab") as log:
                log.write(f"\n=== Preview started at {time.strftime('%Y-%m-%d %H:%M:%S')} ===\n".encode())
                log.flush()
                offset = log.tell()
                process = subprocess.Popen(
                    [str(self.root / "scripts/start_dev.sh")],
                    cwd=self.root,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            state["pid"] = process.pid
            self.write_state(state)
            print(f"Starting the dev preview of {self.branch or self.identity} in the {self.environment}.", flush=True)
            deadline = time.monotonic() + READY_TIMEOUT_SECONDS
            while process.poll() is None and time.monotonic() < deadline:
                with log_path.open("rb") as log:
                    log.seek(offset)
                    declared_ready = READY_LINE.encode() in log.read()
                if declared_ready and all(owned_listeners(port, process.pid) for port in ports.values()):
                    self.report_ready(state)
                    ready = True
                    return 0
                time.sleep(0.5)
        finally:
            if process is not None and not ready:
                state["pid"] = process.pid
                self.stop_dev(state)
                self.state_file.unlink(missing_ok=True)
        print(f"The preview did not start. Last lines of {self.relative(log_path)}:", file=sys.stderr)
        with log_path.open("rb") as log:
            log.seek(offset)
            tail = log.read().decode(errors="replace").splitlines()[-30:]
        print("\n".join(tail), file=sys.stderr)
        return 1

    def stop_dev(self, state: dict) -> None:
        pid = state["pid"]
        if self.dev_running(state):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGTERM)
        deadline = time.monotonic() + STOP_TIMEOUT_SECONDS
        while session_members(pid) and time.monotonic() < deadline:
            time.sleep(0.2)
        for member in session_members(pid):
            with contextlib.suppress(ProcessLookupError):
                os.kill(member, signal.SIGKILL)
        self.stop_leftovers(state["ports"])

    def report_ready(self, state: dict) -> None:
        urls = state["urls"]
        log = self.relative(self.state_dir / "dev.log")
        print("Preview ready:")
        print(f"  App:          {urls['frontend']}/")
        print(f"  AI Assistant: {urls['frontend']}/ai-assistant")
        print(f"  Optimizer:    {urls['optimizer']}")
        print(f"  AI backend:   {urls['ai']}")
        print("The app lists this optimizer in the Backend table and uses this AI backend with its token.")
        forwards = " ".join(f"-L {port}:127.0.0.1:{port}" for port in state["ports"].values())
        print(f"Another computer: ssh -N {forwards} USER@HOST, then open the same URLs.")
        print(f"Revision: {self.describe_revision(state['head'], state['tree'])}")
        print(f"Logs: {log}")
        print("Stop: scripts/preview_worktree.py down")

    def dev_status(self, state: dict) -> int:
        if not self.dev_running(state):
            print("The dev preview is not running.")
            return EXIT_NOT_RUNNING
        healthy = True
        names = {"frontend": "App", "optimizer": "Optimizer", "ai": "AI backend"}
        for service, port in state["ports"].items():
            listeners = port_listeners(port)
            if listeners is None:
                status, healthy = "not listening", False
            elif listeners and all(descends_from(pid, state["pid"]) for pid in listeners):
                status = "served by this preview"
            else:
                status, healthy = "served by another process", False
            print(f"  {names[service] + ':':11} {state['urls'][service]}  {status}")
        head, tree = self.revision()
        changed = changed_paths(self.root, state["tree"], tree)
        restart = needs_restart(changed)
        try:
            source, provider_settings = self.dev_settings()
            env_changed = settings_digest(effective_provider_settings(provider_settings)) != state.get("env_digest")
        except SystemExit:
            source, env_changed = None, True
        print(f"Started from: {self.describe_revision(state['head'], state['tree'])}")
        if not changed and not env_changed:
            print("Current: no changes since the start.")
        elif restart or env_changed:
            settings = f"the AI settings in {self.relative(source)} or the shell" if source else "the missing AI settings"
            reasons = restart + ([settings] if env_changed else [])
            print(f"Current: {self.describe_revision(head, tree)}. Restart for: {', '.join(reasons)}.")
            print("Run scripts/preview_worktree.py up to restart it.")
            return EXIT_STALE
        else:
            print(
                f"Current: {self.describe_revision(head, tree)}. The dev servers reloaded {len(changed)} changed files."
            )
        return 0 if healthy else EXIT_STALE

    # Compose mode

    def compose_project(self) -> str:
        """Name the project by the checkout's absolute path, so that two clones never share one.

        Compose previews run only on the host, where the path stays the same for up, status, and down.
        """
        return f"preview-{hashlib.sha256(str(self.root).encode()).hexdigest()[:12]}"

    def compose_port(self) -> int | None:
        project = f"nurse-browser-e2e-{self.compose_project()}"
        result = subprocess.run(
            [
                "docker",
                "ps",
                "--filter",
                f"label=com.docker.compose.project={project}",
                "--filter",
                "label=com.docker.compose.service=frontend",
                "--format",
                "{{.Ports}}",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        match = re.search(r"127\.0\.0\.1:(\d+)->80/tcp", result.stdout)
        return int(match.group(1)) if match else None

    def check_docker(self) -> None:
        if in_container():
            raise SystemExit(
                "Compose previews build images with Docker on the host. "
                "Run this command on the host, or omit --mode compose."
            )
        if shutil.which("docker") is None:
            raise SystemExit("Compose previews need the docker command.")

    def compose_live_settings(self) -> dict[str, str]:
        source = find_env_source(self.root)
        settings = preview_settings(source) if source and source.is_file() else {}
        return effective_provider_settings({**settings, "E2B_TEMPLATE": template_alias(self.root)})

    def compose_environment(self, live: bool, token: str) -> dict[str, str]:
        settings = self.compose_live_settings() if live else {}
        return {
            **os.environ,
            **settings,
            "BROWSER_E2E_PROJECT": self.compose_project(),
            "BROWSER_E2E_PROVIDER": "live" if live else "scripted",
            "E2E_AI_TOKEN": token,
        }

    def compose_config_id(self, env: dict[str, str]) -> str:
        result = subprocess.run(
            [str(self.root / COMPOSE_LAUNCHER), "config-id"], cwd=self.root, env=env, capture_output=True, check=False
        )
        digest = result.stdout.decode(errors="replace").strip()
        if result.returncode or not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise SystemExit("Could not resolve the Compose preview configuration. Check Docker and the Compose settings.")
        return digest

    def start_compose(self, live: bool, previous: dict | None = None) -> int:
        self.check_docker()
        token = secrets.token_urlsafe(24)
        env = self.compose_environment(live, token)
        config_id = self.compose_config_id(env)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        head, tree = self.revision()
        state = {
            "mode": "compose",
            "environment": self.environment,
            "machine": self.machine,
            "checkout": str(self.root),
            "ports": (previous or {}).get("ports", {}),
            "head": head,
            "tree": tree,
            "live": live,
            "pending": True,
            "started_at": int(time.time()),
        }
        self.write_state(state)
        print(f"Building the Compose preview of {self.branch or self.identity}. This takes a few minutes.", flush=True)
        with (self.state_dir / "compose.log").open("ab") as log:
            result = subprocess.run(
                [str(self.root / COMPOSE_LAUNCHER), "up"],
                cwd=self.root,
                env=env,
                stdout=subprocess.PIPE,
                stderr=log,
                check=False,
            )
        match = re.search(r"^http://127\.0\.0\.1:(\d+)$", result.stdout.decode(), re.MULTILINE)
        port = int(match.group(1)) if result.returncode == 0 and match else None
        if port is None:
            print(
                f"The Compose preview did not start. See {self.relative(self.state_dir / 'compose.log')}.",
                file=sys.stderr,
            )
            return 1
        state.update(
            ports={"frontend": port},
            urls=self.urls({"frontend": port}),
            token=token,
            config_id=config_id,
            pending=False,
        )
        self.write_state(state)
        print("Preview ready:")
        print(f"  App:          {state['urls']['frontend']}/")
        print(f"  AI Assistant: {state['urls']['frontend']}/ai-assistant")
        print(f"The app uses its own /ai and /optimizer. Enter this AI token when asked: {token}")
        print(f"Revision: {self.describe_revision(head, tree)}")
        print("Stop: scripts/preview_worktree.py down")
        return 0

    def compose_status(self, state: dict) -> int:
        live = state.get("live", False)
        options = "--mode compose --live" if live else "--mode compose"
        if state.get("pending"):
            print(f"The last Compose startup did not finish. Run scripts/preview_worktree.py up {options} to retry.")
            return EXIT_STALE
        port = self.compose_port()
        if port is None:
            print("The Compose preview is not running.")
            return EXIT_NOT_RUNNING
        frontend = state["urls"]["frontend"].rsplit(":", 1)[0]
        print(f"  App: {frontend}:{port}/")
        print(f"  AI token: {state['token']}")
        head, tree = self.revision()
        print(f"Built from: {self.describe_revision(state['head'], state['tree'])}")
        settings_changed = self.compose_config_id(self.compose_environment(live, state["token"])) != state.get("config_id")
        if tree != state["tree"] or settings_changed:
            print(f"Current: {self.describe_revision(head, tree)}.")
            if settings_changed:
                print("The Compose configuration changed.")
            print(f"Run scripts/preview_worktree.py up {options} to rebuild it.")
            return EXIT_STALE
        print("Current: no changes since the build.")
        return 0

    def stop_compose(self, live: bool) -> None:
        env = {
            **os.environ,
            "BROWSER_E2E_PROJECT": self.compose_project(),
            "BROWSER_E2E_PROVIDER": "live" if live else "scripted",
        }
        subprocess.run(
            [str(self.root / COMPOSE_LAUNCHER), "down"], cwd=self.root, env=env, check=True
        )

    # Actions

    def relative(self, path: Path) -> str:
        try:
            return path.relative_to(self.root).as_posix()
        except ValueError:
            return str(path)

    def claim_state(self, state: dict | None) -> dict | None:
        """Return the state of a preview that this environment can manage, or None when none runs."""
        if state is None or self.same_place(state):
            return state
        # A dev container shares the host network, so a running preview still listens here.
        pending_compose = state.get("mode") == "compose" and state.get("pending")
        if pending_compose or any(port_listeners(port) is not None for port in state.get("ports", {}).values()):
            raise SystemExit(
                f"This preview runs in the {state.get('environment')} on {state.get('machine')}. "
                "Run this command there."
            )
        self.state_file.unlink(missing_ok=True)
        return None

    def up(self, mode: str, live: bool) -> int:
        if mode == "dev":
            check_dev_platform()
        state = self.claim_state(self.read_state())
        if state:
            if state["mode"] != mode:
                raise SystemExit(
                    f"A {state['mode']} preview runs. Stop it with scripts/preview_worktree.py down first."
                )
            if mode == "dev" and self.dev_running(state):
                if self.dev_status(state) == 0:
                    self.attached_run_id = dev_run_id(state)
                    print(f"The preview already runs. Open {state['urls']['frontend']}/ai-assistant")
                    return 0
                print("Restarting the preview.")
                self.stop_dev(state)
            elif (
                mode == "compose"
                and not state.get("pending")
                and state.get("live") == live
                and self.compose_port() is not None
                and self.compose_status(state) == 0
            ):
                print("The preview already runs.")
                return 0
        return self.start_dev(state) if mode == "dev" else self.start_compose(live, state)

    def status(self) -> int:
        state = self.claim_state(self.read_state())
        if state is None:
            print("No preview of this checkout runs.")
            return EXIT_NOT_RUNNING
        print(f"Preview of {self.branch or self.identity} ({state['mode']} mode, {state['environment']}):")
        if state["mode"] == "dev":
            check_dev_platform()
            return self.dev_status(state)
        return self.compose_status(state)

    def owns_dev_run(self, state: dict | None) -> bool:
        return (
            state is not None
            and state.get("mode") == "dev"
            and self.same_place(state)
            and self.attached_run_id == dev_run_id(state)
        )

    def wait(self) -> int:
        """Stay attached while the dev preview runs."""
        print("Waiting while the preview runs. Press Ctrl-C to stop it.", flush=True)
        while True:
            time.sleep(1)
            state = self.read_state()
            if self.owns_dev_run(state) and self.dev_running(state):
                continue
            # A restart by another up command holds the lock until the new preview runs.
            with self.lock():
                state = self.read_state()
                if not self.owns_dev_run(state):
                    print("The preview was stopped.")
                    return 0
                if not self.dev_running(state):
                    print(f"The preview stopped. See {self.relative(self.state_dir / 'dev.log')}.", file=sys.stderr)
                    return 1

    def down(self) -> int:
        state = self.claim_state(self.read_state())
        if state is None:
            print("No preview of this checkout runs.")
            return 0
        if state["mode"] == "dev":
            check_dev_platform()
            self.stop_dev(state)
            note = " Chat history stays in PostgreSQL. Stop it with scripts/start_postgres.sh --stop."
        else:
            self.check_docker()
            self.stop_compose(state.get("live", False))
            note = ""
        self.state_file.unlink(missing_ok=True)
        print(f"Stopped the preview.{note}")
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Preview this checkout on free ports and a per-checkout http://NAME.localhost URL, "
            "so previews from different worktrees run side by side."
        ),
    )
    parser.add_argument("action", choices=("up", "status", "down"))
    parser.add_argument(
        "--mode",
        choices=("dev", "compose"),
        default="dev",
        help="dev runs scripts/start_dev.sh (default). compose runs the browser E2E stack on the host.",
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Use the AI provider from docker/.env.staging or docker/.env in compose mode.",
    )
    parser.add_argument(
        "--wait",
        action="store_true",
        help="After up in dev mode, stay attached until the preview stops. Ctrl-C or SIGTERM stops the preview.",
    )
    args = parser.parse_args(argv)
    if args.wait and (args.action != "up" or args.mode != "dev"):
        parser.error("--wait applies only to up in dev mode.")

    def stop_on_signal(signum, frame):
        raise KeyboardInterrupt

    if args.wait:
        for signum in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(signum, stop_on_signal)
    root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel"))
    preview = Preview(root)
    print(f"Environment: {preview.environment} (/.dockerenv {'exists' if in_container() else 'is absent'})")
    try:
        with preview.lock():
            if args.action == "up":
                result = preview.up(args.mode, args.live)
            elif args.action == "status":
                return preview.status()
            else:
                return preview.down()
        return preview.wait() if args.wait and result == 0 else result
    except KeyboardInterrupt:
        if args.wait and preview.attached_run_id is not None:
            with preview.lock():
                if preview.owns_dev_run(preview.read_state()):
                    return preview.down()
        return 130


if __name__ == "__main__":
    sys.exit(main())
