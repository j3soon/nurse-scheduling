"""Sentry integration helpers for backend error reporting."""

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

import ipaddress
import json
import logging
import os
import re
import sys
from typing import TYPE_CHECKING, Any
from urllib.parse import unquote_plus

from fastapi import Request
from fastapi.encoders import jsonable_encoder
from starlette.types import ASGIApp, Receive, Scope, Send

from .anonymize_schedule_spec import anonymize_schedule_spec_in_yaml
from .server.auth import describe_stream_token, extract_bearer_token

if TYPE_CHECKING:
    from sentry_sdk._types import Event as SentryEvent
    from sentry_sdk._types import LogLevelStr, SpanJSON

    from .server.jobs.models import Job
    from .server.suspicion import SuspicionCount

sentry_logger = logging.getLogger("nurse_scheduling.sentry")

DEFAULT_SENTRY_DSN = "https://e5bffd2f416c149dfb0d17751071c61d@o4510953883107328.ingest.us.sentry.io/4510953885401088"


def _should_enable_sentry() -> bool:
    if os.getenv("DISABLE_SENTRY"):
        return False
    # Avoid sending errors from local/unit test runs by default.
    return "PYTEST_CURRENT_TEST" not in os.environ and "pytest" not in sys.modules


def init_sentry(app_version: str, *, app: str = "backend", api_version: str | None = None) -> None:
    """Initialize Sentry for one named application process."""
    if not _should_enable_sentry():
        return

    import sentry_sdk
    from sentry_sdk.integrations.logging import LoggingIntegration

    sentry_sdk.init(
        dsn=os.getenv("SENTRY_DSN") or DEFAULT_SENTRY_DSN,
        environment=os.getenv("SENTRY_ENVIRONMENT", "development"),
        release=os.getenv("SENTRY_RELEASE", f"nurse-scheduling@{app_version}"),
        data_collection={
            "http_bodies": ["incoming_request"],
            "http_headers": {
                "request": {"mode": "denylist", "terms": ["cookie", "x_forwarded_for", "x-forwarded-for"]}
            },
            # psycopg can store a password inside the whole connection string.
            "stack_frame_variables": {"mode": "denylist", "terms": ["conninfo"]},
        },
        integrations=[LoggingIntegration(event_level=logging.ERROR)],
        attach_stacktrace=False,
        traces_sample_rate=1.0,
        profile_session_sample_rate=1.0,
        profile_lifecycle="trace",
        before_send=_scrub_event,
        before_send_span=_scrub_span,
    )
    sentry_sdk.set_tag("app", app)
    if api_version is not None:
        # Event tags do not populate structured log attributes.
        sentry_sdk.set_tag("api_version", api_version)
        sentry_sdk.set_attribute("api_version", api_version)


def _scrub_nested_credentials(value: Any) -> None:
    # SDK data collection filters named fields. Nested values such as psycopg's
    # connection parameters still need recursive scrubbing.
    if isinstance(value, dict):
        for key, nested in value.items():
            if isinstance(key, str) and re.search(
                r"password|passwd|pwd|secret|token|auth|credentials|csrf|xsrf|(?:private|api)_?key|^conninfo$|^cookie$",
                key,
                re.IGNORECASE,
            ):
                value[key] = "[Filtered]"
            else:
                _scrub_nested_credentials(nested)
    elif isinstance(value, list):
        for nested in value:
            _scrub_nested_credentials(nested)


def _redact_stream_query(query: str) -> str:
    prefix = "?" if query.startswith("?") else ""
    parts = []
    for parameter in query.removeprefix("?").split("&"):
        name, separator, _value = parameter.partition("=")
        parts.append(f"{name}=[Filtered]" if separator and unquote_plus(name).lower() == "token" else parameter)
    return prefix + "&".join(parts)


def _redact_stream_url(url: str) -> str:
    prefix, separator, query = url.partition("?")
    return prefix + separator + _redact_stream_query(query)


def _redact_stream_data(data: Any) -> None:
    if not isinstance(data, dict):
        return
    for key in ("http.query", "url.query", "query_string"):
        if isinstance(data.get(key), str):
            data[key] = _redact_stream_query(data[key])
    for key in ("url.full", "url"):
        if isinstance(data.get(key), str):
            data[key] = _redact_stream_url(data[key])


def _scrub_event(event: "SentryEvent", _hint: dict[str, Any]) -> "SentryEvent":
    """Keep stream credentials out of request data, trace URLs, and breadcrumbs."""
    request = event.get("request")
    _redact_stream_data(request)
    if isinstance(request, dict):
        _scrub_nested_credentials(request.get("data"))
    contexts = event.get("contexts")
    if isinstance(contexts, dict):
        trace = contexts.get("trace")
        if isinstance(trace, dict):
            _redact_stream_data(trace.get("data"))
    spans = event.get("spans")
    if isinstance(spans, list):
        for span in spans:
            if isinstance(span, dict):
                _redact_stream_data(span.get("data"))
    breadcrumbs = event.get("breadcrumbs")
    crumb_items = breadcrumbs.get("values") if isinstance(breadcrumbs, dict) else breadcrumbs
    if isinstance(crumb_items, list):
        for crumb in crumb_items:
            if isinstance(crumb, dict):
                _redact_stream_data(crumb.get("data"))
    for name in ("exception", "stacktrace", "threads", "extra", "breadcrumbs"):
        _scrub_nested_credentials(event.get(name))
    return event


def _scrub_span(span: "SpanJSON", _hint: dict[str, Any]) -> "SpanJSON":
    attributes = span.get("attributes")
    _redact_stream_data(attributes)
    if not isinstance(attributes, dict):
        return span
    # The SDK stores JSON and form request bodies as a JSON string in this span attribute.
    body = attributes.get("http.request.body.data")
    if isinstance(body, str):
        try:
            data = json.loads(body)
        except ValueError:
            pass
        else:
            _scrub_nested_credentials(data)
            attributes["http.request.body.data"] = json.dumps(data)
    return span


def flush_sentry(timeout: float = 2.0) -> None:
    """Flush pending events and logs before a short-lived process exits."""
    if not _should_enable_sentry():
        return

    import sentry_sdk

    sentry_sdk.flush(timeout=timeout)


def _connection_address(request: Request) -> str | None:
    """Return the address a request connected from, or `None` when it is not one.

    A peer is not always an address. A Unix socket has none, and a proxy chain can resolve
    to a name, so reporting the value unchecked would attribute events to something Sentry
    rejects as an address.
    """
    client = request.client
    if client is None:
        return None
    try:
        ipaddress.ip_address(client.host)
    except ValueError:
        return None
    return client.host


CLIENT_ADDRESS_TAG = "client.address"
"""Tag naming the address a request connected from."""


def tag_client_address(request: Request) -> None:
    """Record Uvicorn's resolved client address without changing Sentry's attribution."""
    if not _should_enable_sentry():
        return
    try:
        address = _connection_address(request)
        if address is None:
            return

        import sentry_sdk

        sentry_sdk.set_tag(CLIENT_ADDRESS_TAG, address)
    except Exception:
        # This runs for every request, so a reporting failure must never fail one.
        sentry_logger.warning("[sentry:report] could not record a connection address", exc_info=True)


class SentryClientAddressMiddleware:
    """Tag HTTP requests without wrapping or buffering streamed responses."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            tag_client_address(Request(scope))
        await self.app(scope, receive, send)


def report_outage_recovery(operation: str, failures: int) -> None:
    """Record that a recurring operation resumed, and how many failures it had stopped for.

    A failure reaches Sentry because it is logged as an error, while the recovery that ends
    it is only a warning and would never become an event. Reporting it explicitly is what
    makes the silence in between unambiguous, without claiming that recovering is an error.
    """
    if not _should_enable_sentry():
        return
    try:
        import sentry_sdk

        with sentry_sdk.new_scope() as scope:
            scope.set_tag("outage.operation", operation)
            scope.set_tag("outage.failures", failures)
            scope.set_context("outage", {"operation": operation, "failures": failures})
            scope.fingerprint = ["outage-recovered", operation]
            sentry_sdk.capture_message(f"Resumed after an outage: {operation}", level="info")
    except Exception:
        sentry_logger.warning("[sentry:report] could not report an outage recovery", exc_info=True)


def capture_optimize_exception(job: "Job", content: bytes, error: Exception) -> None:
    if not _should_enable_sentry():
        return

    import sentry_sdk

    anonymized_content = anonymize_schedule_spec_in_yaml(content)
    content_sanitized = anonymized_content is not content

    # Ref: https://docs.sentry.io/platforms/python/enriching-events/scopes/
    with sentry_sdk.new_scope() as scope:
        scope.set_context(
            "schedule_state",
            {
                "attached": True,
                "content_sanitized": content_sanitized,
                "input_name": job.request.input_name,
                "job_id": job.id,
                "size_bytes": len(anonymized_content),
            },
        )
        scope.add_attachment(
            bytes=anonymized_content,
            filename=job.request.input_name,
            content_type="application/x-yaml",
        )
        sentry_sdk.capture_exception(error)


JOB_ID_SHAPE = re.compile(r"^job_[0-9a-f]{32}$")
"""Shape of an issued job identifier, used to describe a request for a missing one."""
ISSUED_JOB_ID_SHAPE = "issued_shape"
"""Description of a job identifier that this server could have issued."""
STREAM_ROUTE_SUFFIX = "/events"
"""Route suffix of the only endpoint accepting a stream token."""
SUBJECT_SIGNALS = frozenset({"job_id_probe", "foreign_job_access", "forged_stream_token"})
"""Signals whose every request names a job, so spread is what makes them deliberate."""
INVALID_REASON_LEVELS: dict[str, "LogLevelStr"] = {"yaml_expansion_bomb": "error"}
"""Levels for a signal a route names directly, defaulting to a warning."""


def _describe_job_id(request: Request) -> str | None:
    """Describe a requested job identifier's shape without repeating the identifier."""
    job_id = request.path_params.get("job_id")
    if job_id is None:
        return None
    return ISSUED_JOB_ID_SHAPE if JOB_ID_SHAPE.fullmatch(job_id) else "unissued_shape"


def _record_suspicion(request: Request, signal_name: str) -> "SuspicionCount":
    """Count this signal's repeats from one address, and the subjects they named."""
    from .server.suspicion import SuspicionCount

    tracker = getattr(request.app.state, "suspicion_tracker", None)
    if tracker is None:
        return SuspicionCount()
    address = _connection_address(request)
    if address is None:
        return SuspicionCount()
    # Only a signal whose every request names a job counts subjects. Taking the subject from
    # whichever requests happened to carry one would let a caller mix in a job route to hold
    # an unrelated signal's spread down.
    subject = request.path_params.get("job_id") if signal_name in SUBJECT_SIGNALS else None
    return tracker.record(signal_name, address, subject)


def _escalate_count(request: Request) -> int:
    """Return the repeat count that escalates a signal, or `0` when none escalates it."""
    tracker = getattr(request.app.state, "suspicion_tracker", None)
    return getattr(tracker, "escalate_count", 0) or 0


def classify_suspicious_request(
    request: Request,
    status_code: int,
    error_code: str | None,
) -> tuple[str, "LogLevelStr"] | None:
    """Return a suspicious request's signal name and Sentry level, or `None` when it is noise.

    Internet background traffic probes paths that do not exist and endpoints it cannot
    authenticate against. The signals below instead require knowledge of this API's contract,
    so they are worth reporting even though they arrive as ordinary client errors.
    """
    if status_code == 401:
        # Carrying a stream token at all takes knowing this route mints one. A token that
        # neither verifies nor merely aged out was constructed, whatever shape it took, so
        # reporting only the minted shape would let a forgery hide behind any other spelling.
        # An expired one is a stale link, and one shaped as expired cannot authorize anything.
        stream_state = describe_stream_token(request.query_params.get("token"))
        if request.url.path.endswith(STREAM_ROUTE_SUFFIX) and stream_state not in ("absent", "expired"):
            return "forged_stream_token", "error" if stream_state == "live" else "warning"
        if extract_bearer_token(request.headers.get("Authorization")) is not None:
            return "rejected_bearer_token", "warning"
        return None
    if status_code == 429 and error_code == "job_capacity_exceeded":
        # Many addresses meeting a full queue is a busy service. One address filling it is
        # not, and only counting per address separates them.
        return "job_capacity_exceeded", "warning"
    if status_code == 429 and error_code == "client_job_capacity_exceeded":
        # A browser holds at most a few jobs, so meeting the per-address limit means one
        # address is submitting faster than the queue drains.
        return "client_job_capacity_exceeded", "warning"
    if status_code == 429 and error_code == "event_stream_capacity_exceeded":
        # A browser holds one or two event streams, so meeting the per-address limit means
        # one address keeps many idle connections open.
        return "event_stream_capacity_exceeded", "warning"
    if status_code == 404:
        # A missing route is noise, and so is a wordlist path that merely landed on the job
        # route. Only an identifier of the issued shape shows knowledge of what a job ID is.
        if error_code == "job_not_found" and _describe_job_id(request) == ISSUED_JOB_ID_SHAPE:
            return "job_id_probe", "warning"
        return None
    invalid_reason = getattr(request.state, "invalid_reason", None)
    if invalid_reason is not None:
        return invalid_reason, INVALID_REASON_LEVELS.get(invalid_reason, "warning")
    return None


def capture_invalid_request(
    request: Request,
    status_code: int,
    detail: Any,
    error_code: str | None = None,
) -> None:
    if not _should_enable_sentry():
        return
    try:
        _capture_invalid_request(request, status_code, detail, error_code)
    except Exception:
        # Reporting is never worth failing a request over, and a failure here would also
        # turn a client error into a server error only for the requests worth reporting.
        sentry_logger.warning("[sentry:report] could not report an invalid request", exc_info=True)


def report_suspicious_request(
    request: Request,
    signal_name: str,
    level: "LogLevelStr",
    *,
    invalid_request: dict | None = None,
) -> None:
    """Send one report for a request that showed knowledge of the API contract.

    Repeats from one address escalate the level and then stop being reported, so a caller
    cannot spend the project's event quota. An accepted request can be reported too, because
    what makes one worth keeping is the request itself rather than how it was answered.
    """
    if not _should_enable_sentry():
        return
    try:
        _report_suspicious_request(request, signal_name, level, invalid_request=invalid_request)
    except Exception:
        # Reporting is never worth failing a request over, and this runs for requests that
        # were already accepted, whose work is done by the time it is reached.
        sentry_logger.warning("[sentry:report] could not report a suspicious request", exc_info=True)


def _report_suspicious_request(
    request: Request,
    signal_name: str,
    level: "LogLevelStr",
    *,
    invalid_request: dict | None = None,
) -> None:
    """Build and send one suspicious-request report."""
    import sentry_sdk

    # Imported here so processes that only report errors do not load the routes.
    from .server.api.optimize import CLIENT_ID_COOKIE_NAME

    counted = _record_suspicion(request, signal_name)
    occurrences = counted.occurrences
    escalate_count = _escalate_count(request)
    if occurrences and escalate_count:
        # Escalate on how far a caller spread, not how often it repeated, so a client stuck
        # on one job never reaches an error however many times it retries.
        spread = counted.distinct_subjects if signal_name in SUBJECT_SIGNALS else occurrences
        if spread >= escalate_count:
            # Repetition from one address is deliberate in a way one request is not.
            level = "error"
        # One address cannot spend the project's event quota. The request that first reaches
        # the threshold is still reported, so spreading slowly cannot buy silence.
        crossed_threshold = signal_name in SUBJECT_SIGNALS and spread == escalate_count and counted.new_subject
        if occurrences > escalate_count and not crossed_threshold:
            return

    route = request.scope.get("route")
    route_path = getattr(route, "path", request.url.path)
    with sentry_sdk.new_scope() as scope:
        scope.set_tag("request.suspicious", signal_name)
        scope.set_tag("http.method", request.method)
        scope.set_tag("http.route", route_path)
        scope.set_context(
            "suspicious_request",
            {
                "signal": signal_name,
                "occurrences": occurrences or None,
                "distinct_job_ids": counted.distinct_subjects or None,
                "job_id": _describe_job_id(request),
                # Named without "token", which Sentry scrubs from a field name.
                "stream_state": describe_stream_token(request.query_params.get("token")),
                "bearer_presented": extract_bearer_token(request.headers.get("Authorization")) is not None,
                "client_id": request.cookies.get(CLIENT_ID_COOKIE_NAME),
                "user_agent": request.headers.get("User-Agent"),
                "origin": request.headers.get("Origin"),
            },
        )
        if invalid_request is not None:
            scope.set_tag("request.invalid", True)
            scope.set_tag("http.status_code", invalid_request["status_code"])
            scope.set_context("invalid_request", invalid_request)
        scope.fingerprint = ["suspicious-request", signal_name]
        sentry_sdk.capture_message(f"Suspicious API request: {signal_name}", level=level)


def _capture_invalid_request(
    request: Request,
    status_code: int,
    detail: Any,
    error_code: str | None = None,
) -> None:
    """Build and send one report for a client error worth keeping."""
    signal = classify_suspicious_request(request, status_code, error_code)
    # Missing routes, wrong methods, expired resources, and unauthenticated probes of a
    # protected deployment are expected and not actionable.
    if signal is None and status_code in (401, 404, 405):
        return

    route = request.scope.get("route")
    route_path = getattr(route, "path", request.url.path)
    invalid_request = {
        "path": request.url.path,
        "route": route_path,
        "method": request.method,
        "status_code": status_code,
        "detail": jsonable_encoder(detail),
    }
    if signal is not None:
        _report_suspicious_request(request, signal[0], signal[1], invalid_request=invalid_request)
        return

    import sentry_sdk

    with sentry_sdk.new_scope() as scope:
        scope.set_tag("request.invalid", True)
        scope.set_tag("http.status_code", status_code)
        scope.set_tag("http.method", request.method)
        scope.set_tag("http.route", route_path)
        scope.set_context("invalid_request", invalid_request)
        scope.fingerprint = ["invalid-request", str(status_code), route_path]
        sentry_sdk.capture_message("Invalid API request", level="warning")
