"""Tests for the AI assistant service."""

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
import base64
import hashlib
import io
import json
import logging
import re
import subprocess
import threading
import time
from collections.abc import AsyncIterator, Sequence
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import ANY, AsyncMock
from uuid import uuid4

import httpx
import pytest
import yaml
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette import formparsers

from nurse_scheduling.ai import agent_session as agent_session_module
from nurse_scheduling.ai import sessions as sessions_module
from nurse_scheduling.ai.agent_session import (
    CANDIDATE_VALIDATION_ERROR,
    PROVIDER_ERROR,
    SANDBOX_COMMAND_TIMEOUT_ERROR,
    SANDBOX_RUN_TIMEOUT_ERROR,
)
from nurse_scheduling.ai.app import (
    OWNER_COOKIE,
    SERVICE_NAME,
    configure_request_logging,
    request_logger,
)
from nurse_scheduling.ai.app import create_app as create_ai_app
from nurse_scheduling.ai.config import AiSettings
from nurse_scheduling.ai.context import (
    ABORTED_RESPONSE_HISTORY,
    SCHEDULE_SPEC_CHANGED_EVENT,
    build_provider_messages,
    message_title,
    project_history,
    projected_history,
    removal_event,
    upload_event,
)
from nurse_scheduling.ai.history import ChatHistory
from nurse_scheduling.ai.optimizer import OPTIMIZER_TOOL, OptimizerArtifact, OptimizerError, OptimizerJobPayload
from nurse_scheduling.ai.pi.bash import BASH_TOOL
from nurse_scheduling.ai.pi.read import READ_TOOL
from nurse_scheduling.ai.provider import (
    ChatMessage,
    ProviderError,
    ProviderRetry,
    ResponseEnd,
    TextDelta,
    TokenUsage,
    ToolCallRequest,
)
from nurse_scheduling.ai.sandbox import CommandResult, SandboxError
from nurse_scheduling.ai.sandbox.fake import FakeSandboxBackend, FakeSandboxFactory
from nurse_scheduling.ai.transcript import (
    AgentMessage,
    AppEventEntry,
    AssistantMessage,
    ToolCall,
    ToolResultMessage,
    UserMessage,
)
from nurse_scheduling.ai.workspace import (
    SANDBOX_SYSTEM_PROMPT,
    WORKSPACE_SCHEDULE_SPEC,
    SandboxAttachment,
    SandboxCommandTimeoutError,
    SandboxTurnTimeoutError,
)
from nurse_scheduling.server.auth import AuthCredential

from .ai_test_helper import (
    SCHEDULE_BYTE_LIMIT,
    base_schedule_payload,
    optimizer_workbook_bytes,
    parse_schedule,
    schedule_spec_yaml,
)

PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
AI_AUTH_TOKEN = "ai-shared-test-token"
AI_AUTH_HEADERS = {"Authorization": f"Bearer {AI_AUTH_TOKEN}", "Accept": "text/event-stream"}
AI_AUTH_TOKENS = (
    AuthCredential(id="institution-a", token="institution-a-ai-token"),
    AuthCredential(id="person_b", token="person-b-ai-token"),
)


class AuthenticatedTestClient(TestClient):
    """Test client carrying the mandatory AI service credential by default."""

    def __init__(self, *args, **kwargs) -> None:
        headers = {**AI_AUTH_HEADERS, **kwargs.pop("headers", {})}
        super().__init__(*args, headers=headers, **kwargs)


@pytest.fixture(autouse=True)
def configured_sandbox_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """Give positive environment parsing tests the required sandbox settings."""
    monkeypatch.setenv("AI_AUTH_TOKEN", AI_AUTH_TOKEN)
    monkeypatch.delenv("AI_AUTH_REQUIRED", raising=False)
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "test-e2b-key")
    # Tests that configure a placeholder database URL stub the operations they inspect.
    for operation in (
        "save_session",
        "append_entries",
        "append_events",
        "stop_message",
        "message_stopped",
        "find_message",
        "load_session",
        "load_events",
        "load_file",
        "latest_optimizer",
    ):
        monkeypatch.setattr(ChatHistory, operation, lambda *_args, **_kwargs: None)


class FakeProvider:
    """Record chat prompts and reject summaries to exercise retention fallback."""

    def __init__(self, responses: list[list[str | Exception] | Exception] | None = None) -> None:
        self.responses = responses or [["Hello", " from AI"]]
        self.calls: list[list[ChatMessage]] = []
        self.offered_tools: object = None

    async def stream_events(self, messages: Sequence[ChatMessage], tools=None) -> AsyncIterator[TextDelta]:
        if messages and str(messages[0].get("content", "")).startswith("You are a context summarization assistant."):
            raise ProviderError("Summary unavailable in this test provider")
        self.calls.append(list(messages))
        self.offered_tools = tools
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        for delta in response:
            if isinstance(delta, Exception):
                raise delta
            yield TextDelta(delta)


def make_settings(**overrides: object) -> AiSettings:
    """Create isolated settings with small test-friendly limits."""
    values = {
        "provider_base_url": "https://provider.example/v1",
        "provider_api_key": "test-token",
        "provider_model": "test-model",
        "auth_token": AI_AUTH_TOKEN,
        "max_sessions": 10,
        "max_history_messages": 1000,
        "max_schedule_bytes": 1000,
        "max_concurrent_requests": 2,
        "cookie_secure": False,
    }
    values.update(overrides)
    return AiSettings(**values)


def create_test_app(*, settings: AiSettings, provider, sandbox_factory=None, optimizer_backend=None):
    """Create the app with a fake disposable sandbox unless a test supplies one."""
    return create_ai_app(
        settings=settings,
        provider=provider,
        sandbox_factory=sandbox_factory or FakeSandboxFactory(),
        optimizer_backend=optimizer_backend,
    )


def test_application_initializes_sentry_for_ai_service(monkeypatch):
    calls = []
    monkeypatch.setattr(
        "nurse_scheduling.ai.app.init_sentry",
        lambda version, *, app, api_version: calls.append((version, app, api_version)),
    )
    monkeypatch.setattr("nurse_scheduling.ai.app.configure_service_logging", lambda _logger: calls.append("logging"))

    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: "v0.2.0-572-gbecfc27fb644")
    app = create_test_app(settings=make_settings(), provider=FakeProvider())

    assert calls == [(app.state.app_version, "ai-backend", app.version), "logging"]
    assert app.state.app_version == "v0.2.0-572-gbecfc27fb644"
    assert app.version == "1.0.0"


def test_application_tags_sentry_request_address(monkeypatch):
    requests = []
    monkeypatch.setattr("nurse_scheduling.sentry.tag_client_address", requests.append)
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    assert client.get("/health").status_code == 200
    assert [request.url.path for request in requests] == ["/health"]


@pytest.mark.parametrize(
    ("frontend_version", "backend_version", "mismatch"),
    [
        ("v0.4.3", "v0.4.3", False),
        ("v0.4.2", "v0.4.3", True),
        ("v0.4.3-dirty", "v0.4.3-dirty", True),
        (None, "v0.4.3", False),
    ],
)
def test_frontend_build_version_reports_a_mismatch_once_per_session(
    frontend_version, backend_version, mismatch, monkeypatch, caplog
):
    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: backend_version)
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    with AuthenticatedTestClient(app) as client:
        body = {"schedule_spec_yaml": schedule_spec_yaml()}
        if frontend_version is not None:
            body["frontend_version"] = frontend_version
        created = client.post("/v1/sessions", json=body)
        assert created.status_code == 201
        session_id = created.json()["id"]
        session = app.state.session_store.get(session_id)
        assert session.frontend_version == frontend_version
        response = client.post(
            f"/v1/sessions/{session_id}/messages",
            json={"message": "Hello", "message_id": "version-message", "frontend_version": frontend_version},
            headers={"Accept": "application/json"},
        )
        assert response.status_code == 202

    errors = [record for record in caplog.records if record.levelno == logging.ERROR]
    assert len(errors) == int(mismatch)
    if mismatch:
        assert errors[0].frontend_version == frontend_version
        assert errors[0].backend_version == backend_version
        assert session_id in errors[0].message


@pytest.mark.parametrize("queued", [False, True], ids=["foreground", "queued"])
def test_chat_requests_report_the_frontend_build_after_session_creation(queued, monkeypatch, caplog):
    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: "v0.4.3")
    provider = FakeProvider()
    app = create_test_app(settings=make_settings(), provider=provider)
    with AuthenticatedTestClient(app) as client:
        session_id = client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()}).json()["id"]
        session = app.state.session_store.get(session_id)
        if queued:
            session.begin_run()
        response = client.post(
            f"/v1/sessions/{session_id}/messages" + ("/queue" if queued else ""),
            json={"message": "Hello", "message_id": "version-message", "frontend_version": "v0.4.2"},
            headers={"Accept": "application/json"},
        )
        assert response.status_code == 202
        assert session.frontend_version == "v0.4.2"
        if queued:
            assert provider.calls == []
    assert "frontend_version=v0.4.2 backend_version=v0.4.3" in caplog.text


@pytest.mark.parametrize("queued", [False, True], ids=["foreground", "queued"])
def test_chat_timezone_comes_from_the_frontend_and_updates_later_requests(queued):
    provider = FakeProvider()
    app = create_test_app(settings=make_settings(), provider=provider)
    with AuthenticatedTestClient(app) as client:
        created = client.post(
            "/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml(), "frontend_timezone": "Asia/Taipei"}
        )
        assert created.status_code == 201
        session_id = created.json()["id"]
        session = app.state.session_store.get(session_id)
        assert session.frontend_timezone == "Asia/Taipei"
        if queued:
            session.begin_run()
        response = client.post(
            f"/v1/sessions/{session_id}/messages" + ("/queue" if queued else ""),
            json={"message": "Hello", "message_id": "timezone-message", "frontend_timezone": "America/Los_Angeles"},
        )
        assert response.status_code in {200, 202}
        assert session.frontend_timezone == "America/Los_Angeles"
        if queued:
            assert session.snapshot.frontend_timezone == "Asia/Taipei"
        else:
            assert provider.calls[0][-1] == {"role": "user", "content": "Hello"}
        assert session.recovery_state()["frontend_timezone"] == "America/Los_Angeles"


@pytest.mark.parametrize("timezone", ["No/Such_Zone", "../../etc/passwd", ""], ids=["unknown", "path", "empty"])
def test_invalid_frontend_timezone_is_rejected_without_creating_a_session(timezone):
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    with AuthenticatedTestClient(app) as client:
        response = client.post(
            "/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml(), "frontend_timezone": timezone}
        )
        assert response.status_code == 422
        assert app.state.session_store._sessions == {}


def test_application_lifespan_runs_sandbox_cleanup_supervision():
    class LifecycleFactory(FakeSandboxFactory):
        starts = 0
        stops = 0

        async def start_cleanup(self) -> None:
            self.starts += 1

        async def stop_cleanup(self) -> None:
            self.stops += 1

    factory = LifecycleFactory()
    with AuthenticatedTestClient(
        create_test_app(settings=make_settings(), provider=FakeProvider(), sandbox_factory=factory)
    ) as client:
        assert client.get("/health").status_code == 200
        assert factory.starts == 1

    assert factory.stops == 1


def test_e2b_template_is_built_before_ai_server_is_ready(monkeypatch):
    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: "v0.0.0-test")
    calls = []
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.E2BSandboxFactory.start_cleanup", AsyncMock())
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.E2BSandboxFactory.stop_cleanup", AsyncMock())
    monkeypatch.setattr(
        "nurse_scheduling.ai.sandbox.e2b.subprocess.run", lambda *args, **kwargs: calls.append((args, kwargs))
    )

    settings = make_settings(sandbox_backend="e2b", e2b_api_key="test-e2b-key", e2b_template="test-template")
    with AuthenticatedTestClient(create_ai_app(settings=settings, provider=FakeProvider())) as client:
        assert client.get("/ready").status_code == 200

    assert len(calls) == 1
    args, kwargs = calls[0]
    build_script = Path(args[0][1])
    assert build_script.name == "build_template.py"
    assert build_script.parent.name == "e2b"
    assert build_script.parent.parent.name == "docker"
    assert kwargs["check"] is True
    assert kwargs["env"]["E2B_API_KEY"] == "test-e2b-key"
    assert kwargs["env"]["E2B_TEMPLATE"] == "test-template"


def test_e2b_template_build_failure_prevents_startup(monkeypatch):
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.E2BSandboxFactory.start_cleanup", AsyncMock())
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.E2BSandboxFactory.stop_cleanup", AsyncMock())

    def fail_build(*_args, **_kwargs):
        raise subprocess.CalledProcessError(1, "build_template.py")

    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: "v0.0.0-test")
    monkeypatch.setattr("nurse_scheduling.ai.sandbox.e2b.subprocess.run", fail_build)
    settings = make_settings(sandbox_backend="e2b", e2b_api_key="test-e2b-key")
    with (
        pytest.raises(subprocess.CalledProcessError),
        AuthenticatedTestClient(create_ai_app(settings=settings, provider=FakeProvider())),
    ):
        pass


def test_ai_authentication_discovery_and_healthchecks_stay_public() -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200
    capabilities = client.get("/capabilities")
    assert capabilities.status_code == 200
    assert capabilities.json()["auth"] == {"required": True, "scheme": "bearer"}


@pytest.mark.parametrize(
    ("method", "path", "json_body"),
    [
        ("post", "/v1/sessions", {"schedule_spec_yaml": "description: test"}),
        ("post", "/v1/sessions/missing/messages", {"message": "Hello"}),
        ("get", "/v1/sessions/missing/events", None),
        ("post", "/v1/sessions/missing/stop", None),
        ("get", "/v1/sessions/missing/optimizations/opt-missing/xlsx", None),
        ("post", "/v1/sessions/missing/messages/queue", {"message_id": "queued-1", "message": "Hello"}),
        ("put", "/v1/sessions/missing/schedule_spec", {"schedule_spec_yaml": "description: changed"}),
    ],
)
def test_ai_session_routes_require_authentication(method: str, path: str, json_body: dict | None) -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    response = client.request(method, path, json=json_body)

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json()["detail"] == "Backend credentials are required."


def test_ai_session_routes_reject_invalid_credentials_and_accept_the_configured_token() -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    rejected = client.post(
        "/v1/sessions",
        headers={"Authorization": "Bearer wrong-ai-token"},
        json={"schedule_spec_yaml": "description: test"},
    )
    accepted = client.post(
        "/v1/sessions",
        headers=AI_AUTH_HEADERS,
        json={"schedule_spec_yaml": "description: test"},
    )

    assert rejected.status_code == 401
    assert rejected.json()["detail"] == "Backend credentials are invalid."
    assert accepted.status_code == 201


def test_ai_cors_preflight_allows_the_authorization_header() -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    response = client.options(
        "/v1/sessions",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )

    assert response.status_code == 200
    allowed = response.headers["access-control-allow-headers"].lower()
    assert "authorization" in allowed


def test_ai_cors_preflight_allows_resuming_background_events() -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    response = client.options(
        "/v1/sessions/example/events",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization,last-event-id",
        },
    )

    assert response.status_code == 200
    allowed = response.headers["access-control-allow-headers"].lower()
    assert "authorization" in allowed
    assert "last-event-id" in allowed


def test_ai_generated_api_docs_are_disabled() -> None:
    client = TestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    for path in ("/openapi.json", "/docs", "/redoc"):
        assert client.get(path, headers=AI_AUTH_HEADERS).status_code == 404


def create_session(client: TestClient, schedule_spec_yaml: str = "description: test") -> str:
    """Create a session and return its public UUID."""
    response = client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml})
    assert response.status_code == 201
    return response.json()["id"]


def upload_files(client: TestClient, session_id: str, *files: tuple[str, bytes, str]) -> list[str]:
    """Upload files to a session and return their retained IDs."""
    response = client.post(f"/v1/sessions/{session_id}/uploads", files=[("files", file) for file in files])
    assert response.status_code == 201
    return [item["id"] for item in response.json()]


def test_active_session_drains_all_queued_steering_messages() -> None:
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    owner = client.cookies[OWNER_COOKIE]
    snapshot = app.state.session_store.begin(session_id, owner)

    first_response = client.post(
        f"/v1/sessions/{session_id}/messages/queue",
        json={"message_id": "queued-1", "message": "Focus on P2 instead."},
    )
    second_response = client.post(
        f"/v1/sessions/{session_id}/messages/queue",
        json={"message_id": "queued-2", "message": "Also compare P3."},
    )

    assert first_response.status_code == second_response.status_code == 202
    assert app.state.session_store.take_steering(session_id, False) == [
        ("queued-1", "Focus on P2 instead."),
        ("queued-2", "Also compare P3."),
    ]
    app.state.session_store.abort(session_id, snapshot)


def test_message_request_logs_question_to_stdout(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="nurse_scheduling.ai.requests")
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Hello"})

    assert response.status_code == 200
    output = caplog.text
    assert f'AI request started session_id={session_id} question_chars=5 question="Hello" files=0' in output


def test_question_previews_can_be_turned_off_without_silencing_the_logger(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="nurse_scheduling.ai.requests")
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(request_log_enabled=False), provider=FakeProvider())
    )
    session_id = create_session(client)

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Hello"})

    assert response.status_code == 200
    # Chat text must be suppressible, and the logger must stay usable for real problems.
    assert "Hello" not in caplog.text
    assert "AI request started" not in caplog.text
    request_logger.warning("still reported")
    assert "still reported" in caplog.text


def test_request_logging_leaves_an_operator_configured_root_alone() -> None:
    root_handler = logging.StreamHandler(io.StringIO())
    logging.getLogger().addHandler(root_handler)
    try:
        configure_request_logging(True)
        assert request_logger.handlers == []
        assert request_logger.level == logging.INFO
    finally:
        logging.getLogger().removeHandler(root_handler)


def test_message_request_log_flattens_and_truncates_long_questions(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="nurse_scheduling.ai.requests")
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)
    question = f"First line\n{'x' * 250}"

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": question})

    assert response.status_code == 200
    output = caplog.text
    assert "question_chars=261" in output
    assert 'question="First line ' in output
    assert "\\n" not in output
    assert f'{"x" * 186}..."' in output
    assert "x" * 187 not in output


def test_secure_ai_owner_cookie_allows_cross_site_frontends() -> None:
    client = TestClient(
        create_test_app(settings=make_settings(cookie_secure=True), provider=FakeProvider()),
        base_url="https://testserver",
    )

    response = client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"}, headers=AI_AUTH_HEADERS)

    assert response.status_code == 201
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=none" in cookie
    assert "Secure" in cookie


def test_insecure_local_ai_owner_cookie_stays_same_site() -> None:
    client = TestClient(create_test_app(settings=make_settings(cookie_secure=False), provider=FakeProvider()))

    response = client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"}, headers=AI_AUTH_HEADERS)

    assert response.status_code == 201
    cookie = response.headers["set-cookie"]
    assert "SameSite=strict" in cookie
    assert "Secure" not in cookie


def exchange(question: str, answer: str) -> list[AgentMessage]:
    """Return the transcript entries one completed question and answer commit."""
    return [UserMessage(question), AssistantMessage(answer)]


def parse_sse(
    response_text: str, *, include_model_input: bool = False, include_response_end: bool = False
) -> list[tuple[str, dict[str, str]]]:
    """Parse the small SSE subset emitted by the service.

    Model inputs and response boundaries are checked and omitted unless the test requests them.
    """
    events: list[tuple[str, dict[str, str]]] = []
    for block in response_text.strip().split("\n\n"):
        lines = block.splitlines()
        if not any(line.startswith("event: ") for line in lines):
            continue
        event_type = next(line.removeprefix("event: ") for line in lines if line.startswith("event: "))
        data = next(json.loads(line.removeprefix("data: ")) for line in lines if line.startswith("data: "))
        events.append((event_type, data))
    for index, (event_type, data) in enumerate(events):
        if event_type == "model_input":
            assert index > 0 and events[index - 1][0] == "run_start"
        if event_type == "response_end":
            assert data["stop_reason"] in {"stop", "tool_use", "length", "error", "aborted"}
            assert "context_note" not in data or isinstance(data["context_note"], str)
    return [
        event
        for event in events
        if (include_model_input or event[0] != "model_input") and (include_response_end or event[0] != "response_end")
    ]


def test_compatibility_reader_recovers_after_a_replay_gap():
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    app.state.session_event_stream._max_events = 1
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    session = app.state.session_store._sessions[session_id]

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Explain"})

    assert response.status_code == 200
    resets = [data for kind, data in parse_sse(response.text) if kind == "session_reset"]
    assert resets
    assert resets[-1]["active_run_id"] is None
    assert any(item["type"] == "done" for item in resets[-1]["events"])
    assert not session.active


@pytest.mark.parametrize("wait_stage", ["provider", "command"])
def test_client_disconnect_leaves_the_run_active_until_explicit_stop(wait_stage: str, monkeypatch) -> None:
    saved = []
    monkeypatch.setattr(ChatHistory, "start_run", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(ChatHistory, "finish_run", lambda _self, *args, **_kwargs: saved.append(args))

    async def exercise() -> tuple[FakeSandboxBackend | None, bool, bool, list[AgentMessage]]:
        operation_started = asyncio.Event()
        operation_cancelled = asyncio.Event()

        async def wait_until_cancelled() -> None:
            operation_started.set()
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                operation_cancelled.set()
                raise

        class WaitingProvider:
            async def stream_events(self, _messages, tools=None):
                if wait_stage == "provider":
                    await wait_until_cancelled()
                    return
                yield ToolCallRequest((ToolCall("call-1", BASH_TOOL, '{"command":"sleep 30"}'),))

        async def command_handler(*_args) -> CommandResult:
            await wait_until_cancelled()
            return CommandResult("", "", 0)

        factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=command_handler))
        app = create_test_app(
            settings=make_settings(history_postgres_url="test"),
            provider=WaitingProvider(),
            sandbox_factory=factory,
        )
        session = app.state.session_store.create("browser-owner", schedule_spec_yaml())
        request_events: asyncio.Queue[dict[str, object]] = asyncio.Queue()
        await request_events.put(
            {
                "type": "http.request",
                "body": json.dumps({"message": "Wait for me"}).encode(),
                "more_body": False,
            }
        )
        response_started = asyncio.Event()

        async def receive() -> dict[str, object]:
            return await request_events.get()

        async def send(message: dict[str, object]) -> None:
            if message["type"] == "http.response.start":
                response_started.set()

        path = f"/v1/sessions/{session.id}/messages"
        scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [
                (b"authorization", f"Bearer {AI_AUTH_TOKEN}".encode()),
                (b"content-type", b"application/json"),
                (b"accept", b"text/event-stream"),
                (b"cookie", f"{OWNER_COOKIE}=browser-owner".encode()),
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
        request_task = asyncio.create_task(app(scope, receive, send))
        await asyncio.wait_for(operation_started.wait(), timeout=1)
        await asyncio.wait_for(response_started.wait(), timeout=1)
        await request_events.put({"type": "http.disconnect"})
        await asyncio.wait_for(request_task, timeout=1)

        assert session.active
        assert not operation_cancelled.is_set()
        app.state.runs.stop(session.id)
        await app.state.runs.close()
        backend = factory.created[0] if factory.created else None
        return backend, operation_cancelled.is_set(), session.active, list(session.transcript)

    backend, operation_cancelled, session_active, history = asyncio.run(exercise())

    assert operation_cancelled
    if wait_stage == "provider":
        assert backend is None
    else:
        assert backend is not None
        assert backend.closed
        assert backend.close_calls == 1
    assert not session_active
    # The interrupted prompt stays for a follow-up. Its sandbox work does not.
    responses = (
        [AssistantMessage("", "tool_use", tool_calls=(ToolCall("call-1", BASH_TOOL, '{"command":"sleep 30"}'),))]
        if wait_stage == "command"
        else []
    )
    assert history == [
        UserMessage("Wait for me"),
        *responses,
        *(
            [ToolResultMessage("call-1", BASH_TOOL, "No result provided. The tool exchange was interrupted.", False)]
            if responses
            else []
        ),
        AssistantMessage("", "aborted"),
        AppEventEntry(ABORTED_RESPONSE_HISTORY),
    ]
    assert len(saved) == 1
    assert saved[0][1] == "cancelled"


def test_stop_endpoint_cancels_an_active_assistant_turn() -> None:
    async def exercise() -> tuple[int, bool, list[tuple[str, dict[str, str]]]]:
        started = asyncio.Event()
        cancelled = asyncio.Event()

        class WaitingProvider:
            async def stream_events(self, _messages, tools=None):
                yield TextDelta("Partial answer.")
                started.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    cancelled.set()
                    raise
                yield TextDelta("unreachable")

        app = create_test_app(settings=make_settings(), provider=WaitingProvider())
        transport = httpx.ASGITransport(app=app)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=transport,
                base_url="http://testserver",
                headers=AI_AUTH_HEADERS,
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            turn = asyncio.create_task(
                client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Keep working"})
            )
            await asyncio.wait_for(started.wait(), timeout=1)
            stopped = await client.post(f"/v1/sessions/{session_id}/stop")
            await asyncio.wait_for(cancelled.wait(), timeout=1)
            response = await turn
            return stopped.status_code, app.state.session_store._sessions[session_id].active, parse_sse(response.text)

    status_code, session_active, events = asyncio.run(exercise())

    assert status_code == 202
    assert not session_active
    assert any(name == "context_usage" for name, _ in events)
    events = [entry for entry in events if entry[0] != "context_usage"]
    # Stop is a typed terminal outcome, not synthetic answer text.
    assert events[0][0] == "run_start"
    assert events[1] == ("model_selection", {"model": "test-model", "reasoning": "default", "run_id": ANY})
    assert events[2] == ("delta", {"text": "Partial answer.", "run_id": events[-1][1]["run_id"]})
    assert events[-1][0] == "stopped"
    assert [name for name, _ in events].count("stopped") == 1


def test_a_stopped_prompt_stays_in_context_for_the_next_run() -> None:
    async def exercise() -> tuple[list[AgentMessage], list[ChatMessage]]:
        started = asyncio.Event()

        class StoppableProvider:
            def __init__(self) -> None:
                self.calls: list[list[ChatMessage]] = []

            async def stream_events(self, messages, tools=None):
                self.calls.append(list(messages))
                if len(self.calls) == 1:
                    yield TextDelta("I renamed P1 to")
                    started.set()
                    await asyncio.Event().wait()
                yield TextDelta("Renaming P2.")

        provider = StoppableProvider()
        app = create_test_app(settings=make_settings(), provider=provider)
        transport = httpx.ASGITransport(app=app)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=transport,
                base_url="http://testserver",
                headers=AI_AUTH_HEADERS,
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            turn = asyncio.create_task(
                client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P1."})
            )
            await asyncio.wait_for(started.wait(), timeout=1)
            await client.post(f"/v1/sessions/{session_id}/stop")
            await turn
            transcript = list(app.state.session_store._sessions[session_id].transcript)
            await client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P2 instead."})
            return transcript, provider.calls[1]

    transcript, follow_up_prompt = asyncio.run(exercise())

    assert transcript == [
        UserMessage("Rename P1."),
        AssistantMessage("I renamed P1 to", "aborted"),
        AppEventEntry(ABORTED_RESPONSE_HISTORY),
    ]
    assert follow_up_prompt[1:] == [
        ChatMessage(role="user", content="Rename P1."),
        ChatMessage(role="user", content=ABORTED_RESPONSE_HISTORY),
        ChatMessage(role="user", content="Rename P2 instead."),
    ]


def test_an_answer_cut_off_by_the_output_limit_is_saved_with_its_stop_reason() -> None:
    class TruncatingProvider:
        async def stream_events(self, _messages, tools=None):
            yield TextDelta("The first half")
            yield ResponseEnd("length")

    app = create_test_app(settings=make_settings(), provider=TruncatingProvider())
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)

    events = parse_sse(
        client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Explain."}).text, include_response_end=True
    )

    assert [name for name, _ in events] == [
        "run_start",
        "model_selection",
        "delta",
        "truncated",
        "response_end",
        "context_usage",
        "done",
    ]
    assert app.state.session_store._sessions[session_id].transcript == [
        UserMessage("Explain."),
        AssistantMessage("The first half", "length"),
    ]


def test_stop_cancels_background_turn_waiting_behind_foreground_turn() -> None:
    async def exercise() -> tuple[int, bool, int, bool]:
        foreground_started = asyncio.Event()
        foreground_cancelled = asyncio.Event()

        class WaitingProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def stream_events(self, _messages, tools=None):
                self.calls += 1
                foreground_started.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    foreground_cancelled.set()
                    raise
                yield TextDelta("unreachable")

        provider = WaitingProvider()
        app = create_test_app(settings=make_settings(), provider=provider)
        transport = httpx.ASGITransport(app=app)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=transport,
                base_url="http://testserver",
                headers=AI_AUTH_HEADERS,
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            foreground = asyncio.create_task(
                client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Keep working"})
            )
            await asyncio.wait_for(foreground_started.wait(), timeout=1)
            background = asyncio.create_task(
                app.state.session_optimizer._on_completion(session_id, "Review the optimizer result.", None)
            )
            await asyncio.sleep(0)

            stopped = await client.post(f"/v1/sessions/{session_id}/stop")
            await asyncio.wait_for(foreground_cancelled.wait(), timeout=1)
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(background, timeout=1)
            await asyncio.gather(foreground, return_exceptions=True)
            return (
                stopped.status_code,
                app.state.session_store._sessions[session_id].active,
                provider.calls,
                app.state.runs.busy(session_id),
            )

    status_code, session_active, provider_calls, lock_held = asyncio.run(exercise())

    assert status_code == 202
    assert not session_active
    assert provider_calls == 1
    assert not lock_held


def test_stop_before_stream_registration_cancels_the_reserved_turn(monkeypatch: pytest.MonkeyPatch) -> None:
    async def exercise() -> None:
        waiting_for_artifact = asyncio.Event()
        release_artifact = asyncio.Event()
        provider = FakeProvider()
        app = create_test_app(settings=make_settings(), provider=provider)
        original_artifact = app.state.session_optimizer.latest_result_artifact

        async def delayed_artifact(_session_id: str) -> None:
            waiting_for_artifact.set()
            await release_artifact.wait()

        monkeypatch.setattr(app.state.session_optimizer, "latest_result_artifact", delayed_artifact)
        transport = httpx.ASGITransport(app=app)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=transport,
                base_url="http://testserver",
                headers=AI_AUTH_HEADERS,
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            turn = asyncio.create_task(client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Stop now"}))
            await asyncio.wait_for(waiting_for_artifact.wait(), timeout=1)
            owner = app.state.runs._runs[session_id][0]
            stopped = await client.post(f"/v1/sessions/{session_id}/stop")
            release_artifact.set()
            await asyncio.gather(turn, return_exceptions=True)
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(owner.wait(), timeout=1)
            session = app.state.session_store._sessions[session_id]
            assert stopped.status_code == 202
            assert not session.active
            assert provider.calls == []
            assert session.transcript == [
                UserMessage("Stop now"),
                AssistantMessage("", "aborted"),
                AppEventEntry(ABORTED_RESPONSE_HISTORY),
            ]
            monkeypatch.setattr(app.state.session_optimizer, "latest_result_artifact", original_artifact)
            retried = await client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Retry"})
            assert parse_sse(retried.text)[-1][0] == "done"
            assert provider.calls[0][1:3] == [
                {"role": "user", "content": "Stop now"},
                {"role": "user", "content": ABORTED_RESPONSE_HISTORY},
            ]

    asyncio.run(exercise())


def test_disconnect_before_stream_iteration_does_not_cancel_execution(monkeypatch) -> None:
    saved = []
    monkeypatch.setattr(ChatHistory, "start_run", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(ChatHistory, "finish_run", lambda _self, *args, **_kwargs: saved.append(args))

    async def exercise() -> bool:
        app = create_test_app(settings=make_settings(history_postgres_url="test"), provider=FakeProvider())
        session = app.state.session_store.create("browser-owner", schedule_spec_yaml())
        request_events: asyncio.Queue[dict[str, object]] = asyncio.Queue()
        await request_events.put(
            {
                "type": "http.request",
                "body": json.dumps({"message": "Do not start"}).encode(),
                "more_body": False,
            }
        )
        await request_events.put({"type": "http.disconnect"})

        async def receive() -> dict[str, object]:
            return await request_events.get()

        async def send(_message: dict[str, object]) -> None:
            # Let the queued disconnect cancel response startup before iteration.
            await asyncio.sleep(0)

        path = f"/v1/sessions/{session.id}/messages"
        scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [
                (b"authorization", f"Bearer {AI_AUTH_TOKEN}".encode()),
                (b"content-type", b"application/json"),
                (b"accept", b"text/event-stream"),
                (b"cookie", f"{OWNER_COOKIE}=browser-owner".encode()),
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }

        await app(scope, receive, send)
        while app.state.runs.busy(session.id):
            await asyncio.sleep(0)
        return session.active

    assert not asyncio.run(exercise())
    assert len(saved) == 1
    assert saved[0][1] == "completed"


def test_health_and_streamed_schedule_question() -> None:
    provider = FakeProvider()
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider))

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["service_name"] == SERVICE_NAME

    session_id = create_session(client, "people:\n  - id: Alice\n")
    response = client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "Who works Monday?"},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(response.text)
    run_id = events[-1][1]["run_id"]
    assert isinstance(run_id, str) and run_id
    assert [entry for entry in events if entry[0] != "context_usage"] == [
        ("run_start", {"trigger": "user", "run_id": run_id}),
        ("model_selection", {"model": "test-model", "reasoning": "default", "run_id": run_id}),
        ("delta", {"text": "Hello from AI", "run_id": run_id}),
        ("done", {"run_id": run_id}),
    ]
    usage = [data for name, data in events if name == "context_usage"][-1]
    assert usage["used_chars"] == 97 and usage["max_chars"] == 64_000_000
    assert usage["used_tokens"] > 0
    prompt = provider.calls[0]
    assert prompt[-1] == {"role": "user", "content": "Who works Monday?"}
    # Schedule facts require a tool read.
    system_prompt = " ".join(prompt[0]["content"].split())
    assert "Alice" not in system_prompt
    assert "schedule-spec.yaml is available at /workspace/schedule-spec.yaml" in system_prompt


def test_valid_owner_cookie_lifetime_is_refreshed() -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    owner = "b6d00cf8-1c7b-49b6-ab06-e162a54de489"
    client.cookies.set(OWNER_COOKIE, owner)

    response = client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"})

    assert response.status_code == 201
    set_cookie = response.headers["set-cookie"]
    assert f"{OWNER_COOKIE}={owner}" in set_cookie
    assert "Max-Age=2592000" in set_cookie


def test_invalid_owner_cookie_is_not_reflected() -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    client.cookies.set(OWNER_COOKIE, "browser-supplied-owner")

    response = client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"})

    assert response.status_code == 201
    set_cookie = response.headers["set-cookie"]
    assert "browser-supplied-owner" not in set_cookie
    assert "Max-Age=2592000" in set_cookie


def test_capabilities_report_configured_attachment_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("nurse_scheduling.ai.app.get_app_version", lambda: "v0.4.2-backend")
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(
                max_attachment_files=5,
                max_attachment_bytes=4321,
                max_attachment_total_bytes=12345,
            ),
            provider=FakeProvider(),
        )
    )

    response = client.get("/capabilities")

    assert response.status_code == 200
    assert response.json() == {
        "app_version": "v0.4.2-backend",
        "model_selection": True,
        "saved_chat_export": False,
        "file_attachments": {
            "enabled": True,
            "max_files": 5,
            "max_bytes_per_file": 4321,
            "max_bytes_per_session": 12345,
            "retained": True,
        },
        "session_retention_seconds": 2592000,
        "auth": {"required": True, "scheme": "bearer"},
    }


def test_session_status_reports_sliding_lifetime_without_refreshing_it(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 100.0
    real_monotonic = time.monotonic
    monkeypatch.setattr(sessions_module, "time", SimpleNamespace(monotonic=lambda: now, time=time.time))
    assert time.monotonic is real_monotonic
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(session_ttl_seconds=20), provider=FakeProvider())
    )
    session_id = create_session(client)

    now = 105.0
    first = client.get(f"/v1/sessions/{session_id}")
    now = 110.0
    second = client.get(f"/v1/sessions/{session_id}")
    message = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Keep this chat active."})

    assert first.json() == {"expires_in_seconds": 15}
    assert second.json() == {"expires_in_seconds": 10}
    assert message.status_code == 200
    assert "Max-Age=20" in message.headers["set-cookie"]

    now = 120.0
    assert client.get(f"/v1/sessions/{session_id}").json() == {"expires_in_seconds": 10}

    now = 131.0
    expired = client.get(f"/v1/sessions/{session_id}")
    assert expired.status_code == 404
    assert expired.json()["detail"] == "Chat session not found."


def test_idle_and_expired_sessions_retain_no_turn_tasks(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 100.0
    monkeypatch.setattr(sessions_module, "time", SimpleNamespace(monotonic=lambda: now, time=time.time))
    app = create_test_app(settings=make_settings(session_ttl_seconds=20), provider=FakeProvider())
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)

    active = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Keep this chat active."})
    assert active.status_code == 200
    assert not app.state.runs.busy(session_id)

    now = 131.0
    assert client.get(f"/v1/sessions/{session_id}").status_code == 404
    assert app.state.runs._runs == {}

    unknown = client.post(f"/v1/sessions/{uuid4()}/messages", json={"message": "No such chat."})
    assert unknown.status_code == 404
    assert app.state.runs._runs == {}


def test_finishing_a_turn_keeps_the_deadline_set_when_it_started(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 100.0
    monkeypatch.setattr(sessions_module, "time", SimpleNamespace(monotonic=lambda: now, time=time.time))
    app = create_test_app(settings=make_settings(session_ttl_seconds=20), provider=FakeProvider())
    store = app.state.session_store
    owner = "b6d00cf8-1c7b-49b6-ab06-e162a54de489"
    session = store.create(owner, schedule_spec_yaml())

    now = 105.0
    revision = store.begin(session.id, owner)
    assert session.expires_at == 125.0

    now = 115.0
    assert store.finish(session.id, exchange("Question", "Answer"), snapshot=revision).run_saved
    assert session.expires_at == 125.0


def test_unchanged_schedule_renews_session_with_owner_cookie(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 100.0
    monkeypatch.setattr(sessions_module, "time", SimpleNamespace(monotonic=lambda: now, time=time.time))
    app = create_test_app(settings=make_settings(session_ttl_seconds=20), provider=FakeProvider())
    client = AuthenticatedTestClient(app)
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)

    now = 110.0
    response = client.put(f"/v1/sessions/{session_id}/schedule_spec", json={"schedule_spec_yaml": schedule})

    assert response.status_code == 204
    assert "Max-Age=20" in response.headers["set-cookie"]
    assert app.state.session_store.status(session_id, client.cookies.get(OWNER_COOKIE)) == 20


def test_upload_rejects_fields_other_than_files() -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)

    other_file_field = client.post(
        f"/v1/sessions/{session_id}/uploads",
        files={"images": ("ward.png", PNG_BYTES, "image/png")},
    )
    text_field = client.post(
        f"/v1/sessions/{session_id}/uploads",
        data={"message": "Question"},
        files={"files": ("ward.png", PNG_BYTES, "image/png")},
    )

    assert other_file_field.status_code == 422
    assert other_file_field.json()["detail"] == "Unexpected multipart field."
    assert text_field.status_code == 422
    assert text_field.json()["detail"] == "Unexpected multipart field."
    assert client.get(f"/v1/sessions/{session_id}/uploads").json() == []


def test_schema_errors_do_not_echo_binary_request_input() -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)

    responses = [
        client.post(f"/v1/sessions/{session_id}/{route}", files={"files": ("ward.png", PNG_BYTES, "image/png")})
        for route in ("messages", "messages/queue")
    ]

    for response in responses:
        assert response.status_code == 422
        assert response.json()["detail"] == [
            {
                "type": "model_attributes_type",
                "loc": ["body"],
                "msg": "Input should be a valid dictionary or object to extract fields from",
            }
        ]


def test_uploads_and_removals_are_history_messages_before_the_question() -> None:
    provider = FakeProvider([["Answer"], ["Again"]])
    app = create_test_app(settings=make_settings(), provider=provider)
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    upload_id, other_id = upload_files(
        client, session_id, ("notes.txt", b"notes", "text/plain"), ("other.txt", b"other", "text/plain")
    )
    assert client.delete(f"/v1/sessions/{session_id}/uploads/{other_id}").status_code == 204

    first = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Read"})
    second = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Read again"})

    notes = {"filename": "notes.txt", "path": f"/workspace/attachments/{upload_id}-notes.txt"}
    other = {"filename": "other.txt", "path": f"/workspace/attachments/{other_id}-other.txt"}
    uploaded = (
        "[App event] The user uploaded files. They stay in the workspace until the user removes them: "
        + json.dumps(
            [{**notes, "media_type": "text/plain", "bytes": 5}, {**other, "media_type": "text/plain", "bytes": 5}]
        )
    )
    removed = f"[App event] The user removed a file from the workspace: {json.dumps(other)}"
    # The question is sent as typed. Upload and removal events stay in history.
    assert provider.calls[0][1:] == [
        {"role": "user", "content": uploaded},
        {"role": "user", "content": removed},
        {"role": "user", "content": "Read"},
    ]
    assert provider.calls[1][1:4] == provider.calls[0][1:4]
    assert parse_sse(first.text, include_model_input=True)[1] == (
        "model_input",
        {
            "system": provider.calls[0][0]["content"],
            "schedule_spec_yaml": "description: test",
            "messages": [
                {"kind": "app", "index": 0, "content": uploaded, "title": "Files Uploaded"},
                {"kind": "app", "index": 1, "content": removed, "title": "File Removed"},
                {"kind": "question", "content": "Read"},
            ],
            "run_id": ANY,
        },
    )
    assert parse_sse(second.text, include_model_input=True)[1][1]["messages"] == [
        {"kind": "question", "content": "Read again"},
    ]


def test_every_app_event_and_status_line_has_a_chat_title() -> None:
    attachment = SandboxAttachment("ward.csv", "text/csv", b"a", id="file")
    events = {
        upload_event([attachment]): "Files Uploaded",
        removal_event(attachment, 1): "File Removed",
        SCHEDULE_SPEC_CHANGED_EVENT: "Schedule Spec Changed",
    }
    status = "[Current status]\nUploaded files not listed in this conversation: ward.csv"

    assert {message_title("app", content) for content in events} == set(events.values())
    assert all(message_title("app", content) == title for content, title in events.items())
    assert message_title("status", status) == "Unlisted Uploads"
    assert message_title("question", "[App event] typed by a user") is None


def test_arbitrary_file_is_available_in_the_disposable_sandbox() -> None:
    read_schedule = [ToolCallRequest((ToolCall("call_0", READ_TOOL, json.dumps({"path": WORKSPACE_SCHEDULE_SPEC})),))]
    provider = ScriptedToolProvider(read_schedule, [TextDelta("I inspected the custom file.")])
    factory = FakeSandboxFactory()
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(), provider=provider, sandbox_factory=factory)
    )
    session_id = create_session(client)
    upload_ids = upload_files(client, session_id, ("archive.custom", b"arbitrary bytes", "application/x-custom"))

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Inspect this custom file."})

    assert response.status_code == 200
    assert "I inspected the custom file." in response.text
    path = f"/workspace/attachments/{upload_ids[0]}-archive.custom"
    assert factory.created[0].files[path] == b"arbitrary bytes"
    assert path in provider.calls[0][1]["content"]
    assert "archive.custom" not in provider.calls[0][0]["content"]


@pytest.mark.parametrize(
    ("settings", "files", "expected_detail"),
    [
        (
            {"max_attachment_bytes": 3},
            [("files", ("archive.custom", b"data", "application/x-custom"))],
            "File attachment is too large.",
        ),
        (
            {"max_attachment_files": 2},
            [
                ("files", ("one.custom", b"1", "application/x-custom")),
                ("files", ("two.custom", b"2", "application/x-custom")),
                ("files", ("three.custom", b"3", "application/x-custom")),
            ],
            "Too many file attachments.",
        ),
    ],
)
def test_arbitrary_file_limits(
    settings: dict[str, object],
    files: list[tuple[str, tuple[str, bytes, str]]],
    expected_detail: str,
) -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(**settings), provider=FakeProvider()))
    session_id = create_session(client)

    response = client.post(f"/v1/sessions/{session_id}/uploads", files=files)

    assert response.status_code == 413
    assert response.json()["detail"] == expected_detail
    assert client.get(f"/v1/sessions/{session_id}/uploads").json() == []


def test_second_turn_keeps_only_system_message_at_beginning() -> None:
    provider = FakeProvider([["First answer"], ["Second answer"]])
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider))
    session_id = create_session(client, "description: current")

    first = client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "First question"},
    )
    second = client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "Follow up"},
    )

    assert first.status_code == 200
    assert second.status_code == 200
    assert {"role": "user", "content": "First question"} in provider.calls[1]
    assert {"role": "assistant", "content": "First answer"} in provider.calls[1]
    assert "schedule-spec.yaml is available at /workspace/schedule-spec.yaml" in provider.calls[1][0]["content"]
    assert provider.calls[1][0]["role"] == "system"
    assert all(message["role"] != "system" for message in provider.calls[1][1:])


@pytest.mark.parametrize(
    ("origin", "allowed"),
    [
        ("https://nursescheduling.org", True),
        ("https://staging.nursescheduling.org", True),
        ("http://localhost:3000", True),
        ("http://feat-preview.localhost:20000", False),
        ("http://a.b.localhost:3000", False),
        ("http://localhost.example.com:3000", False),
        ("http://192.168.0.117:3005", False),
        ("http://10.0.0.5:3000", False),
        ("http://172.20.0.3:3000", False),
        ("http://host.docker.internal:3000", False),
        ("http://nursescheduling.org", False),
        ("https://nursescheduling.org.example.com", False),
    ],
)
def test_ai_backend_allows_credentialed_requests_only_from_trusted_origins(origin: str, allowed: bool) -> None:
    # The secure owner cookie is SameSite=None, so any allowed origin could act with it.
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(cookie_secure=True), provider=FakeProvider())
    )

    response = client.options(
        "/capabilities",
        headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
    )

    assert (response.status_code == 200) is allowed
    assert (response.headers.get("access-control-allow-origin") == origin) is allowed


@pytest.mark.parametrize(
    ("origin", "allowed"),
    [
        ("http://feat-preview.localhost:20000", True),
        ("http://a.b.localhost:3000", False),
        ("http://localhost.example.com:3000", False),
    ],
)
def test_ai_backend_allows_preview_localhost_names_only_without_secure_cookies(origin: str, allowed: bool) -> None:
    # make_settings() uses plain cookies, as a worktree preview does.
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    response = client.options(
        "/capabilities",
        headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
    )

    assert (response.status_code == 200) is allowed


def test_session_uuid_alone_does_not_bypass_browser_ownership() -> None:
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    owner_client = AuthenticatedTestClient(app)
    other_client = AuthenticatedTestClient(app)
    session_id = create_session(owner_client)
    create_session(other_client)

    response = other_client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "Try another session"},
    )

    assert response.status_code == 404
    assert response.json()["detail"] == "Chat session not found."


def test_provider_failure_retains_safe_context_for_retry() -> None:
    private_error = "Traceback from /srv/provider.py: secret-token"
    provider = FakeProvider([["Provisional answer.", ProviderError(private_error)], ["Recovered"]])
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider))
    session_id = create_session(client)

    failed = client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "Failed question"},
    )
    recovered = client.post(
        f"/v1/sessions/{session_id}/messages",
        json={"message": "Retry"},
    )

    assert [entry for entry in parse_sse(failed.text) if entry[0] != "context_usage"] == [
        ("run_start", {"trigger": "user", "run_id": ANY}),
        ("model_selection", {"model": "test-model", "reasoning": "default", "run_id": ANY}),
        ("delta", {"text": "Provisional answer.", "run_id": ANY}),
        ("error", {"message": PROVIDER_ERROR, "run_id": ANY}),
    ]
    assert private_error not in failed.text
    assert recovered.status_code == 200
    recovered_prompt = json.dumps(provider.calls[1])
    assert "Failed question" in recovered_prompt
    assert ABORTED_RESPONSE_HISTORY in recovered_prompt
    assert "Provisional answer." not in recovered_prompt


def test_schedule_update_during_streaming_is_recorded_after_the_turn(monkeypatch) -> None:
    saved = []
    saved_entries = []

    def finish_run(_self, *args, entries=(), **_kwargs):
        saved.append(args)
        saved_entries.extend(entries)

    monkeypatch.setattr(ChatHistory, "start_run", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(
        ChatHistory, "append_entries", lambda _self, _session_id, entries: saved_entries.extend(entries)
    )
    monkeypatch.setattr(ChatHistory, "finish_run", finish_run)

    class ScheduleUpdatingProvider(FakeProvider):
        update_schedule_spec = lambda self: None

        async def stream_events(self, messages, tools=None):
            async for event in super().stream_events(messages, tools):
                yield event
            self.update_schedule_spec()

    provider = ScheduleUpdatingProvider([["Current answer."]])
    app = create_test_app(settings=make_settings(history_postgres_url="test"), provider=provider)
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    owner = client.cookies[OWNER_COOKIE]
    provider.update_schedule_spec = lambda: app.state.session_store.update_schedule_spec(
        session_id,
        owner,
        "description: updated concurrently",
    )

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Edit it"})

    assert [name for name, _ in parse_sse(response.text)][-1] == "done"
    assert saved[0][1] == "completed" and saved[0][4] is True
    # The answer joins the conversation, and the Schedule Spec change follows it.
    assert [(run_id is not None, entry) for _seq, run_id, entry in sorted(saved_entries)][-2:] == [
        (True, AssistantMessage("Current answer.")),
        (False, AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT)),
    ]
    assert app.state.session_store.get(session_id).schedule_spec_yaml == "description: updated concurrently"


@pytest.mark.parametrize(
    ("exception", "message"),
    [
        (SandboxTurnTimeoutError, SANDBOX_RUN_TIMEOUT_ERROR),
        (SandboxCommandTimeoutError, SANDBOX_COMMAND_TIMEOUT_ERROR),
    ],
)
def test_sandbox_timeout_does_not_expose_exception_details(exception, message) -> None:
    private_error = "Traceback from /srv/sandbox.py: internal-host"
    provider = FakeProvider([[exception(private_error)]])
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider))
    session_id = create_session(client)

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Wait"})

    assert [entry for entry in parse_sse(response.text) if entry[0] != "context_usage"] == [
        ("run_start", {"trigger": "user", "run_id": ANY}),
        ("model_selection", {"model": "test-model", "reasoning": "default", "run_id": ANY}),
        ("error", {"message": message, "run_id": ANY}),
    ]
    assert private_error not in response.text


def test_request_limits_are_enforced() -> None:
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=5),
            provider=FakeProvider(),
        )
    )
    schedule_response = client.post("/v1/sessions", json={"schedule_spec_yaml": "123456"})
    session_id = create_session(client, "ok")
    message_response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "123456"})

    assert schedule_response.status_code == 413
    assert schedule_response.json()["detail"] == "Schedule Spec is too large."
    assert message_response.status_code == 200


def test_long_question_reaches_the_provider_without_a_character_limit() -> None:
    provider = FakeProvider()
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider))
    session_id = create_session(client)
    question = "x" * 300_000

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": question})

    assert response.status_code == 200
    assert any(message.get("content") == question for message in provider.calls[0])


def test_environment_configuration_requires_a_provider_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AI_PROVIDER_API_KEY", raising=False)

    with pytest.raises(ValueError, match="AI_PROVIDER_API_KEY is required"):
        AiSettings.from_env()


def test_environment_configuration_allows_local_ai_without_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.delenv("AI_AUTH_TOKEN", raising=False)
    monkeypatch.delenv("AI_AUTH_TOKENS", raising=False)

    settings = AiSettings.from_env()
    client = TestClient(create_test_app(settings=settings, provider=FakeProvider()))

    assert settings.auth_required is False
    assert client.get("/capabilities").json()["auth"] == {"required": False, "scheme": "bearer"}
    assert client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"}).status_code == 201
    assert client.get("/docs").status_code == 200


@pytest.mark.parametrize(
    "token,error",
    [("short", "AI_AUTH_TOKEN must"), ("   ", "AI_AUTH_TOKEN or AI_AUTH_TOKENS")],
)
def test_required_ai_auth_rejects_an_unsafe_token(token: str, error: str) -> None:
    with pytest.raises(ValueError, match=error):
        create_test_app(settings=make_settings(auth_token=token, auth_required=True), provider=FakeProvider())


def test_required_ai_auth_rejects_a_missing_token() -> None:
    with pytest.raises(ValueError, match="AI_AUTH_REQUIRED is set, so AI_AUTH_TOKEN or AI_AUTH_TOKENS"):
        create_test_app(settings=make_settings(auth_token=None, auth_required=True), provider=FakeProvider())


def test_ai_routes_accept_each_identified_token_without_a_legacy_token(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO, logger="nurse_scheduling.ai")
    client = TestClient(
        create_test_app(
            settings=make_settings(auth_token=None, auth_tokens=AI_AUTH_TOKENS, auth_required=True),
            provider=FakeProvider(),
        )
    )

    for credential in AI_AUTH_TOKENS:
        response = client.post(
            "/v1/sessions",
            json={"schedule_spec_yaml": "description: test"},
            headers={"Authorization": f"Bearer {credential.token}"},
        )
        assert response.status_code == 201
        assert client.app.state.auth_registry.authenticate(credential.token).id == credential.id

    assert (
        client.post(
            "/v1/sessions",
            json={"schedule_spec_yaml": "description: test"},
            headers={"Authorization": "Bearer revoked-ai-token"},
        ).status_code
        == 401
    )
    assert "auth_credential_id=institution-a" in caplog.text
    assert "auth_credential_id=person_b" in caplog.text


def test_environment_configuration_loads_identified_ai_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.delenv("AI_AUTH_TOKEN", raising=False)
    monkeypatch.setenv(
        "AI_AUTH_TOKENS",
        '{"institution-a":"institution-a-ai-token","person_b":"person-b-ai-token"}',
    )

    settings = AiSettings.from_env()

    assert settings.auth_tokens == AI_AUTH_TOKENS


def test_optional_short_ai_auth_token_still_enables_authentication(caplog: pytest.LogCaptureFixture) -> None:
    client = TestClient(create_test_app(settings=make_settings(auth_token="short"), provider=FakeProvider()))

    assert client.get("/capabilities").json()["auth"] == {"required": True, "scheme": "bearer"}
    assert client.post("/v1/sessions", json={"schedule_spec_yaml": "description: test"}).status_code == 401
    assert "AI_AUTH_TOKEN is shorter than 16 characters" in caplog.text


@pytest.mark.parametrize("raw_value, expected", [("true", True), ("1", True), ("false", False), ("0", False)])
def test_environment_configuration_reads_ai_auth_required(
    monkeypatch: pytest.MonkeyPatch, raw_value: str, expected: bool
) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_AUTH_REQUIRED", raw_value)

    assert AiSettings.from_env().auth_required is expected


def test_environment_configuration_rejects_invalid_ai_auth_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_AUTH_REQUIRED", "maybe")

    with pytest.raises(ValueError, match="AI_AUTH_REQUIRED must be a boolean"):
        AiSettings.from_env()


def test_environment_configuration_rejects_a_non_ascii_ai_auth_token() -> None:
    with pytest.raises(ValueError, match="AI_AUTH_TOKEN must contain only ASCII characters"):
        create_test_app(settings=make_settings(auth_token="long-enough-auth-token-密"), provider=FakeProvider())


@pytest.mark.parametrize(
    "name",
    [
        "AI_PROVIDER_MAX_RESPONSE_BYTES",
        "AI_MAX_HISTORY_MESSAGES",
        "AI_MAX_HISTORY_CHARS",
        "AI_MAX_SCHEDULE_BYTES",
        "AI_MAX_ATTACHMENT_FILES",
        "AI_MAX_ATTACHMENT_BYTES",
        "AI_MAX_ATTACHMENT_TOTAL_BYTES",
        "AI_MAX_DOWNLOAD_BYTES",
        "AI_OPTIMIZER_MAX_RUNS_PER_SESSION",
        "AI_OPTIMIZER_MAX_RESULT_BYTES",
        "AI_AGENT_MAX_TOOL_ROUNDS",
        "AI_AGENT_MAX_TOOL_CALLS",
    ],
)
def test_defensive_bounds_have_optional_environment_overrides(monkeypatch, name):
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.delenv(name, raising=False)
    field = name.removeprefix("AI_").lower()
    assert getattr(AiSettings.from_env(), field) == getattr(AiSettings, field)
    monkeypatch.setenv(name, "7")
    assert getattr(AiSettings.from_env(), field) == 7
    for invalid in ("not-a-number", "0", "-1", ""):
        monkeypatch.setenv(name, invalid)
        with pytest.raises(ValueError, match=name):
            AiSettings.from_env()
    docker = Path(__file__).resolve().parents[2] / "docker"
    for path in docker.glob(".env*.example"):
        assert not re.search(rf"(?m)^\s*{name}[=:]", path.read_text(encoding="utf-8")), path.name
    for path in docker.glob("compose.backend*.yml"):
        compose = yaml.safe_load(path.read_text(encoding="utf-8"))
        sources = []
        for include in compose.get("include", []):
            for filename in include["path"]:
                sources.append(yaml.safe_load((path.parent / filename).read_text(encoding="utf-8")))
        environment = {}
        for source in [*sources, compose]:
            ai = source.get("services", {}).get("ai", {})
            environment.update(ai.get("environment", {}))
        assert name in environment and environment[name] is None, path.name


def test_environment_configuration_reads_archive_capacity(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.setenv("AI_MAX_ARCHIVE_BYTES", "30000000")

    settings = AiSettings.from_env()

    assert settings.max_archive_bytes == 30_000_000


def test_environment_configuration_reads_provider_retry_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.setenv("AI_PROVIDER_MAX_ATTEMPTS", "4")
    monkeypatch.setenv("AI_PROVIDER_RETRY_BACKOFF_SECONDS", "0.25")

    settings = AiSettings.from_env()

    assert settings.provider_max_attempts == 4
    assert settings.provider_retry_backoff_seconds == 0.25


def test_environment_configuration_defaults_to_five_provider_attempts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.delenv("AI_PROVIDER_MAX_ATTEMPTS", raising=False)
    monkeypatch.delenv("AI_PROVIDER_RETRY_BACKOFF_SECONDS", raising=False)

    settings = AiSettings.from_env()

    assert settings.provider_max_attempts == 5
    assert settings.provider_retry_backoff_seconds == 2.0


def test_environment_configuration_defaults_to_thirty_day_session_retention(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.delenv("AI_SESSION_TTL_SECONDS", raising=False)

    assert AiSettings.from_env().session_ttl_seconds == 30 * 24 * 60 * 60


def test_environment_configuration_reads_optimizer_connection(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_OPTIMIZER_BASE_URL", "http://optimizer:8000/")
    monkeypatch.setenv("AI_OPTIMIZER_AUTH_TOKEN", "optimizer-token")
    monkeypatch.setenv("AI_OPTIMIZER_POLL_INTERVAL_SECONDS", "0.25")
    monkeypatch.setenv("AI_OPTIMIZER_REQUEST_TIMEOUT_SECONDS", "12")
    monkeypatch.setenv("AI_OPTIMIZER_DEFAULT_TIMEOUT_SECONDS", "420")
    monkeypatch.setenv("AI_OPTIMIZER_RESULT_CACHE_BYTES", "80000000")

    settings = AiSettings.from_env()

    assert settings.optimizer_base_url == "http://optimizer:8000"
    assert settings.optimizer_auth_token == "optimizer-token"
    assert settings.optimizer_poll_interval_seconds == 0.25
    assert settings.optimizer_request_timeout_seconds == 12
    assert settings.optimizer_default_timeout_seconds == 420
    assert settings.optimizer_result_cache_bytes == 80_000_000


def test_optimizer_defaults_are_always_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_OPTIMIZER_BASE_URL", "")

    settings = AiSettings.from_env()

    assert settings.optimizer_base_url == "http://localhost:8000"
    assert settings.optimizer_max_runs_per_session == 1000


def test_chat_history_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")

    assert AiSettings.from_env().max_history_messages == 100_000


def test_compose_exposes_the_ai_session_byte_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.delenv("AI_MAX_SESSION_BYTES", raising=False)
    default = AiSettings.from_env().max_session_bytes
    docker_dir = Path(__file__).resolve().parents[2] / "docker"

    for name in ("compose.backend.yml", "compose.backend.memory.yml"):
        compose = yaml.safe_load((docker_dir / name).read_text("utf-8"))
        ai_environment = compose["services"]["ai"]["environment"]
        # Compose passes the setting through, so an unset value keeps the code default.
        assert "AI_MAX_SESSION_BYTES" in ai_environment, name
        assert ai_environment["AI_MAX_SESSION_BYTES"] is None, name

    reference_ai = [
        line for line in (docker_dir / ".env.example").read_text("utf-8").splitlines() if line.startswith("AI_")
    ]
    for name in (".env.example", ".env.staging.example"):
        contents = (docker_dir / name).read_text("utf-8")
        assert re.search(rf"(?m)^AI_MAX_SESSION_BYTES={default}$", contents), name
        assert [line for line in contents.splitlines() if line.startswith("AI_")] == reference_ai, name


def test_defensive_history_limit_rejects_new_work_without_dropping_the_chat():
    provider = FakeProvider([["First answer."], ["Second answer."]])
    settings = make_settings(max_history_chars=200, max_history_messages=100)
    app = create_test_app(settings=settings, provider=provider)
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client)
        path = f"/v1/sessions/{session_id}/messages"
        assert client.post(path, json={"message": "A" * 50}).status_code == 200
        assert client.post(path, json={"message": "B" * 50}).status_code == 200
        before = list(app.state.session_store._sessions[session_id].transcript)
        rejected = client.post(path, json={"message": "C" * 50})
        assert rejected.status_code == 429
        assert "defensive history limit" in rejected.json()["detail"]
        assert len(provider.calls) == 2
        assert app.state.session_store._sessions[session_id].transcript == before
        assert before == exchange("A" * 50, "First answer.") + exchange("B" * 50, "Second answer.")


def test_requests_extend_the_previous_prefix_without_history_trimming():
    provider = FakeProvider([["Answer " + "x" * 40] for _ in range(10)])
    app = create_test_app(settings=make_settings(), provider=provider)
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client)
        for turn in range(10):
            response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": f"Q{turn} " + "y" * 40})
            assert response.status_code == 200
            assert not any(kind == "history_trimmed" for kind, _ in parse_sse(response.text))
    assert len(provider.calls) == 10
    for turn in range(1, 10):
        assert provider.calls[turn][: len(provider.calls[turn - 1]) - 1] == provider.calls[turn - 1][:-1]
    assert "Q0" in json.dumps(provider.calls[-1])


def test_schedule_edit_is_recorded_only_when_its_data_changes() -> None:
    store = create_test_app(settings=make_settings(), provider=FakeProvider()).state.session_store
    session = store.create("owner", "description: old\n")

    store.update_schedule_spec(session.id, "owner", "description:   old\n")
    assert store._sessions[session.id].transcript == []
    store.update_schedule_spec(session.id, "owner", "description: new\n")
    assert store._sessions[session.id].transcript == [AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT)]


def test_schedule_update_compares_large_schedules_off_the_event_loop(monkeypatch) -> None:
    parsed_on_event_loop = []
    schedule_data = agent_session_module._schedule_spec

    def record(schedule: str) -> object:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            parsed_on_event_loop.append(False)
        else:
            parsed_on_event_loop.append(True)
        return schedule_data(schedule)

    monkeypatch.setattr(agent_session_module, "_schedule_spec", record)
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, "description: old\n")
        response = client.put(
            f"/v1/sessions/{session_id}/schedule_spec", json={"schedule_spec_yaml": "description: new\n"}
        )

    assert response.status_code == 204
    assert parsed_on_event_loop == [False, False]
    assert app.state.session_store._sessions[session_id].transcript == [AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT)]


def test_schedule_update_compares_again_when_its_base_changed() -> None:
    store = create_test_app(settings=make_settings(), provider=FakeProvider()).state.session_store
    session = store.create("owner", "description: applied\n")

    # A run applied this schedule after the route compared the update with an older one.
    store.update_schedule_spec(session.id, "owner", "description: new\n", compared=("description:   new\n", False))
    assert store._sessions[session.id].transcript == [AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT)]


@pytest.mark.parametrize("window_tokens", [None, 1000], ids=["unknown-limit", "provider-limit"])
def test_context_usage_reports_the_latest_request_tokens_and_provider_limit(window_tokens: int | None) -> None:
    class Provider:
        context_tokens = window_tokens

        async def stream_events(self, messages, tools=None):
            yield TextDelta("Answer")
            yield TokenUsage(100, 20, 120)
            yield TokenUsage(150, 30, 180)

    app = create_test_app(settings=make_settings(), provider=Provider())
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    # Replay keeps only the newest usage of a run, so observe every publication.
    published = []
    app.state.session_store._sessions[session_id].subscribe(published.append)

    client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Question"})

    usage = [event for event in published if event["type"] == "context_usage"]
    assert usage[0].get("used_tokens") is None
    assert any(payload.get("used_tokens", 0) > 0 for payload in usage[1:-1])
    assert usage[-1]["used_tokens"] == 180
    assert usage[-1]["estimated"] is False
    assert any(payload.get("estimated") is True for payload in usage[1:-1])
    assert usage[-1].get("max_tokens") == window_tokens
    assert usage[-1]["used_chars"] > usage[0]["used_chars"] == 0


def test_context_usage_reports_selected_history_before_and_after_each_run() -> None:
    provider = FakeProvider([["First answer."], ["Second answer."]])
    app = create_test_app(settings=make_settings(max_history_chars=200), provider=provider)
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)

    first = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "A" * 50})
    second = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "B" * 50})
    first_usage = [
        {key: value for key, value in payload.items() if key != "run_id"}
        for event, payload in parse_sse(first.text)
        if event == "context_usage"
    ]
    second_usage = [
        {key: value for key, value in payload.items() if key != "run_id"}
        for event, payload in parse_sse(second.text)
        if event == "context_usage"
    ]

    # A completed exchange remains visible even when it crosses the defensive bound.
    first_chars = len(json.dumps(ChatMessage(role="user", content="A" * 50), ensure_ascii=False)) + len(
        json.dumps(ChatMessage(role="assistant", content="First answer."), ensure_ascii=False)
    )
    second_chars = len(json.dumps(ChatMessage(role="user", content="B" * 50), ensure_ascii=False)) + len(
        json.dumps(ChatMessage(role="assistant", content="Second answer."), ensure_ascii=False)
    )
    assert first_usage[-1] == {"used_chars": first_chars, "max_chars": 200, "used_tokens": ANY, "estimated": True}
    assert second_usage[-1] == {
        "used_chars": first_chars + second_chars,
        "max_chars": 200,
        "used_tokens": ANY,
        "estimated": True,
    }


def test_session_memory_budget_preserves_completed_exchanges_and_refuses_input():
    provider = FakeProvider([["X" * 20], ["Y" * 20]])
    settings = make_settings(max_session_bytes=65, max_history_chars=10_000)
    app = create_test_app(settings=settings, provider=provider)
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client)
        path = f"/v1/sessions/{session_id}/messages"
        assert client.post(path, json={"message": "A" * 10}).status_code == 200
        assert client.post(path, json={"message": "B" * 10}).status_code == 200
        rejected = client.post(path, json={"message": "C" * 10})
        assert rejected.status_code == 429
    assert len(provider.calls) == 2
    assert app.state.session_store._sessions[session_id].transcript == exchange("A" * 10, "X" * 20) + exchange(
        "B" * 10, "Y" * 20
    )


def test_history_prompt_budget_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")

    assert AiSettings.from_env().max_history_chars == 64_000_000


def test_a_long_history_is_trimmed_to_the_newest_messages_that_fit_the_prompt() -> None:
    history = [UserMessage(f"{index:03d} {'x' * 200}") for index in range(50)]

    context = project_history(history, max_chars=1000)
    messages = build_provider_messages(context, "description: schedule\n", "Latest question.")

    assert messages[0]["role"] == "system"
    assert messages[-1]["content"] == "Latest question."
    retained = messages[1:-1]
    assert 0 < len(retained) < len(history)
    # The newest messages survive so the model keeps the most relevant context.
    assert retained[-1]["content"] == history[-1].text
    assert retained[0]["content"] == history[len(history) - len(retained)].text
    assert context.used_chars == sum(len(json.dumps(message, ensure_ascii=False)) for message in retained)
    assert context.used_chars <= 1000
    assert context.dropped_messages == len(history) - len(retained)


def test_a_short_history_reaches_the_prompt_unchanged() -> None:
    history = exchange("Who works Monday?", "Alice.")

    messages = build_provider_messages(project_history(history), "description: schedule\n", "And Tuesday?")

    assert messages[1:-1] == [
        ChatMessage(role="user", content="Who works Monday?"),
        ChatMessage(role="assistant", content="Alice."),
    ]


def test_context_merges_one_exchange_into_the_answer_the_user_saw() -> None:
    history = [
        UserMessage("Rename P1."),
        AssistantMessage("Checking. ", "tool_use"),
        AssistantMessage("Renamed P1."),
        UserMessage("Now P2."),
        AssistantMessage("Checking. ", "tool_use"),
        AssistantMessage("", "aborted"),
    ]

    messages = build_provider_messages(project_history(history), "description: schedule\n", "Try again.")

    assert messages[1:-1] == [
        ChatMessage(role="user", content="Rename P1."),
        ChatMessage(role="assistant", content="Checking. Renamed P1."),
        ChatMessage(role="user", content="Now P2."),
        ChatMessage(role="assistant", content="Checking. "),
    ]


def test_context_projects_typed_entries_without_replaying_aborted_output() -> None:
    history = [
        UserMessage("Rename P1."),
        AssistantMessage("I renamed P1 to", "aborted"),
        AppEventEntry(SCHEDULE_SPEC_CHANGED_EVENT),
    ]

    messages = build_provider_messages(project_history(history), "description: schedule\n", "Rename P2 instead.")

    assert messages[1:-1] == [
        ChatMessage(role="user", content="Rename P1."),
        ChatMessage(role="user", content=SCHEDULE_SPEC_CHANGED_EVENT),
    ]


def test_optimizer_tool_is_offered_without_an_availability_capability() -> None:
    provider = FakeProvider()
    with AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=provider)) as client:
        session_id = create_session(client)
        response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "What can you do?"})

    assert response.status_code == 200
    assert any(tool["function"]["name"] == OPTIMIZER_TOOL for tool in provider.offered_tools)


def test_environment_configuration_requires_e2b_key_when_selected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.delenv("E2B_API_KEY", raising=False)

    with pytest.raises(ValueError, match="E2B_API_KEY is required"):
        AiSettings.from_env()


def test_environment_configuration_defaults_to_extended_sandbox_turn_limits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.delenv("AI_PROVIDER_TIMEOUT_SECONDS", raising=False)
    monkeypatch.delenv("AI_SANDBOX_COMMAND_TIMEOUT_SECONDS", raising=False)
    monkeypatch.delenv("AI_SANDBOX_TURN_TIMEOUT_SECONDS", raising=False)

    settings = AiSettings.from_env()
    assert settings.provider_timeout_seconds == 180
    assert settings.sandbox_command_timeout_seconds == 60
    assert settings.sandbox_turn_timeout_seconds == 21600
    assert settings.agent_max_tool_rounds == 2000
    assert settings.agent_max_tool_calls == 6000


def test_backend_proxy_read_timeout_outlasts_every_default_turn_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    """A proxy timeout at or below the turn deadline drops the connection before the turn reports its own timeout."""
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.delenv("AI_SANDBOX_TURN_TIMEOUT_SECONDS", raising=False)
    docker_dir = Path(__file__).resolve().parents[2] / "docker"
    turn_deadlines = {"AiSettings.from_env": AiSettings.from_env().sandbox_turn_timeout_seconds}
    # Compose passes the setting through, so the code default covers an unset value.
    for name in (".env.example", ".env.staging.example"):
        values = re.findall(r"(?m)^AI_SANDBOX_TURN_TIMEOUT_SECONDS=(\d+)$", (docker_dir / name).read_text("utf-8"))
        assert values, f"{name} no longer sets a default AI_SANDBOX_TURN_TIMEOUT_SECONDS"
        turn_deadlines[name] = max(float(value) for value in values)

    proxy_timeouts = re.findall(r"proxy_read_timeout\s+(\S+);", (docker_dir / "nginx.backend.conf").read_text("utf-8"))

    assert proxy_timeouts
    for proxy_timeout in proxy_timeouts:
        assert re.fullmatch(r"\d+s", proxy_timeout), f"expected whole seconds, got {proxy_timeout}"
        assert int(proxy_timeout[:-1]) > max(turn_deadlines.values()), turn_deadlines


def test_environment_configuration_reads_e2b_sandbox_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "e2b")
    monkeypatch.setenv("E2B_API_KEY", "e2b-key")
    monkeypatch.setenv("E2B_TEMPLATE", "test-template")
    monkeypatch.setenv("AI_SANDBOX_COMMAND_TIMEOUT_SECONDS", "4.5")
    monkeypatch.setenv("AI_SANDBOX_TURN_TIMEOUT_SECONDS", "90")
    monkeypatch.setenv("AI_SANDBOX_CLEANUP_TIMEOUT_SECONDS", "6")
    monkeypatch.setenv("AI_SANDBOX_MAX_ATTEMPTS", "4")
    monkeypatch.setenv("AI_SANDBOX_RETRY_BACKOFF_SECONDS", "0.25")
    monkeypatch.setenv("AI_SANDBOX_PAUSE_REQUEST_TIMEOUT_SECONDS", "4.5")
    monkeypatch.setenv("AI_SANDBOX_CONTROL_REQUEST_TIMEOUT_SECONDS", "1.5")
    monkeypatch.setenv("AI_SANDBOX_REAPER_INTERVAL_SECONDS", "45")

    settings = AiSettings.from_env()

    assert settings.sandbox_backend == "e2b"
    assert settings.e2b_api_key == "e2b-key"
    assert settings.e2b_template == "test-template"
    assert settings.sandbox_command_timeout_seconds == 4.5
    assert settings.sandbox_turn_timeout_seconds == 90
    assert settings.sandbox_cleanup_timeout_seconds == 6
    assert settings.sandbox_max_attempts == 4
    assert settings.sandbox_retry_backoff_seconds == 0.25
    assert settings.sandbox_pause_request_timeout_seconds == 4.5
    assert settings.sandbox_control_request_timeout_seconds == 1.5
    assert settings.sandbox_reaper_interval_seconds == 45


def test_environment_configuration_requires_a_sandbox_backend(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PROVIDER_API_KEY", "test-token")
    monkeypatch.setenv("AI_PROVIDER_BASE_URL", "https://provider.example/v1")
    monkeypatch.setenv("AI_SANDBOX_BACKEND", "none")

    with pytest.raises(ValueError, match="AI_SANDBOX_BACKEND must be configured"):
        AiSettings.from_env()


class ScriptedToolProvider:
    """Return a scripted tool call, then a text answer."""

    def __init__(self, *turns) -> None:
        self._turns = list(turns)
        self.calls: list[list[ChatMessage]] = []

    async def stream_events(self, messages: Sequence[ChatMessage], tools=None) -> AsyncIterator[object]:
        self.calls.append(list(messages))
        turn = self._turns[min(len(self.calls) - 1, len(self._turns) - 1)]
        if isinstance(turn, BaseException):
            raise turn
        for event in turn:
            if isinstance(event, BaseException):
                raise event
            yield event


def review_run_events(app, session_id: str, timeout: float = 2.0) -> list:
    """Wait for the first optimizer-triggered run to end and return its published events."""
    deadline = time.monotonic() + timeout
    review: list = []
    while time.monotonic() < deadline:
        events = app.state.session_event_stream.events_after(session_id)
        run_id = next(
            (
                event.data["run_id"]
                for event in events
                if event.type == "run_start" and event.data["trigger"] == "optimizer"
            ),
            None,
        )
        review = [event for event in events if run_id is not None and event.data.get("run_id") == run_id]
        if any(event.type in {"done", "stopped", "stale", "error"} for event in review):
            break
        time.sleep(0.01)
    return review


class BackgroundTestOptimizer:
    """Hold a fake optimization open until a foreground follow-up completes."""

    def __init__(self) -> None:
        self.release = threading.Event()
        self.submitted_yaml = ""
        self.submitted_client_address: str | None = None
        self.closed = False
        self.deleted: list[str] = []

    async def submit(
        self, schedule_spec_yaml: str, _timeout_seconds: int | None, client_address: str | None = None
    ) -> OptimizerJobPayload:
        self.submitted_yaml = schedule_spec_yaml
        self.submitted_client_address = client_address
        return OptimizerJobPayload(id="remote-background", state="running")

    async def get(self, job_id: str) -> OptimizerJobPayload:
        if not self.release.is_set():
            return OptimizerJobPayload(id=job_id, state="running")
        return OptimizerJobPayload(
            id=job_id,
            state="completed",
            terminal=True,
            result={"outcome": "feasible", "score": 23},
        )

    async def progress_events(
        self, _job_id: str, _client_address: str | None = None
    ) -> AsyncIterator[dict[str, object]]:
        yield {"currentBestScore": 23, "elapsedSeconds": 2}
        while not self.release.is_set():
            await asyncio.sleep(0.001)

    async def finish_now(self, job_id: str) -> OptimizerJobPayload:
        self.release.set()
        return OptimizerJobPayload(id=job_id, state="running")

    async def cancel(self, job_id: str) -> OptimizerJobPayload:
        return OptimizerJobPayload(id=job_id, state="cancelled", terminal=True)

    async def result_artifact(self, _job: OptimizerJobPayload) -> OptimizerArtifact:
        return OptimizerArtifact(
            optimizer_workbook_bytes(),
            "optimized-schedule.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    async def close(self) -> None:
        self.closed = True

    async def delete(self, job_id: str) -> None:
        self.deleted.append(job_id)


def rename_call() -> list[object]:
    """Ask Bash to give the first person a description."""
    arguments = json.dumps({"command": "python3 -c 'set P1 description to Head'"})
    return [ToolCallRequest((ToolCall("call_0", BASH_TOOL, arguments),))]


def test_browser_cancels_an_optimizer_job_without_provider_or_sandbox_work() -> None:
    async def scenario() -> None:
        class Backend(BackgroundTestOptimizer):
            def __init__(self):
                super().__init__()
                self.cancelled = []

            async def cancel(self, job_id):
                self.cancelled.append(job_id)
                self.release.set()
                return OptimizerJobPayload(id=job_id, state="cancelled", terminal=True)

        backend = Backend()
        provider = FakeProvider()
        factory = FakeSandboxFactory()
        app = create_test_app(
            settings=make_settings(optimizer_poll_interval_seconds=0.001),
            provider=provider,
            sandbox_factory=factory,
            optimizer_backend=backend,
        )
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test", headers=AI_AUTH_HEADERS
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            other_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            job = await app.state.session_optimizer.start(session_id, schedule_spec_yaml(), None)
            route = f"/v1/sessions/{session_id}/optimizations/{job.id}/cancel"
            assert (await client.post(route, headers={"Authorization": "Bearer invalid"})).status_code == 401
            assert (await client.post(f"/v1/sessions/{other_id}/optimizations/{job.id}/cancel")).status_code == 404
            assert (await client.post(f"/v1/sessions/{session_id}/optimizations/missing/cancel")).status_code == 404
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test", headers=AI_AUTH_HEADERS
            ) as stranger:
                assert (await stranger.post(route)).status_code == 404
            assert backend.cancelled == []
            assert (await client.post(route)).status_code == 202
            assert (await client.post(route)).status_code == 202
            async with asyncio.timeout(2):
                while not any(
                    event.type == "optimization" and event.data["state"] == "cancelled"
                    for event in app.state.session_event_stream.events_after(session_id)
                ):
                    await asyncio.sleep(0.001)
            assert backend.cancelled == [job.remote_id]
            assert provider.calls == []
            assert factory.created == []

    asyncio.run(scenario())


def test_browser_finishes_an_optimizer_job_without_provider_or_sandbox_work() -> None:
    async def scenario() -> None:
        class Backend(BackgroundTestOptimizer):
            def __init__(self):
                super().__init__()
                self.finished = []

            async def finish_now(self, job_id):
                self.finished.append(job_id)
                if len(self.finished) == 1:
                    raise OptimizerError("offline")
                return OptimizerJobPayload(id=job_id, state="running")

        backend = Backend()
        provider = FakeProvider()
        factory = FakeSandboxFactory()
        app = create_test_app(
            settings=make_settings(optimizer_poll_interval_seconds=0.001),
            provider=provider,
            sandbox_factory=factory,
            optimizer_backend=backend,
        )
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test", headers=AI_AUTH_HEADERS
            ) as client,
        ):
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            other_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            job = await app.state.session_optimizer.start(session_id, schedule_spec_yaml(), None)
            route = f"/v1/sessions/{session_id}/optimizations/{job.id}/finish-now"
            assert (await client.post(route, headers={"Authorization": "Bearer invalid"})).status_code == 401
            assert (await client.post(f"/v1/sessions/{other_id}/optimizations/{job.id}/finish-now")).status_code == 404
            assert (await client.post(f"/v1/sessions/{session_id}/optimizations/missing/finish-now")).status_code == 404
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test", headers=AI_AUTH_HEADERS
            ) as stranger:
                assert (await stranger.post(route)).status_code == 404
            assert backend.finished == []
            assert (await client.post(route)).status_code == 502
            assert job.finish_now_requested_by is None
            assert (await client.post(route)).status_code == 202
            assert (await client.post(route)).status_code == 202
            events = app.state.session_event_stream.events_after(session_id)
            assert any(
                event.type == "optimization" and event.data.get("finish_now_requested_by") == "user" for event in events
            )
            assert backend.finished == [job.remote_id, job.remote_id]
            assert provider.calls == []
            assert factory.created == []
            assert job.finish_now_requested_by == "user"

    asyncio.run(scenario())


@pytest.mark.parametrize("history_enabled", [False, True], ids=["without-history", "with-history"])
def test_optimizer_runs_behind_chat_and_wakes_the_agent_on_completion(monkeypatch, history_enabled: bool) -> None:
    history_starts: list[tuple[str, str, str | None, str, str, int]] = []
    if history_enabled:
        monkeypatch.setattr(ChatHistory, "initialize", lambda _self: None)
        monkeypatch.setattr(ChatHistory, "finish_run", lambda *_args, **_kwargs: None)
        stored_files = {}
        archived_files = {}
        latest_jobs = {}

        def save_uploads(_self, session_id, *, uploads=(), files=(), **_kwargs):
            save_artifacts(_self, session_id, files)
            stored_files.update(((session_id, upload.id), upload.data) for upload in uploads if upload.data is not None)

        def save_artifacts(_self, session_id, files, **_kwargs):
            for file in files:
                archived_files[(session_id, file["kind"], file["source_id"])] = file["data"]
                if file["kind"] == "optimizer-status":
                    latest_jobs[session_id] = file["source_id"]

        monkeypatch.setattr(
            ChatHistory, "latest_optimizer", lambda _self, session_id, _owner: latest_jobs.get(session_id)
        )
        monkeypatch.setattr(
            ChatHistory,
            "load_file",
            lambda _self, session_id, _owner, kind, source: archived_files.get((session_id, kind, source)),
        )
        monkeypatch.setattr(ChatHistory, "save_session", save_uploads)
        monkeypatch.setattr(
            ChatHistory,
            "load_upload",
            lambda _self, session_id, _owner, upload_id, _size: stored_files[(session_id, upload_id)],
        )

        def record_start(
            _self: ChatHistory,
            run_id: str,
            session_id: str,
            *,
            state: object,
            prompt: str,
            prompt_seq: int,
            model: str,
            attachment_count: int,
            kind: str,
            message_id: str | None,
            credential_id: str | None,
            entries: object,
            uploads: object,
            downloads: object,
            files: object,
        ) -> None:
            history_starts.append((run_id, session_id, credential_id, prompt, model, attachment_count))

        monkeypatch.setattr(ChatHistory, "start_run", record_start)
    optimizer_call = [ToolCallRequest((ToolCall("optimizer-call", OPTIMIZER_TOOL, json.dumps({"action": "start"})),))]
    provider = ScriptedToolProvider(
        optimizer_call,
        [TextDelta("Yes, I can answer while it runs.")],
        [
            ToolCallRequest(
                (
                    ToolCall(
                        "read-result",
                        READ_TOOL,
                        json.dumps({"path": "/workspace/optimizer-results/optimized-schedule.xlsx"}),
                    ),
                )
            )
        ],
        [TextDelta("The optimizer returned score 23.")],
        [
            ToolCallRequest(
                (
                    ToolCall(
                        "read-later-result",
                        READ_TOOL,
                        json.dumps({"path": "/workspace/optimizer-results/optimized-schedule.xlsx"}),
                    ),
                )
            )
        ],
        [TextDelta("I can still inspect the workbook.")],
    )
    optimizer = BackgroundTestOptimizer()
    factory = FakeSandboxFactory()
    app = create_test_app(
        settings=make_settings(
            max_schedule_bytes=SCHEDULE_BYTE_LIMIT,
            optimizer_poll_interval_seconds=0.001,
            history_postgres_url="test" if history_enabled else "",
        ),
        provider=provider,
        sandbox_factory=factory,
        optimizer_backend=optimizer,
    )

    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, schedule_spec_yaml())
        assert "optimizer" not in client.get("/capabilities").json()
        source_ids = upload_files(client, session_id, ("source.txt", b"original input", "text/plain"))
        source_path = f"/workspace/attachments/{source_ids[0]}-source.txt"
        started = client.post(
            f"/v1/sessions/{session_id}/messages",
            json={"message": "Optimize this schedule."},
        )
        follow_up = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Can we still talk?"})

        assert started.status_code == 200
        assert follow_up.status_code == 200
        assert "running in the background" in started.text
        assert "answer while it runs" in follow_up.text
        submitted = parse_schedule(optimizer.submitted_yaml)
        assert [person["id"] for person in submitted["people"]["items"]] == ["P1", "P2"]
        assert "description" not in submitted
        # The optimizer limits active jobs per address, so it must see the browser's, not this service's.
        assert optimizer.submitted_client_address == "testclient"

        optimizer.release.set()
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            events = app.state.session_event_stream.events_after(session_id)
            if any(
                event.type == "done"
                and event.data.get("run_id")
                == next(
                    (
                        item.data["run_id"]
                        for item in events
                        if item.type == "run_start" and item.data["trigger"] == "optimizer"
                    ),
                    None,
                )
                for event in events
            ):
                break
            time.sleep(0.01)

        user_run_ids = {
            event.data["run_id"] for event in events if event.type == "run_start" and event.data["trigger"] == "user"
        }
        events = [event for event in events if event.data.get("run_id") not in user_run_ids]
        assert [event.type for event in events] == [
            "optimization",
            "optimization_progress",
            "optimization",
            "run_start",
            "model_input",
            "model_selection",
            "response_end",
            "tool_start",
            "tool",
            "delta",
            "response_end",
            "context_usage",
            "done",
        ]
        assert events[0].data["state"] == "running"
        assert events[0].data["terminal"] is False
        assert events[1].data["progress"] == {"currentBestScore": 23, "elapsedSeconds": 2}
        assert events[2].data["state"] == "completed"
        assert events[2].data["downloadable"] is True
        run_id = events[3].data["run_id"]
        assert events[3].data == {"trigger": "optimizer", "run_id": run_id}
        assert all(event.data["run_id"] == run_id for event in events[3:])
        assert all("message_id" not in event.data for event in events[3:])
        assert events[4].data == {
            "system": provider.calls[2][0]["content"],
            "schedule_spec_yaml": schedule_spec_yaml(),
            "messages": [{"kind": "optimizer", "content": provider.calls[2][-1]["content"]}],
            "run_id": run_id,
        }
        assert provider.calls[2][0] == provider.calls[0][0]
        assert events[5].data == {"model": "test-model", "reasoning": "default", "run_id": run_id}
        assert events[9].data == {"text": "The optimizer returned score 23.", "run_id": run_id}
        assert events[11].data["max_chars"] == 64_000_000
        assert events[11].data["used_chars"] > 0
        if history_enabled:
            assert len(history_starts) == 3
            assert history_starts[-1][1] == session_id
            # The review run hydrates the retained upload too.
            assert history_starts[-1][4:] == ("test-model", 1)
        assert '"score": 23' in str(provider.calls[2][-1]["content"])
        background_sandbox = next(
            backend
            for backend in factory.created
            if "/workspace/optimizer-results/optimized-schedule.xlsx" in backend.files
        )
        assert source_path in provider.calls[2][1]["content"]
        assert background_sandbox.files[source_path] == b"original input"
        assert background_sandbox.files["/workspace/optimizer-results/optimized-schedule.xlsx"].startswith(
            b"PK\x03\x04"
        )

        job_id = str(events[1].data["job_id"])
        download = client.get(f"/v1/sessions/{session_id}/optimizations/{job_id}/xlsx")
        assert download.status_code == 200
        assert download.content.startswith(b"PK\x03\x04")
        assert download.headers["content-disposition"] == 'attachment; filename="optimized-schedule.xlsx"'

        note_ids = upload_files(client, session_id, ("note.txt", b"note", "text/plain"))
        later = client.post(
            f"/v1/sessions/{session_id}/messages",
            json={"message": "Can you inspect the workbook again?"},
        )
        assert later.status_code == 200
        assert "I can still inspect" in later.text
        later_sandbox = factory.created[-1]
        assert later_sandbox.files[source_path] == b"original input"
        assert later_sandbox.files[f"/workspace/attachments/{note_ids[0]}-note.txt"] == b"note"
        assert later_sandbox.files["/workspace/optimizer-results/optimized-schedule.xlsx"] == download.content

    assert optimizer.closed
    assert optimizer.deleted == ["remote-background"]


@pytest.mark.parametrize(
    "source,replacement",
    [
        ("description: draft\nloop: &a [*a]\n", "description: draft\nloop: &b [*b]\n"),
        ("%YAML 1.3\n---\ndescription: draft\n", "description: repaired\n"),
        ("loop: " + "[" * 100 + "0" + "]" * 100, "description: repaired\n"),
    ],
)
def test_schedule_updates_can_replace_unusual_drafts(source, replacement):
    app = create_test_app(settings=make_settings(), provider=ScriptedToolProvider())
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, source)
        response = client.put(f"/v1/sessions/{session_id}/schedule_spec", json={"schedule_spec_yaml": replacement})
        assert response.status_code == 204
        assert app.state.session_store._sessions[session_id].schedule_spec_yaml == replacement


def test_optimizer_inspection_keeps_submitted_context_after_editor_changes():
    context_path = "/workspace/optimizer-results/schedule-context.json"
    read_context = [ToolCallRequest((ToolCall("read-context", READ_TOOL, json.dumps({"path": context_path})),))]
    provider = ScriptedToolProvider(
        [ToolCallRequest((ToolCall("start", OPTIMIZER_TOOL, '{"action":"start"}'),))],
        read_context,
        [TextDelta("Reviewed.")],
        read_context,
        [TextDelta("Reviewed again.")],
    )
    optimizer = BackgroundTestOptimizer()
    factory = FakeSandboxFactory()
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT, optimizer_poll_interval_seconds=0.001),
        provider=provider,
        sandbox_factory=factory,
        optimizer_backend=optimizer,
    )
    source = schedule_spec_yaml()
    changed = source.replace("weight: 1", "weight: 9", 1)
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, source)
        client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Optimize."})
        assert (
            client.put(f"/v1/sessions/{session_id}/schedule_spec", json={"schedule_spec_yaml": changed}).status_code
            == 204
        )
        optimizer.release.set()
        assert review_run_events(app, session_id)[-1].type == "done"
        assert (
            "Reviewed again."
            in client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Inspect the earlier result."}).text
        )
        result_sandboxes = [sandbox for sandbox in factory.created if context_path in sandbox.files]
        assert len(result_sandboxes) == 2
        for sandbox in result_sandboxes:
            assert sandbox.files[WORKSPACE_SCHEDULE_SPEC] == changed.encode()
            context = json.loads(sandbox.files[context_path])
            assert context["source_sha256"] == hashlib.sha256(source.encode()).hexdigest()
            assert context["requests"][0]["weight"] == 1


def rename_factory() -> FakeSandboxFactory:
    """Return a fake sandbox that applies the scripted description change."""

    def rename(_command: str, _timeout: float | None, backend: FakeSandboxBackend) -> CommandResult:
        current = backend.files[WORKSPACE_SCHEDULE_SPEC].decode()
        backend.files[WORKSPACE_SCHEDULE_SPEC] = current.replace(
            "  - id: P1\n    description: ''",
            "  - id: P1\n    description: Head",
            1,
        ).encode()
        return CommandResult("updated\n", "", 0)

    return FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=rename))


def applied_schedule_context() -> tuple[
    TestClient,
    str,
    str,
    ScriptedToolProvider,
    FakeSandboxFactory,
]:
    """Apply a Schedule Spec change and expose the provider and sandboxes for a follow-up turn."""
    provider = ScriptedToolProvider(
        rename_call(),
        [TextDelta("Renamed P1.")],
        [ToolCallRequest((ToolCall("call_1", READ_TOOL, json.dumps({"path": "schedule-spec.yaml"})),))],
        [TextDelta("Follow-up answered.")],
    )
    factory = rename_factory()
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
            provider=provider,
            sandbox_factory=factory,
        )
    )
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)
    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P1."})
    assert response.status_code == 200
    return client, session_id, hashlib.sha256(schedule.encode("utf-8")).hexdigest(), provider, factory


def test_a_tool_run_streams_its_schedule_spec_check_and_applies_the_schedule() -> None:
    provider = ScriptedToolProvider(rename_call(), [TextDelta("Renamed P1.")])
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
            provider=provider,
            sandbox_factory=rename_factory(),
        )
    )
    session_id = create_session(client, schedule_spec_yaml())

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P1."})

    events = parse_sse(response.text)
    tool_start = next(data for name, data in events if name == "tool_start")
    tool = next(data for name, data in events if name == "tool")
    assert tool_start["tool_call_id"] == tool["tool_call_id"] == "call_0"
    assert tool["name"] == BASH_TOOL
    assert tool["ok"] is True
    assert "Head" in tool["arguments"]
    assert "passed trusted server-side validation" in tool["result"]
    assert tool["schedule_spec_check"]["ok"] is True
    assert tool["schedule_spec_check"]["text"] in tool["result"]
    schedule_spec_change = next(data for name, data in events if name == "schedule_spec_change")
    assert "description: Head" in schedule_spec_change["schedule_spec_yaml"]
    applied = next(data for name, data in events if name == "schedule_spec_applied")
    assert applied["schedule_spec_yaml"] == schedule_spec_change["schedule_spec_yaml"]
    assert "people.items[0].description" in applied["diff"]
    assert applied["replaced_queued_schedule_spec"] is False
    assert [name for name, _ in events].index("schedule_spec_applied") < [name for name, _ in events].index("done")


def test_sandbox_cleanup_failure_does_not_commit_provisional_turn_or_schedule() -> None:
    provider = ScriptedToolProvider(
        rename_call(),
        [TextDelta("Provisional answer.")],
        [TextDelta("Recovered.")],
    )

    def rename(_command: str, _timeout: float | None, backend: FakeSandboxBackend) -> CommandResult:
        current = backend.files[WORKSPACE_SCHEDULE_SPEC].decode()
        backend.files[WORKSPACE_SCHEDULE_SPEC] = current.replace(
            "  - id: P1\n    description: ''",
            "  - id: P1\n    description: Head",
            1,
        ).encode()
        return CommandResult("updated\n", "", 0)

    def backend_factory(sandbox_id: str) -> FakeSandboxBackend:
        close_error = SandboxError("E2B cleanup failed") if sandbox_id == "fake-1" else None
        return FakeSandboxBackend(sandbox_id, command_handler=rename, close_error=close_error)

    factory = FakeSandboxFactory(backend_factory)
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
        provider=provider,
        sandbox_factory=factory,
    )
    client = AuthenticatedTestClient(app)
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)

    failed = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Failed edit"})

    events = parse_sse(failed.text)
    assert [name for name, _ in events if name != "context_usage"] == [
        "run_start",
        "model_selection",
        "tool_start",
        "tool",
        "schedule_spec_change",
        "delta",
        "error",
    ]
    assert events[-1][1]["message"] == "The temporary AI sandbox failed. Please try again."
    assert app.state.session_store.get(session_id).schedule_spec_yaml == schedule

    recovered = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Retry"})

    assert ("delta", {"text": "Recovered.", "run_id": ANY}) in parse_sse(recovered.text)
    recovered_prompt = json.dumps(provider.calls[2])
    assert "Failed edit" in recovered_prompt
    assert ABORTED_RESPONSE_HISTORY in recovered_prompt
    assert "Provisional answer." not in recovered_prompt


def test_sandbox_command_failure_still_streams_the_requested_command() -> None:
    provider = ScriptedToolProvider(rename_call())

    def fail_command(*_args) -> CommandResult:
        raise SandboxError("E2B command failed")

    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=fail_command))
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
            provider=provider,
            sandbox_factory=factory,
        )
    )
    session_id = create_session(client, schedule_spec_yaml())

    failed = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Run an edit"})

    events = parse_sse(failed.text)
    assert next(data for name, data in events if name == "tool")["result"] == (
        "No result provided. The tool exchange was interrupted."
    )
    assert [name for name, _ in events if name != "context_usage"] == [
        "run_start",
        "model_selection",
        "tool_start",
        "tool",
        "error",
    ]
    assert next(data for name, data in events if name == "tool_start") == {
        "run_id": events[-1][1]["run_id"],
        "tool_call_id": "call_0",
        "name": BASH_TOOL,
        "arguments": json.dumps({"command": "python3 -c 'set P1 description to Head'"}),
    }


@pytest.mark.parametrize("invalid_kind", ["yaml", "history-list"])
def test_final_validation_failure_discards_edits_and_retains_safe_context(invalid_kind) -> None:
    provider = ScriptedToolProvider(
        rename_call(),
        [TextDelta("Provisional invalid answer.")],
        [TextDelta("Recovered.")],
    )

    def invalidate(_command: str, _timeout: float | None, backend: FakeSandboxBackend) -> CommandResult:
        if invalid_kind == "yaml":
            backend.files[WORKSPACE_SCHEDULE_SPEC] = b"not: [valid"
        else:
            payload = base_schedule_payload()
            payload["people"]["items"][0]["history"] = "D"
            backend.files[WORKSPACE_SCHEDULE_SPEC] = schedule_spec_yaml(payload).encode()
        return CommandResult("updated\n", "", 0)

    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=invalidate))
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
            provider=provider,
            sandbox_factory=factory,
        )
    )
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)

    failed = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Invalid edit"})

    events = parse_sse(failed.text)
    assert [name for name, _ in events if name != "context_usage"] == [
        "run_start",
        "model_selection",
        "tool_start",
        "tool",
        "delta",
        "error",
    ]
    assert next(data for name, data in events if name == "tool")["ok"] is False
    assert events[-1][1]["message"].startswith(CANDIDATE_VALIDATION_ERROR)
    assert "schedule-spec.yaml introduces problems" in events[-1][1]["message"]
    assert ("not readable YAML" if invalid_kind == "yaml" else "people.items[0].history") in events[-1][1]["message"]

    recovered = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Retry"})

    assert ("delta", {"text": "Recovered.", "run_id": ANY}) in parse_sse(recovered.text)
    recovered_prompt = json.dumps(provider.calls[2])
    assert "Invalid edit" in recovered_prompt
    assert ABORTED_RESPONSE_HISTORY in recovered_prompt
    assert "Provisional invalid answer." not in recovered_prompt
    assert len(factory.created) == 1


def test_one_message_routes_through_a_fresh_backend_and_applies_the_trusted_schedule() -> None:
    command = json.dumps(
        {
            "command": (
                "python3 - <<'PY'\n"
                "from pathlib import Path\n"
                "path = Path('/workspace/schedule-spec.yaml')\n"
                "text = path.read_text()\n"
                'path.write_text(text.replace("description: \'\'", "description: Head", 1))\n'
                "PY"
            )
        }
    )
    provider = ScriptedToolProvider(
        [ToolCallRequest((ToolCall("call_0", BASH_TOOL, command),))],
        [TextDelta("I set the description.")],
    )

    def edit(_command: str, _timeout: float | None, backend: FakeSandboxBackend) -> CommandResult:
        current = backend.files[WORKSPACE_SCHEDULE_SPEC].decode()
        backend.files[WORKSPACE_SCHEDULE_SPEC] = current.replace("description: ''", "description: Head", 1).encode()
        return CommandResult("updated\n", "", 0)

    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=edit))
    settings = make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT)
    client = AuthenticatedTestClient(create_test_app(settings=settings, provider=provider, sandbox_factory=factory))
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)

    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Set the description."})

    events = parse_sse(response.text)
    assert next(data for name, data in events if name == "tool")["name"] == BASH_TOOL
    assert (
        "description: Head"
        in next(data for name, data in events if name == "schedule_spec_change")["schedule_spec_yaml"]
    )
    assert (
        next(data for name, data in events if name == "schedule_spec_applied")["diff"] == '- description: "" -> "Head"'
    )
    assert factory.created[0].closed
    assert "`/workspace/schedule-spec.yaml`" in provider.calls[0][0]["content"]
    assert "E2B" not in provider.calls[0][0]["content"]


def test_the_applied_schedule_starts_the_next_run() -> None:
    client, session_id, _revision, provider, factory = applied_schedule_context()

    follow_up = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Continue"})

    assert follow_up.status_code == 200
    assert b"description: Head" in factory.created[1].files[WORKSPACE_SCHEDULE_SPEC]
    # The model made the change itself, so the next request needs no app event about it.
    assert not any(str(message["content"]).startswith("[App event]") for message in provider.calls[2])


@pytest.mark.parametrize("background", [False, True])
def test_session_store_queues_steering_once_and_retains_it_with_the_turn(background) -> None:
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    store = app.state.session_store
    session = store.create("browser-owner", schedule_spec_yaml())
    revision = store.begin_background(session.id) if background else store.begin(session.id, "browser-owner")

    store.queue_steering(session.id, "browser-owner", "queued-1", "Focus on P2 instead.")
    store.queue_steering(session.id, "browser-owner", "queued-1", "Focus on P2 instead.")

    assert store.take_steering(session.id, False) == [("queued-1", "Focus on P2 instead.")]
    entries = [
        UserMessage("Inspect P1."),
        AssistantMessage("P1 needs review."),
        UserMessage("Focus on P2 instead."),
        AssistantMessage("P2 is the better target."),
    ]
    assert store.finish(session.id, entries, snapshot=revision).run_saved
    assert session.transcript == entries


def test_session_store_bounds_steering_across_a_whole_turn_not_the_drained_queue() -> None:
    settings = make_settings(max_history_messages=3)
    app = create_test_app(settings=settings, provider=FakeProvider())
    store = app.state.session_store
    session = store.create("browser-owner", schedule_spec_yaml())
    store.begin(session.id, "browser-owner")

    for index in range(settings.max_history_messages):
        store.queue_steering(session.id, "browser-owner", f"queued-{index}", "Keep going.")
        # Draining empties the queue but keeps the IDs that make a retried POST idempotent.
        assert store.take_steering(session.id, False) == [(f"queued-{index}", "Keep going.")]

    with pytest.raises(HTTPException) as exc_info:
        store.queue_steering(session.id, "browser-owner", "one-too-many", "Keep going.")

    assert exc_info.value.status_code == 429
    assert session.agent.steered_count == settings.max_history_messages

    # A fresh turn starts the budget over.
    store.abort(session.id, session.snapshot)
    store.begin(session.id, "browser-owner")
    store.queue_steering(session.id, "browser-owner", "queued-0", "Keep going.")
    assert store.take_steering(session.id, False) == [("queued-0", "Keep going.")]


def test_session_store_bounds_retained_chat_text_across_sessions() -> None:
    settings = make_settings(max_session_bytes=1000, max_schedule_bytes=1000)
    app = create_test_app(settings=settings, provider=FakeProvider())
    store = app.state.session_store
    first = store.create("browser-owner", "a" * 400)
    second = store.create("browser-owner", "b" * 400)

    assert store.retained_bytes == 800
    with pytest.raises(HTTPException) as exc_info:
        store.create("browser-owner", "c" * 400)
    assert exc_info.value.status_code == 429
    assert exc_info.value.detail == "The AI service has reached its session text and file retention limit."

    # Replacing a schedule with a smaller one returns its budget. The edit is recorded as an app event.
    store.update_schedule_spec(first.id, "browser-owner", "a" * 50)
    assert store.retained_bytes == 450 + len(SCHEDULE_SPEC_CHANGED_EVENT)
    store.create("browser-owner", "c" * 400)

    # Expiry releases the budget along with the session.
    store._sessions[second.id].expires_at = time.monotonic() - 1
    store.create("browser-owner", "d" * 100)
    assert store.retained_bytes == 550 + len(SCHEDULE_SPEC_CHANGED_EVENT)


def test_prompt_budget_projection_starts_at_a_prompt() -> None:
    history = [
        UserMessage("q" * 400),
        AssistantMessage("Changed the schedule."),
        UserMessage("Next question."),
        AssistantMessage("Next answer."),
    ]

    context = project_history(history, max_chars=300)
    messages = build_provider_messages(context, "description: schedule\n", "Latest.")

    assert messages[1:-1] == [
        ChatMessage(role="user", content="Next question."),
        ChatMessage(role="assistant", content="Next answer."),
    ]
    assert context.used_chars == sum(len(json.dumps(message, ensure_ascii=False)) for message in messages[1:-1])
    assert context.dropped_messages == 2


@pytest.mark.parametrize("message_cap", [1, 3], ids=["below-exchange-size", "odd-overflow"])
def test_defensive_message_cap_preserves_every_completed_exchange(message_cap):
    app = create_test_app(settings=make_settings(max_history_messages=message_cap), provider=FakeProvider())
    store = app.state.session_store
    session = store.create("browser-owner", "description: test")
    expected = []
    while len(projected_history(expected)) < message_cap:
        snapshot = store.begin(session.id, "browser-owner")
        entries = exchange(f"question {len(expected)}", "answer")
        store.finish(session.id, entries, snapshot=snapshot)
        expected.extend(entries)
    with pytest.raises(HTTPException) as error:
        store.begin(session.id, "browser-owner")
    assert error.value.status_code == 429
    assert session.transcript == expected
    assert session.dropped_history_messages == 0


def test_steering_adjusts_retained_bytes_without_a_full_recount() -> None:
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    store = app.state.session_store
    session = store.create("browser-owner", "a" * 100)
    store.begin(session.id, "browser-owner")

    store.queue_steering(session.id, "browser-owner", "queued-1", "é" * 10)
    # A retried POST reuses its ID and must not be charged twice.
    store.queue_steering(session.id, "browser-owner", "queued-1", "é" * 10)
    store.queue_steering(session.id, "browser-owner", "queued-2", "ok")
    assert store.retained_bytes == 100 + 20 + 2

    assert len(store.take_steering(session.id, False)) == 2
    assert store.retained_bytes == 100


def test_completed_turn_is_kept_when_output_exceeds_the_service_budget():
    settings = make_settings(max_session_bytes=1000)
    store = create_test_app(settings=settings, provider=FakeProvider()).state.session_store
    session = store.create("browser-owner", "schedule")
    snapshot = store.begin(session.id, "browser-owner")
    entries = exchange("question", "A" * 5000)
    store.finish(session.id, entries, snapshot=snapshot)
    with pytest.raises(HTTPException) as error:
        store.begin(session.id, "browser-owner")
    assert error.value.status_code == 429
    assert session.transcript == entries
    assert store.retained_bytes >= 5000


def test_session_store_rejects_steering_after_the_final_boundary() -> None:
    app = create_test_app(settings=make_settings(), provider=FakeProvider())
    store = app.state.session_store
    session = store.create("browser-owner", schedule_spec_yaml())
    store.begin(session.id, "browser-owner")

    assert store.take_steering(session.id, True) == []
    with pytest.raises(HTTPException) as exc_info:
        store.queue_steering(session.id, "browser-owner", "too-late", "One more thing.")

    assert exc_info.value.status_code == 409


def test_sessions_are_private_to_their_browser() -> None:
    session_id = create_session(
        AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    )
    other = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    assert other.put(f"/v1/sessions/{session_id}/schedule_spec", json={"schedule_spec_yaml": "a: 1"}).status_code == 404


def test_a_run_applies_a_change_to_a_schedule_the_user_had_not_finished() -> None:
    payload = base_schedule_payload()
    payload["preferences"] = []
    provider = ScriptedToolProvider(rename_call(), [TextDelta("Renamed P1.")])
    client = AuthenticatedTestClient(
        create_test_app(
            settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
            provider=provider,
            sandbox_factory=rename_factory(),
        )
    )
    schedule = schedule_spec_yaml(payload)
    session_id = create_session(client, schedule)
    response = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P1."})

    applied = next(data for name, data in parse_sse(response.text) if name == "schedule_spec_applied")
    assert "description: Head" in applied["schedule_spec_yaml"]


def test_the_prompt_points_to_the_schedule_without_disclosing_its_facts() -> None:
    provider = FakeProvider()
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT), provider=provider)
    )
    schedule = schedule_spec_yaml()
    session_id = create_session(client, schedule)

    client.post(f"/v1/sessions/{session_id}/messages", json={"message": "How many people?"})

    system_prompt = provider.calls[0][0]["content"]
    assert system_prompt.startswith(SANDBOX_SYSTEM_PROMPT)
    normalized_prompt = " ".join(system_prompt.split())
    assert "schedule-spec.yaml is available at /workspace/schedule-spec.yaml" in normalized_prompt
    assert "2 people" not in normalized_prompt
    assert "PEOPLE" not in normalized_prompt
    assert "2026-01-01" not in normalized_prompt
    summary = system_prompt.removeprefix(SANDBOX_SYSTEM_PROMPT)
    assert len(summary) < len(schedule) / 2


def test_a_browser_may_send_the_newer_schedule_across_origins() -> None:
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))

    preflight = client.options(
        "/v1/sessions/any/schedule_spec",
        headers={
            "Origin": "http://localhost:3005",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert preflight.status_code == 200
    assert "PUT" in preflight.headers["access-control-allow-methods"]


def test_background_review_delivers_steering_after_tool_before_next_model_request():
    provider = ScriptedToolProvider(
        [ToolCallRequest((ToolCall("start", OPTIMIZER_TOOL, '{"action":"start"}'),))],
        [ToolCallRequest((ToolCall("inspect", BASH_TOOL, '{"command":"inspect"}'),))],
        [TextDelta("Night coverage checked.")],
    )
    optimizer = BackgroundTestOptimizer()
    executed = []

    def inspect(command, _timeout, _backend):
        executed.append(command)
        store = app.state.session_store
        owner = store._sessions[session_id].owner_token
        store.queue_steering(session_id, owner, "queued-review", "Check night coverage first.")
        return CommandResult("Read complete", "", 0)

    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=inspect))
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT, optimizer_poll_interval_seconds=0.001),
        provider=provider,
        sandbox_factory=factory,
        optimizer_backend=optimizer,
    )
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, schedule_spec_yaml())
        client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Optimize."})
        optimizer.release.set()
        events = review_run_events(app, session_id)
        assert events[-1].type == "done"
        steering = next(event for event in events if event.type == "steering")
        assert steering.data["message_id"] == "queued-review"
        request = provider.calls[-1]
        tool_index = next(index for index, message in enumerate(request) if message.get("tool_call_id") == "inspect")
        steering_index = next(
            index for index, message in enumerate(request) if message.get("content") == "Check night coverage first."
        )
        assert tool_index < steering_index
        assert executed == ["inspect"]
        assert sum(event.type == "steering" for event in events) == 1
        session = app.state.session_store._sessions[session_id]
        assert sum(entry == UserMessage("Check night coverage first.") for entry in session.transcript) == 1


def test_provider_failure_ends_the_run_and_a_new_message_continues():
    error = ProviderError.for_user("The AI provider timed out.")
    notice = "The AI provider timed out. Retrying in 2 s (attempt 2 of 5)."
    provider = ScriptedToolProvider(
        rename_call(), [ProviderRetry(notice), TextDelta("Partial answer. "), error], [TextDelta("Continued.")]
    )
    factory = rename_factory()
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT),
        provider=provider,
        sandbox_factory=factory,
    )
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, schedule_spec_yaml())
        failed = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Rename P1"})
        events = parse_sse(failed.text)
        # The run fails without waiting for the user, so it holds no run slot or sandbox.
        assert not app.state.runs.busy(session_id)
        assert factory.created[0].closed
        assert [data["message"] for kind, data in events if kind == "provider_retry"] == [notice]
        assert events[-1][0] == "error"
        assert events[-1][1]["message"] == "The AI provider timed out."
        session = app.state.session_store._sessions[session_id]
        assert session.schedule_spec_yaml == schedule_spec_yaml()

        continued = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Continue"})
        assert parse_sse(continued.text)[-1][0] == "done"
        request = [message.get("content") for message in provider.calls[-1]]
        assert request.index("Rename P1") < request.index(ABORTED_RESPONSE_HISTORY) < request.index("Continue")
        assert "Partial answer. " not in request
        assert any(message.get("role") == "tool" for message in provider.calls[-1])


def test_background_command_timeout_preserves_tool_result_and_reports_the_actual_cause():
    def timeout(_command, _timeout, backend):
        backend.closed = True
        return CommandResult("", "", 124, timed_out=True, sandbox_terminated=True)

    provider = ScriptedToolProvider(
        [ToolCallRequest((ToolCall("start", OPTIMIZER_TOOL, '{"action":"start"}'),))],
        [ToolCallRequest((ToolCall("wait", BASH_TOOL, '{"command":"sleep 30"}'),))],
    )
    optimizer = BackgroundTestOptimizer()
    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=timeout))
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT, optimizer_poll_interval_seconds=0.001),
        provider=provider,
        sandbox_factory=factory,
        optimizer_backend=optimizer,
    )
    with AuthenticatedTestClient(app) as client:
        session_id = create_session(client, schedule_spec_yaml())
        started = client.post(f"/v1/sessions/{session_id}/messages", json={"message": "Optimize."})
        assert "running in the background" in started.text
        optimizer.release.set()
        events = review_run_events(app, session_id)
        assert events[-1].type == "error"
        assert events[-1].data == {"message": SANDBOX_COMMAND_TIMEOUT_ERROR, "run_id": ANY}
        tool = next(event for event in events if event.type == "tool")
        assert not tool.data["ok"]
        assert "Command timed out" in tool.data["result"]
        assert not any(event.type in {"schedule_spec_applied", "done"} for event in events)
        assert len(provider.calls) == 2


def test_provider_http_failure_shows_status_and_reference_without_response_body(monkeypatch):
    from nurse_scheduling.ai import provider as provider_module
    from nurse_scheduling.ai.provider import OpenAiCompatibleProvider

    real_client = httpx.AsyncClient
    transport = httpx.MockTransport(lambda _request: httpx.Response(400, text="private provider body secret-token"))
    monkeypatch.setattr(
        provider_module.httpx, "AsyncClient", lambda **kwargs: real_client(**{**kwargs, "transport": transport})
    )
    settings = make_settings()
    provider = OpenAiCompatibleProvider(settings)
    provider.context_tokens = 262144
    provider._context_tokens_loaded = True
    with AuthenticatedTestClient(create_test_app(settings=settings, provider=provider)) as client:
        session = create_session(client)
        response = client.post(f"/v1/sessions/{session}/messages", json={"message": "Review the schedule"})
        message = parse_sse(response.text)[-1][1]["message"]
        assert "HTTP 400" in message
        assert re.search(r"Error ID: [0-9a-f-]{36}", message)
        assert "private provider body" not in response.text
        assert "secret-token" not in response.text
        assert not any(name in {"schedule_spec_applied", "done"} for name, _ in parse_sse(response.text))


@pytest.mark.parametrize("failure", ["provider-public", "provider-private", "validation"])
def test_background_review_reports_safe_reasons_and_keeps_private_errors_hidden(failure):
    turns = [
        [ToolCallRequest((ToolCall("start", OPTIMIZER_TOOL, '{"action":"start"}'),))],
    ]
    if failure == "validation":
        turns.extend([rename_call(), [TextDelta("Invalid candidate.")]])
    elif failure == "provider-public":
        turns.append(ProviderError.for_user("The AI provider returned HTTP 503."))
    else:
        turns.append(ProviderError("private SDK traceback secret-token"))
    provider = ScriptedToolProvider(*turns)
    optimizer = BackgroundTestOptimizer()

    def invalidate(_command, _timeout, backend):
        backend.files[WORKSPACE_SCHEDULE_SPEC] = b"people: [unclosed"
        return CommandResult("updated\n", "", 0)

    factory = FakeSandboxFactory(lambda sandbox_id: FakeSandboxBackend(sandbox_id, command_handler=invalidate))
    app = create_test_app(
        settings=make_settings(max_schedule_bytes=SCHEDULE_BYTE_LIMIT, optimizer_poll_interval_seconds=0.001),
        provider=provider,
        sandbox_factory=factory,
        optimizer_backend=optimizer,
    )
    with AuthenticatedTestClient(app) as client:
        session = create_session(client, schedule_spec_yaml())
        client.post(f"/v1/sessions/{session}/messages", json={"message": "Optimize."})
        optimizer.release.set()
        events = review_run_events(app, session)
        assert events[-1].type == "error"
        message = events[-1].data["message"]
        if failure == "validation":
            assert message.startswith(CANDIDATE_VALIDATION_ERROR)
            assert "not readable YAML" in message
        elif failure == "provider-public":
            assert "HTTP 503" in message
        else:
            assert message == PROVIDER_ERROR
        assert "secret-token" not in message
        assert not any(event.type in {"schedule_spec_applied", "done"} for event in events)


def test_background_review_at_the_history_limit_reports_a_failed_review():
    provider = ScriptedToolProvider(
        [ToolCallRequest((ToolCall("start", OPTIMIZER_TOOL, '{"action":"start"}'),))],
        [TextDelta("Started.")],
    )
    optimizer = BackgroundTestOptimizer()
    app = create_test_app(
        settings=make_settings(max_history_messages=4, optimizer_poll_interval_seconds=0.001),
        provider=provider,
        sandbox_factory=FakeSandboxFactory(),
        optimizer_backend=optimizer,
    )
    with AuthenticatedTestClient(app) as client:
        session = create_session(client, schedule_spec_yaml())
        client.post(f"/v1/sessions/{session}/messages", json={"message": "Optimize."})
        optimizer.release.set()
        events = review_run_events(app, session)
        assert [event.type for event in events] == ["run_start", "response_end", "error"]
        assert events[1].data["stop_reason"] == "error"
        assert "defensive history limit" in events[-1].data["message"]


def test_session_attachment_total_counts_existing_files_and_releases_removed_bytes():
    client = AuthenticatedTestClient(
        create_test_app(settings=make_settings(max_attachment_total_bytes=6), provider=FakeProvider())
    )
    session_id = create_session(client)
    first = client.post(
        f"/v1/sessions/{session_id}/uploads", files=[("files", ("one.txt", b"1234", "text/plain"))]
    ).json()[0]
    rejected = client.post(f"/v1/sessions/{session_id}/uploads", files=[("files", ("two.txt", b"567", "text/plain"))])
    assert rejected.status_code == 413
    assert client.get(f"/v1/sessions/{session_id}/uploads").json() == [first]
    assert client.delete(f"/v1/sessions/{session_id}/uploads/{first['id']}").is_success
    assert client.post(
        f"/v1/sessions/{session_id}/uploads", files=[("files", ("exact.txt", b"123456", "text/plain"))]
    ).is_success


def test_upload_request_id_retries_preserve_the_original_file_at_the_session_limit():
    app = create_test_app(
        settings=make_settings(max_attachment_files=2, max_attachment_total_bytes=6), provider=FakeProvider()
    )
    client = AuthenticatedTestClient(app)
    session_id = create_session(client)
    route = f"/v1/sessions/{session_id}/uploads"
    payload = {"files": ("ward.txt", b"abc", "text/plain")}
    assert client.post(route, files=payload).status_code == 201
    upload_id = str(uuid4())
    first = client.post(route, params={"upload_id": upload_id}, files=payload)
    assert first.status_code == 201
    assert first.json()[0]["id"] == upload_id
    assert first.json()[0]["filename"] == "ward (1).txt"
    retained_bytes = app.state.session_store._retained_bytes
    second = client.post(route, params={"upload_id": upload_id}, files=payload)
    assert second.status_code == 201
    assert second.json() == first.json()
    assert app.state.session_store._retained_bytes == retained_bytes
    assert len(app.state.session_store.get(session_id).uploads) == 2
    assert len(app.state.session_store.get(session_id).transcript) == 2
    snapshot = app.state.session_store.begin(session_id, client.cookies[OWNER_COOKIE])
    try:
        replay = client.post(route, params={"upload_id": upload_id}, files=payload)
        assert replay.status_code == 201
        assert replay.json() == first.json()
        assert app.state.session_store.get(session_id).active
    finally:
        app.state.session_store.abort(session_id, snapshot)


def test_concurrent_upload_retries_retain_one_file():
    async def exercise():
        app = create_test_app(
            settings=make_settings(max_attachment_files=1, max_attachment_total_bytes=3), provider=FakeProvider()
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers=AI_AUTH_HEADERS
        ) as client:
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            upload_id = str(uuid4())
            route = f"/v1/sessions/{session_id}/uploads?upload_id={upload_id}"
            responses = await asyncio.gather(
                *[client.post(route, files={"files": ("ward.txt", b"abc", "text/plain")}) for _ in range(2)]
            )
            assert [response.status_code for response in responses] == [201, 201]
            assert responses[0].json() == responses[1].json()
            assert len(app.state.session_store.get(session_id).uploads) == 1
            assert len(app.state.session_store.get(session_id).transcript) == 1

    asyncio.run(exercise())


def test_upload_id_requires_one_file_and_a_valid_uuid():
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)
    route = f"/v1/sessions/{session_id}/uploads"
    files = [("files", (name, b"abc", "text/plain")) for name in ("one.txt", "two.txt")]
    assert client.post(route, params={"upload_id": str(uuid4())}, files=files).status_code == 422
    assert client.post(route, params={"upload_id": "invalid"}, files=files[:1]).status_code == 422
    assert client.get(route).json() == []


@pytest.mark.parametrize(
    "filename,content,media_type",
    [
        ("other.txt", b"abc", "text/plain"),
        ("ward.txt", b"def", "text/plain"),
        ("ward.txt", b"abc", "text/csv"),
    ],
)
def test_upload_request_id_rejects_different_file_identity(filename, content, media_type):
    client = AuthenticatedTestClient(create_test_app(settings=make_settings(), provider=FakeProvider()))
    session_id = create_session(client)
    route = f"/v1/sessions/{session_id}/uploads?upload_id={uuid4()}"
    original = client.post(route, files={"files": ("ward.txt", b"abc", "text/plain")})
    assert original.status_code == 201
    conflict = client.post(route, files={"files": (filename, content, media_type)})
    assert conflict.status_code == 409
    assert client.get(f"/v1/sessions/{session_id}/uploads").json() == original.json()


def test_chunked_upload_body_is_bounded_before_the_whole_file_is_spooled(monkeypatch):
    spooled_files = []
    create_spooled_file = formparsers.SpooledTemporaryFile

    def tracked_spooled_file(*args, **kwargs):
        file = create_spooled_file(*args, **kwargs)
        spooled_files.append(file)
        return file

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", tracked_spooled_file)
    monkeypatch.setattr(formparsers.MultiPartParser, "spool_max_size", 1024)

    async def exercise():
        app = create_test_app(
            settings=make_settings(max_attachment_bytes=4),
            provider=FakeProvider(),
        )
        consumed = []

        async def body():
            yield b'--test-boundary\r\nContent-Disposition: form-data; name="files"; filename="large.txt"\r\n\r\n'
            for index in range(10):
                consumed.append(index)
                yield b"x" * 10_000
            yield b"\r\n--test-boundary--\r\n"

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers=AI_AUTH_HEADERS
        ) as client:
            session_id = (await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})).json()[
                "id"
            ]
            accepted = await client.post(
                f"/v1/sessions/{session_id}/uploads", files=[("files", ("exact.txt", b"1234", "text/plain"))]
            )
            assert accepted.status_code == 201
            response = await client.post(
                f"/v1/sessions/{session_id}/uploads",
                content=body(),
                headers={"Content-Type": "multipart/form-data; boundary=test-boundary"},
            )
            assert response.status_code == 413
            assert response.json()["detail"] == "AI request body is too large."
            assert len(consumed) < 10
            assert (await client.get(f"/v1/sessions/{session_id}/uploads")).json() == accepted.json()
            assert any(file._rolled for file in spooled_files)
            assert all(file.closed for file in spooled_files)

    asyncio.run(exercise())


def test_analysis_notes_survive_two_messages_in_separate_workspaces():
    from nurse_scheduling.ai.workspace import WORKSPACE_ANALYSIS

    notes = "Confirmed source mapping: black cells mean 11m."
    save = ToolCallRequest((ToolCall("save", "write", json.dumps({"path": WORKSPACE_ANALYSIS, "content": notes})),))
    read = ToolCallRequest((ToolCall("reuse", READ_TOOL, json.dumps({"path": WORKSPACE_ANALYSIS})),))
    provider = ScriptedToolProvider([save], [TextDelta("Please confirm.")], [read], [TextDelta("Used the mapping.")])
    factory = FakeSandboxFactory()
    app = create_test_app(settings=make_settings(), provider=provider, sandbox_factory=factory)
    with AuthenticatedTestClient(app) as client:
        sid = create_session(client)
        first = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Inspect the source."})
        assert first.status_code == 200
        session = app.state.session_store._sessions[sid]
        assert session.analysis.content == notes.encode()
        second = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Confirmed. Continue."})
        assert second.status_code == 200
        assert "Used the mapping." in second.text
        assert len(factory.created) == 2
        assert factory.created[0].closed and factory.created[1].closed
        assert factory.created[1].files[WORKSPACE_ANALYSIS] == notes.encode()
        assert notes in second.text
