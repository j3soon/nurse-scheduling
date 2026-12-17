"""Adapt conditional formats for LibreOffice Calc.

Excel needs none of this. It combines the properties of every true conditional format of a cell.
LibreOffice applies only the first true format, so separate formats would hide the later properties.
It also draws a dotted pattern as a plain fill in the background color.
"""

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

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .exporter import ConditionalCellStyle


def _rectangles_overlap(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> bool:
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def merge_conditional_styles(styles: Sequence[ConditionalCellStyle]) -> list[ConditionalCellStyle]:
    """Combine styles with the same rectangle and condition into one format.

    A style merges into an earlier one only when no format between them covers the same cells,
    so Excel shows the same result.
    """
    merged: list[ConditionalCellStyle] = []
    index_by_key: dict[tuple, int] = {}
    for style in styles:
        for rectangle in style.ranges:
            part = replace(style, ranges=(rectangle,))
            key = (rectangle, part.display_values, part.requests, part.status)
            index = index_by_key.get(key)
            if index is None or any(_rectangles_overlap(rectangle, other.ranges[0]) for other in merged[index + 1 :]):
                index_by_key[key] = len(merged)
                merged.append(part)
                continue
            # The earlier style has the higher priority, so it keeps the properties that it sets.
            first = merged[index]
            # A fill and its dots belong to one rule, as in Excel.
            fill = first if first.background_color or first.pattern_color else part
            merged[index] = replace(
                first,
                background_color=fill.background_color,
                font_color=first.font_color or part.font_color,
                bold=first.bold or part.bold,
                underline=first.underline or part.underline,
                border_color=first.border_color or part.border_color,
                pattern_color=fill.pattern_color,
            )
    return merged
