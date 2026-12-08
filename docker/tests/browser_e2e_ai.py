# SPDX-License-Identifier: AGPL-3.0-or-later
# This file is mostly AI generated.

"""Run the real AI service with a scripted model and in-memory sandbox."""

import json
import os
import re
from collections.abc import AsyncGenerator, Sequence
from typing import Any

from nurse_scheduling.ai.app import create_app
from nurse_scheduling.ai.config import AiSettings
from nurse_scheduling.ai.optimizer import OPTIMIZER_TOOL
from nurse_scheduling.ai.provider import (
    ChatMessage,
    ChatStreamEvent,
    ResponseEnd,
    TextDelta,
    ToolCall,
    ToolCallRequest,
)
from nurse_scheduling.ai.sandbox.fake import FakeSandboxFactory


class ScriptedOptimizerProvider:
    """Turn the browser test prompt into one optimizer start call."""

    async def stream_chat(self, messages: Sequence[ChatMessage]) -> AsyncGenerator[str]:
        async for event in self.stream_events(messages):
            if isinstance(event, TextDelta):
                yield event.text

    async def stream_events(
        self, messages: Sequence[ChatMessage], tools: Sequence[dict[str, Any]] | None = None
    ) -> AsyncGenerator[ChatStreamEvent]:
        content = messages[-1].get("content")
        prompt = re.fullmatch(r"optimize ([1-9][0-9]*)s for me", content) if isinstance(content, str) else None
        if messages[-1].get("role") == "user" and prompt:
            arguments = json.dumps({"action": "start", "timeout_seconds": int(prompt[1])})
            yield ToolCallRequest((ToolCall("browser-e2e-optimize", OPTIMIZER_TOOL, arguments),))
            yield ResponseEnd("tool_calls")
        else:
            yield TextDelta("See the optimizer result in this conversation.")
            yield ResponseEnd("stop")


app = create_app(
    settings=AiSettings(
        provider_base_url="http://unused.invalid",
        provider_api_key="",
        provider_model="browser-e2e",
        auth_token=os.environ["AI_AUTH_TOKEN"],
        auth_required=True,
        optimizer_base_url=os.environ["AI_OPTIMIZER_BASE_URL"],
        history_postgres_url=os.environ["AI_HISTORY_POSTGRES_URL"],
        request_log_enabled=False,
        cookie_secure=False,
    ),
    provider=ScriptedOptimizerProvider(),
    sandbox_factory=FakeSandboxFactory(),
)
