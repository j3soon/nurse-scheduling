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


def merge_conditional_styles(
    styles: Sequence[tuple[ConditionalCellStyle, set[tuple[int, int]]]],
) -> list[tuple[ConditionalCellStyle, set[tuple[int, int]]]]:
    """Combine consecutive formats with the same condition for each cell."""
    styles_by_cell: dict[tuple[int, int], list[tuple[int, ConditionalCellStyle]]] = {}
    for priority, (style, cells) in enumerate(styles):
        for cell in cells:
            layers = styles_by_cell.setdefault(cell, [])
            if layers:
                first_priority, first = layers[-1]
                if (
                    first.display_values == style.display_values
                    and first.requests == style.requests
                    and first.status == style.status
                    and first.count_comparison == style.count_comparison
                ):
                    # A solid fill replaces earlier dots. A pattern without a background keeps the earlier fill.
                    fill = first if first.background_color or first.pattern_color else style
                    layers[-1] = (
                        first_priority,
                        replace(
                            first,
                            background_color=first.background_color or style.background_color,
                            font_color=first.font_color or style.font_color,
                            bold=first.bold if first.bold is not None else style.bold,
                            underline=first.underline if first.underline is not None else style.underline,
                            border_color=first.border_color or style.border_color,
                            right_border_color=(
                                first.right_border_color
                                if first.border_color
                                else first.right_border_color or style.right_border_color
                            ),
                            bottom_border_color=(
                                first.bottom_border_color
                                if first.border_color
                                else first.bottom_border_color or style.bottom_border_color
                            ),
                            pattern_color=fill.pattern_color,
                        ),
                    )
                    continue
            layers.append((priority, style))

    cells_by_style: dict[tuple[int, ConditionalCellStyle], set[tuple[int, int]]] = {}
    for cell, layers in styles_by_cell.items():
        for layer in layers:
            cells_by_style.setdefault(layer, set()).add(cell)
    ordered = sorted(cells_by_style.items(), key=lambda entry: (entry[0][0], min(entry[1])))
    return [(style, cells) for (_, style), cells in ordered]
