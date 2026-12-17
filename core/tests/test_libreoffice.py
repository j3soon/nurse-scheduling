"""Tests for the LibreOffice adaptation of conditional formats."""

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

from dataclasses import replace

from nurse_scheduling import libreoffice
from nurse_scheduling.exporter import ConditionalCellStyle


def test_conditional_styles_merge_only_without_an_overlapping_format_between():
    style = ConditionalCellStyle
    red = style(ranges=((3, 2, 3, 3),), display_values=("D",), font_color="#ff0000")
    border = style(ranges=((3, 2, 3, 3),), display_values=("D",), font_color="#000000", border_color="#ca8a04")
    merged = style(ranges=((3, 2, 3, 3),), display_values=("D",), font_color="#ff0000", border_color="#ca8a04")
    # The earlier style has the higher priority, so its red font wins.
    assert libreoffice.merge_conditional_styles([red, border]) == [merged]
    # A format for other cells between them does not change the result.
    other = style(ranges=((5, 2, 5, 3),), display_values=("N",), background_color="#1f3864")
    assert libreoffice.merge_conditional_styles([red, other, border]) == [merged, other]
    # A format for the same cells between them keeps its priority, so the styles stay separate.
    fill = replace(other, ranges=((3, 3, 3, 3),))
    assert libreoffice.merge_conditional_styles([red, fill, border]) == [red, fill, border]


def test_conditional_styles_merge_the_fill_as_one_property():
    style = ConditionalCellStyle
    solid = style(ranges=((3, 2, 3, 2),), display_values=("D",), background_color="#ff0000")
    dotted = style(ranges=((3, 2, 3, 2),), display_values=("D",), background_color="#fef7af", pattern_color="#ffffff")
    # Excel shows the first fill alone, so the merge must not add the dots of the later fill.
    assert libreoffice.merge_conditional_styles([solid, dotted]) == [solid]
    assert libreoffice.merge_conditional_styles([dotted, solid]) == [dotted]
