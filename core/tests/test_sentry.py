"""Tests for backend Sentry integration helpers."""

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
import subprocess
import sys
import types
from datetime import datetime, timezone
from pathlib import Path

import pytest
import sentry_sdk.integrations.logging  # noqa: F401 - init_sentry loads it while tests fake sentry_sdk.
from ruamel.yaml import YAML
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from nurse_scheduling.loader import _load_yaml
from nurse_scheduling.sentry import (
    _scrub_event,
    _scrub_span,
    capture_invalid_request,
    capture_optimize_exception,
    flush_sentry,
    init_sentry,
)
from nurse_scheduling.server.jobs.models import Job, JobRequest, JobState

SCHEDULE_YAML = b"""\
apiVersion: alpha
description: Sensitive schedule
dates:
  groups:
    - id: special-dates
      members: [Alice]
      description: Sensitive date group
people:
  items:
    - id: Alice
      description: Sensitive Alice
    - id: Bob
      description: Sensitive Bob
  groups:
    - id: P1
      members: [Alice, Bob]
      description: Sensitive people group
preferences:
  - type: shift request
    description: Sensitive request
    person: Alice
  - type: shift type requirement
    qualifiedPeople: [P1]
  - type: shift affinity
    people1: [Alice]
    people2: [[Bob, P1]]
export:
  formatting:
    - type: row
      description: Sensitive formatting
      people: [ALL, Alice, P1]
  extraRows:
    - type: count
      description: Sensitive count
      countPeople: [Bob, P1]
"""
REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def _running_job(input_name: str) -> Job:
    return Job(
        id="job_test",
        state=JobState.RUNNING,
        created_at=datetime.now(timezone.utc),
        request=JobRequest(
            input_name=input_name,
            client_id="client_test",
            solver="ortools/cp-sat",
            prettify=True,
            timeout_seconds=60,
        ),
    )


def test_capture_optimize_exception_attaches_anonymized_yaml(monkeypatch):
    attachments = []
    contexts = []

    class FakeScope:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def set_context(self, name, context):
            contexts.append((name, context))

        def add_attachment(self, **attachment):
            attachments.append(attachment)

    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=FakeScope,
        capture_exception=lambda error: None,
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)
    job = _running_job("schedule.yaml")

    capture_optimize_exception(job, SCHEDULE_YAML, ValueError("invalid"))

    assert len(attachments) == 1
    attachment = attachments[0]
    assert attachment["filename"] == "schedule.yaml"
    assert b"Bob" not in attachment["bytes"]
    assert b"description" not in attachment["bytes"]
    assert b"Sensitive" not in attachment["bytes"]
    assert _load_yaml(attachment["bytes"])["people"]["items"] == [{"id": "P2"}, {"id": "P3"}]
    assert contexts == [
        (
            "schedule_state",
            {
                "attached": True,
                "content_sanitized": True,
                "input_name": "schedule.yaml",
                "job_id": "job_test",
                "size_bytes": len(attachment["bytes"]),
            },
        )
    ]


def test_capture_optimize_exception_attaches_unparseable_raw_yaml(monkeypatch):
    attachments = []
    contexts = []
    captured_errors = []

    class FakeScope:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def set_context(self, name, context):
            contexts.append((name, context))

        def add_attachment(self, **attachment):
            attachments.append(attachment)

    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=FakeScope,
        capture_exception=captured_errors.append,
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)
    job = _running_job("invalid.yaml")
    error = ValueError("invalid")

    content = b"people: ["
    capture_optimize_exception(job, content, error)

    assert attachments == [
        {
            "bytes": content,
            "filename": "invalid.yaml",
            "content_type": "application/x-yaml",
        }
    ]
    assert contexts == [
        (
            "schedule_state",
            {
                "attached": True,
                "content_sanitized": False,
                "input_name": "invalid.yaml",
                "job_id": "job_test",
                "size_bytes": len(content),
            },
        )
    ]
    assert captured_errors == [error]


def test_init_sentry_configures_sdk_when_enabled(monkeypatch):
    init_calls = []
    tags = []
    fake_sentry_sdk = types.SimpleNamespace(
        init=lambda **kwargs: init_calls.append(kwargs),
        set_tag=lambda name, value: tags.append((name, value)),
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)
    monkeypatch.setenv("SENTRY_RELEASE", "custom-release")
    monkeypatch.setenv("SENTRY_DSN", "https://backend-key@example.ingest.sentry.io/123")
    monkeypatch.setenv("SENTRY_ENVIRONMENT", "production")

    init_sentry("v1.2.3")

    (integration,) = init_calls[0].pop("integrations")
    assert integration.identifier == "logging"
    assert init_calls == [
        {
            "dsn": "https://backend-key@example.ingest.sentry.io/123",
            "environment": "production",
            "release": "custom-release",
            "data_collection": {
                "http_bodies": ["incoming_request"],
                "http_headers": {
                    "request": {"mode": "denylist", "terms": ["cookie", "x_forwarded_for", "x-forwarded-for"]}
                },
                "stack_frame_variables": {"mode": "denylist", "terms": ["conninfo"]},
            },
            "attach_stacktrace": False,
            "traces_sample_rate": 1.0,
            "profile_session_sample_rate": 1.0,
            "profile_lifecycle": "trace",
            "before_send": _scrub_event,
            "before_send_span": _scrub_span,
        }
    ]
    assert tags == [("app", "backend")]


def test_init_sentry_accepts_service_tag(monkeypatch):
    tags = []
    fake_sentry_sdk = types.SimpleNamespace(
        init=lambda **_kwargs: None,
        set_tag=lambda name, value: tags.append((name, value)),
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

    init_sentry("v1.2.3", app="ai-backend")

    assert tags == [("app", "ai-backend")]


def test_init_sentry_adds_api_version_to_event_tags_and_log_attributes(monkeypatch):
    tags = []
    attributes = []
    fake_sentry_sdk = types.SimpleNamespace(
        init=lambda **_kwargs: None,
        set_tag=lambda name, value: tags.append((name, value)),
        set_attribute=lambda name, value: attributes.append((name, value)),
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

    init_sentry("v1.2.3", app="ai-backend", api_version="0.2.0")

    assert tags == [("app", "ai-backend"), ("api_version", "0.2.0")]
    assert attributes == [("api_version", "0.2.0")]


def test_stream_token_redaction_decodes_parameter_names():
    query = "x=1&%74oken=live-secret&TOKEN=second-secret&x=2"
    url = f"https://example.test/events?{query}"
    event = {
        "request": {"query_string": query, "url": url},
        "contexts": {"trace": {"data": {"http.query": query, "url.full": url}}},
        "spans": [{"data": {"http.query": query, "url.full": url}}],
        "breadcrumbs": {
            "values": [
                {
                    "category": "httplib",
                    "data": {"url": url, "url.full": url, "http.query": query, "query_string": query},
                },
            ]
        },
    }
    span = {"attributes": {"http.query": f"?{query}", "url.query": query, "url.full": url}}

    expected = "x=1&%74oken=[Filtered]&TOKEN=[Filtered]&x=2"
    expected_url = f"https://example.test/events?{expected}"
    redacted = _scrub_event(event, {})
    assert redacted["request"]["query_string"] == expected
    assert redacted["request"]["url"] == expected_url
    for data in (
        redacted["contexts"]["trace"]["data"],
        redacted["spans"][0]["data"],
        redacted["breadcrumbs"]["values"][0]["data"],
    ):
        assert data["http.query"] == expected
        assert data["url.full"] == expected_url
    crumb_data = redacted["breadcrumbs"]["values"][0]["data"]
    assert crumb_data["url"] == expected_url
    assert crumb_data["query_string"] == expected
    assert _scrub_span(span, {})["attributes"] == {
        "http.query": f"?{expected}",
        "url.query": expected,
        "url.full": expected_url,
    }


def test_span_request_body_credentials_are_filtered():
    # FastAPI stores even a body that it rejects with 422 in this span attribute.
    body = {"name": "probe", "password": "body-secret", "items": [{"api_key": "key-secret"}]}
    span = {"attributes": {"http.request.body.data": json.dumps(body)}}
    scrubbed = json.loads(_scrub_span(span, {})["attributes"]["http.request.body.data"])
    assert scrubbed == {"name": "probe", "password": "[Filtered]", "items": [{"api_key": "[Filtered]"}]}

    oversized = {"attributes": {"http.request.body.data": "[Exceeds maximum size]"}}
    assert _scrub_span(oversized, {})["attributes"] == {"http.request.body.data": "[Exceeds maximum size]"}


def test_init_sentry_keeps_shared_development_defaults(monkeypatch):
    init_calls = []
    fake_sentry_sdk = types.SimpleNamespace(
        init=lambda **kwargs: init_calls.append(kwargs),
        set_tag=lambda _name, _value: None,
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)
    monkeypatch.delenv("SENTRY_DSN", raising=False)
    monkeypatch.delenv("SENTRY_ENVIRONMENT", raising=False)

    init_sentry("v1.2.3")

    assert init_calls[0]["dsn"] == (
        "https://e5bffd2f416c149dfb0d17751071c61d@o4510953883107328.ingest.us.sentry.io/4510953885401088"
    )
    assert init_calls[0]["environment"] == "development"


def test_flush_sentry_waits_for_pending_logs(monkeypatch):
    flush_calls = []
    fake_sentry_sdk = types.SimpleNamespace(flush=lambda **kwargs: flush_calls.append(kwargs))
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

    flush_sentry()

    assert flush_calls == [{"timeout": 2.0}]


@pytest.mark.parametrize(
    ("compose_file", "service_names"),
    [
        ("compose.backend.yml", ("api", "ai", "diagnostic", "usage-reporter")),
        ("compose.backend.memory.yml", ("api", "ai", "diagnostic")),
    ],
)
def test_compose_python_services_share_sentry_environment(compose_file, service_names):
    compose_path = REPOSITORY_ROOT / "docker" / compose_file
    compose = YAML(typ="safe").load(compose_path.read_text(encoding="utf-8"))
    expected = {
        "SENTRY_DSN": "${SENTRY_BACKEND_DSN:-}",
        "SENTRY_ENVIRONMENT": "${SENTRY_ENVIRONMENT:-production}",
        "DISABLE_SENTRY": None,
    }

    for service_name in service_names:
        environment = compose["services"][service_name]["environment"]
        assert expected.keys() <= environment.keys()
        assert {name: environment.get(name) for name in expected} == expected


@pytest.mark.parametrize("compose_file", ["compose.backend.yml", "compose.backend.memory.yml"])
def test_compose_trusts_local_proxies_without_address_configuration(compose_file):
    docker_dir = REPOSITORY_ROOT / "docker"
    compose = YAML(typ="safe").load((docker_dir / compose_file).read_text(encoding="utf-8"))
    api = compose["services"]["api"]
    nginx = compose["services"]["nginx"]
    cloudflared = compose["services"]["cloudflared"]
    ai = compose["services"]["ai"]
    assert set(api["networks"]) >= {"api"}
    assert set(nginx["networks"]) == {"api", "ai", "tunnel"}
    assert set(cloudflared["networks"]) == {"tunnel"}
    assert set(ai["networks"]) >= {"api", "ai"}
    assert api["command"][api["command"].index("--forwarded-allow-ips") + 1] == "*"
    assert ai["command"][ai["command"].index("--forwarded-allow-ips") + 1] == "*"
    assert ai["environment"]["AI_OPTIMIZER_BASE_URL"] == "${AI_OPTIMIZER_BASE_URL:-http://api:8000}"
    assert "ipam" not in str(compose["networks"])
    assert "ipv4_address" not in str(compose)
    assert "FORWARDED_ALLOW_IPS" not in str(compose)


def test_compose_examples_have_no_address_allocation_settings():
    removed_names = {
        "FORWARDED_ALLOW_IPS",
        "NGINX_API_IP",
        "CLOUDFLARED_TUNNEL_IP",
        "API_NETWORK_SUBNET",
        "TUNNEL_NETWORK_SUBNET",
        "API_NETWORK_DYNAMIC_RANGE",
        "TUNNEL_NETWORK_DYNAMIC_RANGE",
        "API_NETWORK_GATEWAY",
        "TUNNEL_NETWORK_GATEWAY",
    }
    for env_file in (".env.example", ".env.staging.example"):
        lines = (REPOSITORY_ROOT / "docker" / env_file).read_text(encoding="utf-8").splitlines()
        keys = {line.split("=", 1)[0] for line in lines if line and not line.startswith("#") and "=" in line}
        assert keys.isdisjoint(removed_names)

    config = (REPOSITORY_ROOT / "docker" / "nginx.backend.conf").read_text(encoding="utf-8")
    assert "map $http_cf_connecting_ip $origin_client_ip {" in config
    assert config.count("proxy_set_header X-Forwarded-For $origin_client_ip;") == 2
    assert "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;" not in config


@pytest.mark.parametrize(
    ("forwarded_for", "expected"),
    [
        ("198.51.100.99", "198.51.100.99"),
        ("2001:db8::7", "2001:db8::7"),
    ],
    ids=["ipv4", "ipv6"],
)
def test_uvicorn_uses_nginx_single_client_header(forwarded_for, expected):
    resolved_client = None

    async def app(scope, receive, send):
        nonlocal resolved_client
        resolved_client = scope["client"]

    middleware = ProxyHeadersMiddleware(app, trusted_hosts="*")
    scope = {
        "type": "http",
        "client": ("172.30.0.2", 1234),
        "scheme": "http",
        "headers": [
            (b"x-forwarded-for", forwarded_for.encode("ascii")),
            (b"x-forwarded-proto", b"https"),
        ],
    }
    asyncio.run(middleware(scope, None, None))

    assert resolved_client is not None
    assert resolved_client[0] == expected


def _request(path: str, *, route: str | None = None, method: str = "GET") -> types.SimpleNamespace:
    """Build a stub carrying every request attribute the reporting path reads."""
    return types.SimpleNamespace(
        scope={"route": types.SimpleNamespace(path=route) if route is not None else None},
        url=types.SimpleNamespace(path=path),
        method=method,
        headers={},
        query_params={},
        cookies={},
        path_params={},
        state=types.SimpleNamespace(),
    )


def test_capture_invalid_request_records_route_context_and_fingerprint(monkeypatch):
    scopes = []
    messages = []

    class FakeScope:
        def __enter__(self):
            scopes.append(self)
            self.tags = []
            self.contexts = []
            self.fingerprint = None
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def set_tag(self, name, value):
            self.tags.append((name, value))

        def set_context(self, name, context):
            self.contexts.append((name, context))

    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=FakeScope,
        capture_message=lambda message, level: messages.append((message, level)),
    )
    request = _request("/optimize/abc", route="/optimize/{job_id}")
    detail = [{"loc": ("path", "job_id"), "msg": "missing"}]
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

    capture_invalid_request(request, 422, detail)

    assert messages == [("Invalid API request", "warning")]
    assert len(scopes) == 1
    scope = scopes[0]
    assert scope.tags == [
        ("request.invalid", True),
        ("http.status_code", 422),
        ("http.method", "GET"),
        ("http.route", "/optimize/{job_id}"),
    ]
    assert scope.contexts == [
        (
            "invalid_request",
            {
                "path": "/optimize/abc",
                "route": "/optimize/{job_id}",
                "method": "GET",
                "status_code": 422,
                "detail": [{"loc": ["path", "job_id"], "msg": "missing"}],
            },
        )
    ]
    assert scope.fingerprint == ["invalid-request", "422", "/optimize/{job_id}"]


@pytest.mark.parametrize("route", [None, "/optimize/{job_id}"])
def test_capture_invalid_request_ignores_not_found(monkeypatch, route):
    request = _request("/optimize/missing", route=route)
    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=lambda: pytest.fail("404 response reached Sentry"),
    )
    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

    capture_invalid_request(request, 404, "Not Found")


def test_capture_invalid_request_ignores_unauthorized():
    """Unauthenticated probes of a protected public deployment are expected traffic."""
    request = _request("/optimize/options")
    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=lambda: pytest.fail("401 response reached Sentry"),
    )
    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
        monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

        capture_invalid_request(request, 401, "Backend credentials are required.")


def test_capture_invalid_request_ignores_method_not_allowed():
    """Unauthenticated scanners probing wrong HTTP methods must not flood Sentry."""
    request = _request("/info", method="POST")
    fake_sentry_sdk = types.SimpleNamespace(
        new_scope=lambda: pytest.fail("405 response reached Sentry"),
    )
    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
        monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry_sdk)

        capture_invalid_request(request, 405, "Method Not Allowed")


def test_service_events_and_logs_include_build_release_and_api_version_with_real_sdk():
    # A subprocess keeps SDK integrations and root logging isolated from pytest.
    script = """
import io
import logging
import os
import sentry_sdk
from nurse_scheduling import sentry
from nurse_scheduling.service_logging import configure_service_logging

os.environ.pop("SENTRY_RELEASE", None)
captured = []
captured_events = []
captured_spans = []
original_init = sentry_sdk.init

def capture_init(**kwargs):
    original_before_send = kwargs["before_send"]
    original_before_send_span = kwargs["before_send_span"]
    kwargs["before_send"] = lambda event, hint: captured_events.append(original_before_send(event, hint)) or event
    kwargs["before_send_span"] = lambda span, hint: captured_spans.append(original_before_send_span(span, hint)) or span
    return original_init(
        **kwargs, transport=lambda envelope: None,
        before_send_log=lambda log, hint: captured.append(log) or log,
    )

sentry_sdk.init = capture_init
sentry._should_enable_sentry = lambda: True
sentry.init_sentry("v0.2.0-572-gbecfc27f", app="ai-backend", api_version="0.2.0")
logger = logging.getLogger("nurse_scheduling.ai")
configure_service_logging(logger)
assert logging.getLogger().level == logging.WARNING
logger.info("service started")
logger.error("service error")

def fail_database_call():
    # Logged database errors carry psycopg's connection settings in stack frame variables.
    conninfo = "host=db password=dsn-probe"
    params = {"host": "db", "password": "params-probe"}
    raise ValueError("database probe")

with sentry_sdk.start_span(name="stream probe", attributes={"url.full": "https://example.test/events?token=span-probe"}):
    try:
        fail_database_call()
    except ValueError:
        sentry_sdk.capture_exception()
sentry_sdk.capture_message("service event")
sentry.flush_sentry()
record = next(log for log in captured if log["body"] == "service started")
assert record["attributes"]["sentry.release"] == "nurse-scheduling@v0.2.0-572-gbecfc27f"
assert record["attributes"]["api_version"] == "0.2.0"
event = next(event for event in captured_events if event.get("message") == "service event")
assert event["release"] == record["attributes"]["sentry.release"]
assert event["tags"]["api_version"] == "0.2.0"
assert "threads" not in event
assert any(event.get("logentry", {}).get("formatted") == "service error" for event in captured_events)
db_error = next(event for event in captured_events if event.get("exception"))
frame = db_error["exception"]["values"][0]["stacktrace"]["frames"][-1]
assert frame["vars"]["conninfo"] == "[Filtered]"
assert "params-probe" not in str(frame["vars"]["params"])
assert frame["vars"]["params"]["host"] == "'db'"
span = next(span for span in captured_spans if span["name"] == "stream probe")
assert span["attributes"]["url.full"] == "https://example.test/events?token=[Filtered]"

root = logging.getLogger()
handler = logging.StreamHandler(io.StringIO())
root.handlers = [handler]
root.setLevel(logging.ERROR)
configure_service_logging(logger)
assert root.handlers == [handler]
assert root.level == logging.ERROR
assert logger.level == logging.INFO
"""
    result = subprocess.run([sys.executable, "-c", script], check=False, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr


def test_ai_preserves_multipart_upload_limits_with_sentry_enabled():
    script = """
import asyncio
import httpx
import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration
from nurse_scheduling import sentry
from tests.test_ai_basic import AI_AUTH_HEADERS, FakeProvider, create_test_app, make_settings, schedule_spec_yaml

original_init = sentry_sdk.init
sentry_sdk.init = lambda **kwargs: original_init(**kwargs, transport=lambda envelope: None)
sentry._should_enable_sentry = lambda: True

async def exercise():
    app = create_test_app(settings=make_settings(max_attachment_bytes=4, max_attachment_files=2), provider=FakeProvider())
    assert sentry_sdk.get_client().get_integration(FastApiIntegration) is not None
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers=AI_AUTH_HEADERS
    ) as client:
        session = await client.post("/v1/sessions", json={"schedule_spec_yaml": schedule_spec_yaml()})
        assert session.is_success, session.text
        url = f"/v1/sessions/{session.json()['id']}/uploads"
        accepted = await asyncio.wait_for(
            client.post(url, files={"files": ("four.txt", b"1234", "text/plain")}), timeout=5,
        )
        assert accepted.status_code == 201, accepted.text
        small_oversized = await client.post(url, files={"files": ("five.txt", b"12345", "text/plain")})
        assert small_oversized.status_code == 413, small_oversized.text

        async def chunks():
            yield b'--probe\\r\\nContent-Disposition: form-data; name="files"; filename="large.txt"\\r\\n\\r\\n'
            for _ in range(10):
                yield b"x" * 10_000
            yield b"\\r\\n--probe--\\r\\n"

        oversized = await asyncio.wait_for(
            client.post(url, content=chunks(), headers={"Content-Type": "multipart/form-data; boundary=probe"}),
            timeout=5,
        )
        assert oversized.status_code == 413, oversized.text
        assert (await client.get(url)).json() == accepted.json()

asyncio.run(exercise())
sentry.flush_sentry()
"""
    result = subprocess.run([sys.executable, "-c", script], check=False, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
