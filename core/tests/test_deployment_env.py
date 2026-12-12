"""Tests that Compose and the environment examples agree with the code defaults."""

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

import os
from pathlib import Path
from unittest import mock

import pytest
import yaml

from nurse_scheduling.ai.config import AiSettings
from nurse_scheduling.server.config import ServerSettings
from nurse_scheduling.server.diagnostic import DiagnosticConfig
from nurse_scheduling.server.usage_report import UsageReportSettings

DOCKER_DIR = Path(__file__).resolve().parents[2] / "docker"

# Compose passes every other setting through without a value, so the service
# uses its code default unless the environment file sets the setting.
SHARED_CHOICES = {
    "SENTRY_DSN": "${SENTRY_BACKEND_DSN:-}",
    "SENTRY_ENVIRONMENT": "${SENTRY_ENVIRONMENT:-production}",
    "API_AUTH_REQUIRED": "${API_AUTH_REQUIRED:-true}",
    "API_COOKIE_SECURE": "${API_COOKIE_SECURE:-true}",
    "AI_AUTH_REQUIRED": "${AI_AUTH_REQUIRED:-true}",
    "AI_OPTIMIZER_BASE_URL": "${AI_OPTIMIZER_BASE_URL:-http://api:8000}",
    "AI_OPTIMIZER_AUTH_TOKEN": "${AI_OPTIMIZER_AUTH_TOKEN:-${API_AUTH_TOKEN:-}}",
    "AI_OPTIMIZER_DEFAULT_TIMEOUT_SECONDS": "${OPTIMIZE_DEFAULT_TIMEOUT_SECONDS:-300}",
    "AI_SANDBOX_BACKEND": "${AI_SANDBOX_BACKEND:-e2b}",
    "DIAGNOSTIC_AUTH_TOKEN": "${DIAGNOSTIC_AUTH_TOKEN:-${API_AUTH_TOKEN:-}}",
}
COMPOSE_CHOICES = {
    "compose.backend.yml": {**SHARED_CHOICES, "USAGE_METRICS_ENABLED": "${USAGE_METRICS_ENABLED:-true}"},
    "compose.backend.memory.yml": {
        **SHARED_CHOICES,
        "DIAGNOSTIC_EXPECTED_CONCURRENCY": "${DIAGNOSTIC_EXPECTED_CONCURRENCY:-1}",
    },
    "compose.gpu.override.yml": {
        "OPTIMIZE_SOLVERS": "${OPTIMIZE_SOLVERS:-ortools/cp-sat,pulp/cuopt}",
        "OPTIMIZE_DEFAULT_SOLVER": "${OPTIMIZE_DEFAULT_SOLVER:-pulp/cuopt}",
    },
}
# Example values that name the deployment rather than repeat a code default.
EXAMPLE_CHOICES = {
    "COMPOSE_PROJECT_NAME",
    "API_BUILD_CONTEXT",
    "API_DOCKERFILE",
    "API_GPU_DOCKERFILE",
    "SENTRY_ENVIRONMENT",
    "API_AUTH_REQUIRED",
    "API_COOKIE_SECURE",
    "USAGE_METRICS_ENABLED",
    "AI_AUTH_REQUIRED",
    "AI_SANDBOX_BACKEND",
    "E2B_TEMPLATE",
}
AI_REQUIRED = {
    "AI_PROVIDER_BASE_URL": "https://provider.example/v1",
    "AI_PROVIDER_API_KEY": "provider-key",
    "AI_SANDBOX_BACKEND": "e2b",
    "E2B_API_KEY": "e2b-key",
}
LOADERS = (ServerSettings.from_env, AiSettings.from_env, DiagnosticConfig.from_env, UsageReportSettings.from_env)


def read_example(name: str) -> dict[str, str]:
    values = {}
    for line in (DOCKER_DIR / name).read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            values[key] = value
    return values


def load_settings(environment: dict[str, str]) -> list[object]:
    with mock.patch.dict(os.environ, {**AI_REQUIRED, **environment}, clear=True):
        return [loader() for loader in LOADERS]


@pytest.mark.parametrize(("compose_file", "choices"), COMPOSE_CHOICES.items())
def test_compose_defaults_are_only_deployment_choices(compose_file, choices):
    compose = yaml.safe_load((DOCKER_DIR / compose_file).read_text(encoding="utf-8"))
    defaults: dict[str, set[str]] = {}
    for service in compose["services"].values():
        for key, value in (service.get("environment") or {}).items():
            if isinstance(value, str) and "${" in value:
                defaults.setdefault(key, set()).add(value)
    assert defaults == {key: {value} for key, value in choices.items()}


@pytest.mark.parametrize("example", [".env.example", ".env.staging.example"])
def test_environment_examples_repeat_the_code_defaults(example):
    # An empty value marks a credential or address that each deployment sets.
    values = {key: value for key, value in read_example(example).items() if value and key not in EXAMPLE_CHOICES}
    assert values
    defaults = load_settings({})
    changed = [key for key, value in values.items() if load_settings({key: value}) != defaults]
    assert changed == []


@pytest.mark.parametrize("example", [".env.example", ".env.staging.example"])
def test_blank_example_values_keep_the_code_defaults(example):
    # Compose passes a blank line as an empty value, so a copied example must still load its defaults.
    # The AI app normalizes an empty AI_AUTH_TOKEN to no token when it builds its key registry.
    blank = [
        key for key, value in read_example(example).items() if not value and key not in {*AI_REQUIRED, "AI_AUTH_TOKEN"}
    ]
    assert blank
    defaults = load_settings({})
    changed = [key for key in blank if load_settings({key: ""}) != defaults]
    assert changed == []


def test_ai_optimizer_timeout_follows_the_optimizer_default():
    server, ai, _, _ = load_settings({})
    assert server.default_timeout_seconds == ai.optimizer_default_timeout_seconds == 300
