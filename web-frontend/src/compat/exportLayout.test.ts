/*
 * This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
 *
 * Copyright (C) 2023-2026 Johnson Sun
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// This test is mostly AI generated.

import { dropExportNotes, dropLegacyExportLayout, hasLegacyExportLayout } from '@/compat/exportLayout';
import type { ScheduleSpecState } from '@/hooks/scheduleSpecState';

describe('legacy Export Layout detection', () => {
  it('detects appendText and when.preference rules', () => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', appendText: ' [X]' }] })).toBe(true);
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', when: { preference: {} } }] })).toBe(true);
  });

  it('keeps current rules and malformed values', () => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', when: { shiftRequest: { status: 'unmet' } } }] }))
      .toBe(false);
    expect(hasLegacyExportLayout({ formatting: [null, 'text', { type: 'defaults' }] })).toBe(false);
    expect(hasLegacyExportLayout({ formatting: 'text' })).toBe(false);
    expect(hasLegacyExportLayout(undefined)).toBe(false);
  });

  it('removes only the Export Layout and keeps the other user content', () => {
    const state = {
      description: 'ward',
      preferences: [{ type: 'at most one shift per day' }],
      export: { formatting: [{ type: 'cell', appendText: ' [X]' }] },
    } as unknown as ScheduleSpecState;
    expect(dropLegacyExportLayout(state)).toEqual({ description: 'ward', preferences: state.preferences });
    const current = { ...state, export: { formatting: [] } } as unknown as ScheduleSpecState;
    expect(dropLegacyExportLayout(current)).toBe(current);
  });

  it('drops only the notes of current rules', () => {
    const rule = { type: 'cell', fontColor: '#c00000', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'] };
    const state = {
      description: 'ward',
      export: { shiftDisplay: [], formatting: [{ ...rule, note: { text: 'Requested shift: {shiftType}' } }, null] },
    } as unknown as ScheduleSpecState;
    expect(dropLegacyExportLayout(state)).toEqual({
      description: 'ward',
      export: { shiftDisplay: [], formatting: [rule, null] },
    });
    const config = { formatting: [rule] };
    expect(dropExportNotes(config)).toBe(config);
    expect(dropExportNotes(undefined)).toBeUndefined();
  });
});
