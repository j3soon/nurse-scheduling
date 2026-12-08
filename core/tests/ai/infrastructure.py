"""Separate E2B and AI provider failures from testcase failures."""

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

from nurse_scheduling.ai.provider import ProviderContextOverflowError, ProviderError, ProviderResponseLimitError
from nurse_scheduling.ai.sandbox import SandboxError
from nurse_scheduling.ai.sandbox.base import SandboxCleanupError
from nurse_scheduling.ai.workspace import SandboxAttachmentUnavailableError, SandboxDownloadError

# Retry an attempt this many more times after an infrastructure error.
INFRASTRUCTURE_RETRIES = 2


class InfrastructureError(Exception):
    """An E2B or AI provider failure stopped an attempt before its checks finished."""


def is_infrastructure_error(error: BaseException) -> bool:
    """Return whether the failure comes from E2B or the AI provider, not from the conversation."""
    if isinstance(error, (ProviderContextOverflowError, ProviderResponseLimitError)):
        # The conversation length or the model reply caused these errors.
        return False
    if isinstance(error, (ProviderError, SandboxCleanupError, SandboxAttachmentUnavailableError)):
        return True
    if type(error) is SandboxDownloadError and error.__cause__ is not None:
        # Reading the download wraps the sandbox error that stopped it. Invalid ZIP files raise a subclass.
        return is_infrastructure_error(error.__cause__)
    # E2B platform failures raise the base class. Subclasses such as turn timeouts
    # and rejected Schedule Spec candidates can come from the model's actions.
    return type(error) is SandboxError
