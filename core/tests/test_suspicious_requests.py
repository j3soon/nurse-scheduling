"""Tests for separating suspicious API requests from internet background noise."""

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
import sys
import threading
import time
import types
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
import pytest
import sentry_sdk.integrations.logging  # noqa: F401 - init_sentry loads it while captured fakes sentry_sdk.
from fastapi.testclient import TestClient

from nurse_scheduling.sentry import CLIENT_ADDRESS_TAG
from nurse_scheduling.server.api.optimize import CLIENT_ID_COOKIE_NAME
from nurse_scheduling.server.app import create_app
from nurse_scheduling.server.auth import create_stream_token, describe_stream_token, verify_stream_token
from nurse_scheduling.server.config import ServerSettings
from nurse_scheduling.server.jobs.models import OptimizationOutcome, OptimizationResult, StoredArtifact
from nurse_scheduling.server.jobs.runner import RunOutput
from nurse_scheduling.server.stores.memory import MemoryJobStore
from nurse_scheduling.server.suspicion import RedisSuspicionTracker

AUTH_TOKEN = "test-token-of-sufficient-length"
ISSUED_JOB_ID = "job_0123456789abcdef0123456789abcdef"
FORGED_SIGNATURE = "f" * 64


@pytest.fixture
def captured(monkeypatch):
    """Collect Sentry messages, levels, and contexts instead of sending them."""
    events = []
    tags = {}

    class FakeScope:
        def __init__(self):
            self.contexts = {}
            self.tags = {}
            self.fingerprint = None

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def set_tag(self, name, value):
            self.tags[name] = value

        def set_context(self, name, context):
            self.contexts[name] = context

    scopes = []

    def new_scope():
        scope = FakeScope()
        scopes.append(scope)
        return scope

    def capture_message(message, level="info"):
        events.append({"message": message, "level": level, "scope": scopes[-1]})

    monkeypatch.setattr("nurse_scheduling.sentry._should_enable_sentry", lambda: True)
    monkeypatch.setitem(
        sys.modules,
        "sentry_sdk",
        types.SimpleNamespace(
            # `create_app` initializes Sentry, which this fake accepts and discards.
            init=lambda **kwargs: None,
            set_attribute=lambda name, value: None,
            # Every request records the address it connected from before routing.
            set_tag=lambda name, value: tags.__setitem__(name, value),
            new_scope=new_scope,
            capture_message=capture_message,
        ),
    )
    return types.SimpleNamespace(events=events, tags=tags)


def _app(*, auth_token=None, **overrides):
    settings = ServerSettings(
        claim_poll_seconds=0.005,
        maintenance_interval_seconds=60,
        sse_keepalive_seconds=0.01,
        auth_token=auth_token,
        **overrides,
    )
    return create_app(settings=settings, store=MemoryJobStore(), start_background=False)


def _client(*, auth_token=None, connected_from=("203.0.113.7", 40000), **overrides) -> TestClient:
    return TestClient(_app(auth_token=auth_token, **overrides), client=connected_from)


def _signals(captured) -> list[tuple[str, str]]:
    """Return the reported signal name and level of every suspicious-request event."""
    return [
        (event["scope"].contexts["suspicious_request"]["signal"], event["level"])
        for event in captured.events
        if "suspicious_request" in event["scope"].contexts
    ]


def test_async_reporting_runs_off_the_request_event_loop(monkeypatch):
    reported_threads = []
    monkeypatch.setattr(
        "nurse_scheduling.server.app.capture_invalid_request",
        lambda *_args: reported_threads.append(threading.get_ident()),
    )
    monkeypatch.setattr(
        "nurse_scheduling.server.api.optimize.report_suspicious_request",
        lambda *_args: reported_threads.append(threading.get_ident()),
    )
    app = _app()

    async def make_requests():
        event_loop_thread = threading.get_ident()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
            missing = await client.get(f"/optimize/{ISSUED_JOB_ID}")
            malformed = await client.post(
                "/schedule_spec/optimize", data={"schedule_spec_yaml": "%YAML 1.3\n---\na: 1\n"}
            )
            invalid = await client.post(
                "/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha", "timeout": "nope"}
            )
        return event_loop_thread, missing, malformed, invalid

    event_loop_thread, missing, malformed, invalid = asyncio.run(make_requests())

    assert (missing.status_code, malformed.status_code, invalid.status_code) == (404, 202, 422)
    assert len(reported_threads) == 3
    assert all(thread != event_loop_thread for thread in reported_threads)


# Signals worth reporting: each one requires knowledge of this API's contract.


def test_missing_job_through_a_real_route_is_reported(captured):
    client = _client()

    response = client.get(f"/optimize/{ISSUED_JOB_ID}")

    assert response.status_code == 404
    assert _signals(captured) == [("job_id_probe", "warning")]
    assert captured.events[0]["scope"].contexts["suspicious_request"]["job_id"] == "issued_shape"
    assert captured.events[0]["scope"].fingerprint == ["suspicious-request", "job_id_probe"]


@pytest.mark.parametrize("path", ["/optimize/not-a-job-id", "/optimize/.env", "/optimize/wp-login.php"])
def test_a_wordlist_path_on_the_job_route_is_not_reported(captured, path):
    """The job route matches any single segment, so a scanner reaches it without knowing it."""
    client = _client()

    response = client.get(path)

    assert response.status_code == 404
    assert captured.events == []


def test_job_id_with_trailing_newline_is_not_mistaken_for_an_issued_id(captured):
    response = _client().get(f"/optimize/{ISSUED_JOB_ID}%0A")

    assert response.status_code == 404
    assert captured.events == []


def test_forged_stream_token_is_reported_as_an_error(captured):
    client = _client(auth_token=AUTH_TOKEN)
    expires_at = int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())

    response = client.get(f"/optimize/{ISSUED_JOB_ID}/events?token={expires_at}.{FORGED_SIGNATURE}")

    assert response.status_code == 401
    assert _signals(captured) == [("forged_stream_token", "error")]
    # Sentry scrubs a field whose name contains "token", so this one must not.
    assert captured.events[0]["scope"].contexts["suspicious_request"]["stream_state"] == "live"


@pytest.mark.parametrize(
    ("encoding", "level"),
    [
        ("{exp}.{sig}", "error"),
        ("+{exp}.{sig}", "warning"),
        ("{exp}.{SIG}", "warning"),
        (" {exp}.{sig}", "warning"),
    ],
)
def test_a_forged_token_cannot_hide_behind_another_spelling(captured, encoding, level):
    """`int` accepts spellings this server never mints, so shape alone must not gate reporting."""
    client = _client(auth_token=AUTH_TOKEN)
    expires_at = int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())
    token = encoding.format(exp=expires_at, sig=FORGED_SIGNATURE, SIG=FORGED_SIGNATURE.upper())

    response = client.get(f"/optimize/{ISSUED_JOB_ID}/events", params={"token": token})

    assert response.status_code == 401
    assert _signals(captured) == [("forged_stream_token", level)]


def test_rejected_bearer_token_is_reported(captured):
    client = _client(auth_token=AUTH_TOKEN)

    response = client.get("/optimize/options", headers={"Authorization": "Bearer wrong-token"})

    assert response.status_code == 401
    assert _signals(captured) == [("rejected_bearer_token", "warning")]
    assert captured.events[0]["scope"].contexts["suspicious_request"]["bearer_presented"] is True


def test_yaml_that_expands_past_the_limit_is_refused_and_reported(captured):
    """A few hundred bytes of aliases would otherwise spend a worker on their expansion."""
    client = _client()
    bomb = b"apiVersion: alpha\ndescription: &a [" + b",".join([b"x"] * 9) + b"]\n"
    for index in range(1, 8):
        previous, current = chr(ord("a") + index - 1), chr(ord("a") + index)
        bomb += f"k{current}: &{current} [{','.join(f'*{previous}' for _ in range(9))}]\n".encode()

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": bomb.decode()})

    assert response.status_code == 400
    assert _signals(captured) == [("yaml_expansion_bomb", "error")]


def test_ordinary_yaml_is_not_refused_as_an_expansion(captured):
    client = _client()

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha\n"})

    assert response.status_code == 202
    assert captured.events == []


def test_deeply_nested_yaml_is_refused_and_reported(captured):
    """Nesting is expensive to read, so it is refused on the same signal as an expansion."""
    client = _client()
    depth = 10_000
    payload = "apiVersion: alpha\nx: " + "[" * depth + "]" * depth + "\n"

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": payload})

    assert response.status_code == 400
    assert _signals(captured) == [("yaml_expansion_bomb", "error")]


def test_accepted_yaml_using_aliases_is_reported(captured):
    """Nothing this project produces uses an alias, so one marks a hand-built client."""
    client = _client()

    response = client.post(
        "/schedule_spec/optimize",
        data={"schedule_spec_yaml": "apiVersion: alpha\npeople: &p [Alice, Bob]\na: *p\n"},
    )

    assert response.status_code == 202
    assert _signals(captured) == [("yaml_aliases_used", "warning")]


def test_accepted_yaml_that_does_not_parse_is_reported(captured):
    """A real client serializes its data, so it does not submit something unparseable."""
    client = _client()

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha\n  bad: ["})

    assert response.status_code == 202
    assert _signals(captured) == [("yaml_unparseable", "warning")]


def test_filling_the_queue_is_reported(captured):
    """A busy service is many addresses meeting a full queue, not one address filling it."""
    client = _client(max_pending_jobs=1, max_retained_jobs=1)

    accepted = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"})
    refused = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"})

    assert (accepted.status_code, refused.status_code) == (202, 429)
    assert _signals(captured) == [("job_capacity_exceeded", "warning")]


def test_exceeding_the_per_address_job_limit_is_reported(captured):
    client = _client(max_pending_jobs_per_client=1)

    accepted = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"})
    refused = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"})

    assert (accepted.status_code, refused.status_code) == (202, 429)
    assert _signals(captured) == [("client_job_capacity_exceeded", "warning")]


def test_exceeding_the_per_address_event_stream_limit_is_reported(captured):
    client = _client(max_event_streams_per_client=1)
    job_id = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"}).json()["id"]
    # Hold the address's only slot, as an open stream would.
    assert client.app.state.event_stream_limiter.acquire("203.0.113.7")

    refused = client.get(f"/optimize/{job_id}/events")

    assert refused.status_code == 429
    assert _signals(captured) == [("event_stream_capacity_exceeded", "warning")]


def test_timeout_beyond_the_advertised_maximum_is_reported(captured):
    client = _client()

    response = client.post(
        "/schedule_spec/optimize",
        data={"schedule_spec_yaml": "apiVersion: alpha\n", "timeout": 10**9},
    )

    assert response.status_code == 400
    assert _signals(captured) == [("timeout_out_of_range", "warning")]


# Background noise: none of these reach Sentry.


def test_unmatched_route_is_not_reported(captured):
    client = _client()

    response = client.get("/wp-admin/setup-config.php")

    assert response.status_code == 404
    assert captured.events == []


def test_missing_credentials_are_not_reported(captured):
    client = _client(auth_token=AUTH_TOKEN)

    response = client.get("/optimize/options")

    assert response.status_code == 401
    assert captured.events == []


def test_expired_stream_token_is_not_reported(captured):
    client = _client(auth_token=AUTH_TOKEN)
    expired = create_stream_token(
        AUTH_TOKEN,
        ISSUED_JOB_ID,
        ttl_seconds=-3600,
        now=datetime.now(timezone.utc),
    )

    response = client.get(f"/optimize/{ISSUED_JOB_ID}/events?token={expired}")

    assert response.status_code == 401
    assert captured.events == []


def test_accepted_request_within_the_advertised_range_is_not_reported(captured):
    client = _client()

    response = client.post(
        "/schedule_spec/optimize",
        data={"schedule_spec_yaml": "apiVersion: alpha\n", "timeout": 60},
    )

    assert response.status_code == 202
    assert captured.events == []


# Token description underpins the stream-token signal.


@pytest.mark.parametrize(
    ("token", "expected"),
    [
        (None, "absent"),
        ("", "absent"),
        ("not-a-token", "malformed"),
        ("1700000000.short", "malformed"),
        (f"1700000000.{FORGED_SIGNATURE}", "expired"),
    ],
)
def test_describe_stream_token_classifies_shape_and_freshness(token, expected):
    assert describe_stream_token(token) == expected


def test_describe_stream_token_reports_an_unexpired_token_as_live():
    live = create_stream_token(AUTH_TOKEN, ISSUED_JOB_ID, ttl_seconds=3600)

    assert describe_stream_token(live) == "live"


def test_stream_token_with_trailing_newline_is_rejected():
    live = create_stream_token(AUTH_TOKEN, ISSUED_JOB_ID, ttl_seconds=3600)

    assert describe_stream_token(f"{live}\n") == "malformed"
    assert not verify_stream_token(AUTH_TOKEN, ISSUED_JOB_ID, f"{live}\n")


# Address attribution: the connection address is recorded beside Sentry's own.


def test_a_peer_that_is_not_an_address_is_left_to_sentry(captured):
    """Recording a name Sentry cannot parse would tag every such event as invalid."""
    client = _client(connected_from=("not-an-address", 50000))

    response = client.get(f"/optimize/{ISSUED_JOB_ID}")

    assert response.status_code == 404
    assert _signals(captured) == [("job_id_probe", "warning")]
    assert CLIENT_ADDRESS_TAG not in captured.tags


def test_a_connection_address_is_recorded_on_every_request(captured):
    client = _client(connected_from=("203.0.113.7", 40000))

    client.get("/ready", headers={"X-Forwarded-For": "192.0.2.99"})

    # Sentry's own attribution keeps the claimed address; this records the real one.
    assert captured.tags[CLIENT_ADDRESS_TAG] == "203.0.113.7"


# Repetition: one request is a mistake, the same one repeated is deliberate.


def test_probing_distinct_identifiers_escalates_to_an_error(captured):
    """Working through identifiers is enumeration, whatever each individual miss looks like."""
    client = _client(suspicion_escalate_count=3)

    for index in range(3):
        client.get(f"/optimize/job_{index:032x}")

    assert _signals(captured) == [
        ("job_id_probe", "warning"),
        ("job_id_probe", "warning"),
        ("job_id_probe", "error"),
    ]
    contexts = [event["scope"].contexts["suspicious_request"] for event in captured.events]
    assert [context["occurrences"] for context in contexts] == [1, 2, 3]
    assert [context["distinct_job_ids"] for context in contexts] == [1, 2, 3]


def test_retrying_one_identifier_never_escalates(captured):
    """A tab polling a deleted job repeats without ever working through anything."""
    client = _client(suspicion_escalate_count=3)

    for _ in range(3):
        client.get(f"/optimize/{ISSUED_JOB_ID}")

    assert {level for _, level in _signals(captured)} == {"warning"}
    contexts = [event["scope"].contexts["suspicious_request"] for event in captured.events]
    assert [context["distinct_job_ids"] for context in contexts] == [1, 1, 1]


def test_retrying_a_malformed_stream_token_for_one_job_never_escalates(captured):
    client = _client(auth_token=AUTH_TOKEN, suspicion_escalate_count=3)

    for _ in range(3):
        assert client.get(f"/optimize/{ISSUED_JOB_ID}/events?token=malformed").status_code == 401

    assert _signals(captured) == [("forged_stream_token", "warning")] * 3
    contexts = [event["scope"].contexts["suspicious_request"] for event in captured.events]
    assert [context["distinct_job_ids"] for context in contexts] == [1, 1, 1]


def test_probes_from_different_addresses_do_not_escalate_each_other(captured):
    # One application, so one shared tracker, which is what makes the addresses the variable.
    app = _app(suspicion_escalate_count=3)

    for last_octet in range(3):
        TestClient(app, client=(f"203.0.113.{last_octet}", 40000)).get(f"/optimize/{ISSUED_JOB_ID}")

    assert {level for _, level in _signals(captured)} == {"warning"}
    contexts = [event["scope"].contexts["suspicious_request"] for event in captured.events]
    assert [context["occurrences"] for context in contexts] == [1, 1, 1]


def test_counting_is_skipped_when_disabled(captured):
    client = _client(suspicion_enabled=False)

    client.get(f"/optimize/{ISSUED_JOB_ID}")

    assert _signals(captured) == [("job_id_probe", "warning")]
    assert captured.events[0]["scope"].contexts["suspicious_request"]["occurrences"] is None


# Invariants: reporting must be invisible to the caller and unable to fail a request.


def test_a_reported_request_answers_exactly_like_an_unreported_one(captured):
    """A caller must not be able to tell which requests were reported.

    Both requests miss a job and answer identically. Only one is reported, because only one
    used an identifier this server could have issued.
    """
    client = _client()

    reported = client.get(f"/optimize/{ISSUED_JOB_ID}")
    unreported = client.get("/optimize/wp-login.php")

    assert _signals(captured) == [("job_id_probe", "warning")]
    assert (reported.status_code, reported.content) == (unreported.status_code, unreported.content)
    ignored = {"date", "server"}
    assert {k: v for k, v in reported.headers.items() if k.lower() not in ignored} == {
        k: v for k, v in unreported.headers.items() if k.lower() not in ignored
    }


def test_a_failing_tracker_leaves_the_response_alone(captured):
    """Counting is advisory, so any failure in it must not become a server error."""

    class FailingTracker:
        escalate_count = 5

        def record(self, signal, address, subject=None):
            raise RuntimeError("redis pool exhausted")

    app = _app()
    app.state.suspicion_tracker = FailingTracker()

    response = TestClient(app, client=("203.0.113.7", 40000)).get(f"/optimize/{ISSUED_JOB_ID}")

    assert response.status_code == 404
    assert response.json() == {"error": {"code": "job_not_found", "message": "Job was not found"}}


def test_redis_outage_does_not_escalate_or_suppress_reports(captured):
    class FailingRedis:
        def pipeline(self, transaction=False):
            raise ConnectionError("redis unavailable")

    app = _app(suspicion_escalate_count=3)
    app.state.suspicion_tracker = RedisSuspicionTracker(
        FailingRedis(), salt="salt", window_seconds=300, escalate_count=3
    )
    client = TestClient(app, client=("203.0.113.7", 40000))

    for index in range(5):
        assert client.get(f"/optimize/job_{index:032x}").status_code == 404

    assert _signals(captured) == [("job_id_probe", "warning")] * 5


def test_a_failing_address_tag_leaves_the_response_alone(monkeypatch, captured):
    """The tag runs on every request, so its failure must not fail an ordinary one."""

    def explode(request):
        raise RuntimeError("scope unavailable")

    # Fails inside the reporting helper, which is where a real failure would arise.
    monkeypatch.setattr("nurse_scheduling.sentry._connection_address", explode)

    response = _client().get("/ready")

    assert response.status_code == 200


def test_one_address_cannot_spend_the_event_quota(captured):
    """Repeats past the escalation point keep counting but stop being reported."""
    client = _client(suspicion_escalate_count=3)

    for index in range(8):
        client.get(f"/optimize/job_{index:032x}")

    assert _signals(captured) == [
        ("job_id_probe", "warning"),
        ("job_id_probe", "warning"),
        ("job_id_probe", "error"),
    ]


def test_repeating_after_distinct_job_escalation_stays_capped(captured):
    client = _client(suspicion_escalate_count=3)

    for index in range(3):
        client.get(f"/optimize/job_{index:032x}")
    for _ in range(8):
        client.get("/optimize/job_00000000000000000000000000000002")

    assert _signals(captured) == [
        ("job_id_probe", "warning"),
        ("job_id_probe", "warning"),
        ("job_id_probe", "error"),
    ]


def test_a_failing_tracker_leaves_an_accepted_response_alone(captured):
    """The job is queued before this reports, so a failure here would lose a running job."""

    class FailingTracker:
        escalate_count = 5

        def record(self, signal, address, subject=None):
            raise RuntimeError("redis pool exhausted")

    app = _app()
    app.state.suspicion_tracker = FailingTracker()
    client = TestClient(app, client=("203.0.113.7", 40000))

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha\n  bad: ["})

    assert response.status_code == 202
    assert response.json()["id"].startswith("job_")


def test_an_unsupported_version_directive_is_not_a_server_error(captured):
    """The parser raises a bare assertion for this, which would otherwise reach the client."""
    client = _client()

    response = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "%YAML 1.3\n---\na: 1\n"})

    assert response.status_code == 202
    assert _signals(captured) == [("yaml_unparseable", "warning")]


def test_a_job_route_cannot_hold_down_another_signal(captured):
    """Counting subjects from whichever request carried one would let a caller mix them in."""
    client = _client(auth_token=AUTH_TOKEN, suspicion_escalate_count=3)
    wrong = {"Authorization": "Bearer wrong-token-value"}

    client.get("/optimize/options", headers=wrong)
    client.get("/optimize/options", headers=wrong)
    # A job route names a job, which must not become this signal's spread.
    client.get(f"/optimize/{ISSUED_JOB_ID}", headers=wrong)

    assert _signals(captured)[-1] == ("rejected_bearer_token", "error")


def test_spreading_slowly_past_the_cap_still_reports_the_escalation(captured):
    """Repeating one identifier first would otherwise push the escalation past the cap."""
    client = _client(suspicion_escalate_count=3)

    client.get(f"/optimize/{ISSUED_JOB_ID}")
    client.get(f"/optimize/{ISSUED_JOB_ID}")
    for index in range(3):
        client.get(f"/optimize/job_{index:032x}")

    assert ("job_id_probe", "error") in _signals(captured)


# A job identifier is the only thing guarding a job, so who reaches one is worth knowing.


class _CompletingRunner:
    """Finishes every job immediately so its artifact can be downloaded."""

    def run(self, job, input_bytes, *, event_callback, should_stop):
        return RunOutput(
            result=OptimizationResult(
                outcome=OptimizationOutcome.OPTIMAL,
                score=0,
                solver_status="OPTIMAL",
                termination_reason="solver_finished",
            ),
            artifact=StoredArtifact("schedule.xlsx", "application/test", b"schedule"),
        )


def _completed_job(**overrides) -> tuple[TestClient, str]:
    """Return a client holding its own cookie and the identifier of a job it completed."""
    settings = ServerSettings(
        claim_poll_seconds=0.005, maintenance_interval_seconds=60, sse_keepalive_seconds=0.01, **overrides
    )
    app = create_app(settings=settings, store=MemoryJobStore(), runner=_CompletingRunner(), start_background=True)
    client = TestClient(app, client=("203.0.113.7", 40000))
    client.__enter__()
    job_id = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"}).json()["id"]
    for _ in range(400):
        if client.get(f"/optimize/{job_id}").json()["terminal"]:
            break
        time.sleep(0.01)
    return client, job_id


@pytest.mark.parametrize("suffix", ["", "/events"])
def test_reading_another_browsers_job_is_reported(captured, suffix):
    client, job_id = _completed_job()
    try:
        captured.events.clear()
        client.cookies.delete(CLIENT_ID_COOKIE_NAME)
        client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

        response = client.get(f"/optimize/{job_id}{suffix}")

        assert response.status_code == 200
        assert _signals(captured) == [("foreign_job_access", "warning")]
    finally:
        client.__exit__(None, None, None)


def test_cancelling_another_browsers_job_is_reported(captured):
    client = _client()
    job_id = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"}).json()["id"]
    captured.events.clear()
    client.cookies.delete(CLIENT_ID_COOKIE_NAME)
    client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

    response = client.post(f"/optimize/{job_id}/cancel")

    assert response.status_code == 202
    assert _signals(captured) == [("foreign_job_access", "warning")]


@pytest.mark.parametrize("method,suffix", [("delete", ""), ("post", "/finish-now")])
def test_failed_control_of_another_browsers_job_is_reported(captured, method, suffix):
    client = _client()
    job_id = client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"}).json()["id"]
    captured.events.clear()
    client.cookies.delete(CLIENT_ID_COOKIE_NAME)
    client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

    response = getattr(client, method)(f"/optimize/{job_id}{suffix}")

    assert response.status_code == 409
    assert _signals(captured) == [("foreign_job_access", "warning")]


def test_foreign_job_access_escalates_on_distinct_jobs(captured):
    client = _client(suspicion_escalate_count=3)
    job_ids = [
        client.post("/schedule_spec/optimize", data={"schedule_spec_yaml": "apiVersion: alpha"}).json()["id"]
        for _ in range(3)
    ]
    captured.events.clear()
    client.cookies.delete(CLIENT_ID_COOKIE_NAME)
    client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

    for job_id in (job_ids[0], job_ids[0], job_ids[1], job_ids[2]):
        assert client.get(f"/optimize/{job_id}").status_code == 200

    assert _signals(captured) == [
        ("foreign_job_access", "warning"),
        ("foreign_job_access", "warning"),
        ("foreign_job_access", "warning"),
        ("foreign_job_access", "error"),
    ]
    contexts = [event["scope"].contexts["suspicious_request"] for event in captured.events]
    assert [context["distinct_job_ids"] for context in contexts] == [1, 1, 2, 3]


def test_downloading_another_browsers_job_is_reported(captured):
    client, job_id = _completed_job()
    try:
        captured.events.clear()

        client.cookies.delete(CLIENT_ID_COOKIE_NAME)
        client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

        response = client.get(f"/optimize/{job_id}/xlsx")

        assert response.status_code == 200
        assert _signals(captured) == [("foreign_job_access", "warning")]
    finally:
        client.__exit__(None, None, None)


def test_downloading_your_own_job_is_not_reported(captured):
    client, job_id = _completed_job()
    try:
        captured.events.clear()

        response = client.get(f"/optimize/{job_id}/xlsx")

        assert response.status_code == 200
        assert captured.events == []
    finally:
        client.__exit__(None, None, None)


def test_an_api_client_without_a_cookie_is_not_reported(captured):
    """A script that discards its cookie is an ordinary caller, not someone else's browser."""
    client, job_id = _completed_job()
    try:
        captured.events.clear()
        client.cookies.clear()

        response = client.get(f"/optimize/{job_id}/xlsx")

        assert response.status_code == 200
        assert captured.events == []
    finally:
        client.__exit__(None, None, None)


def test_deleting_another_browsers_job_is_reported(captured):
    client, job_id = _completed_job()
    try:
        captured.events.clear()

        client.cookies.delete(CLIENT_ID_COOKIE_NAME)
        client.cookies.set(CLIENT_ID_COOKIE_NAME, uuid4().hex)

        response = client.delete(f"/optimize/{job_id}")

        assert response.status_code == 204
        assert _signals(captured) == [("foreign_job_access", "warning")]
    finally:
        client.__exit__(None, None, None)
