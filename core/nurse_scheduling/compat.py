"""Compatibility for earlier Schedule Spec count rules."""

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

# This file is mostly AI generated.


def resolve_legacy_export_count(
    coefficients: dict[int, int], labels: dict[int, str], original_ids: dict[int, str]
) -> tuple[tuple[str, int], ...]:
    """Keep counts that can be expressed with visible labels.

    A label shared by assignments with different weights cannot represent the
    original count. Keep an original ID as an editable target when that ID is
    absent from the display mapping. Leave other ambiguous labels for review.
    """
    weights_by_label: dict[str, set[int]] = {}
    for shift, label in labels.items():
        weights_by_label.setdefault(label, set()).add(coefficients.get(shift, 0))
    targets = {}
    for shift, weight in coefficients.items():
        label = labels[shift]
        if len(weights_by_label[label]) == 1:
            targets[label] = weight
        elif original_ids[shift] not in weights_by_label:
            targets[original_ids[shift]] = weight
    return tuple(targets.items())
