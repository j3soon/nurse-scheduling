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

import { hasLegacyExportLayout } from '@/compat/exportLayout';

describe('legacy Export Layout detection', () => {
  it.each([
    { appendText: ' [X]' },
    { note: { text: 'Requested shift: {shiftType}' } },
    { when: { preference: {} } },
    { when: { shiftRequest: { status: 'unmet' } } },
  ])('detects retired style fields %j', fields => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', ...fields }] })).toBe(true);
  });

  it('keeps current rules and malformed values', () => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', when: [{ type: 'shiftRequest', status: 'unmet' }] }] }))
      .toBe(false);
    expect(hasLegacyExportLayout({ formatting: [null, 'text', { type: 'defaults' }] })).toBe(false);
    expect(hasLegacyExportLayout({ formatting: 'text' })).toBe(false);
    expect(hasLegacyExportLayout(undefined)).toBe(false);
  });
});
