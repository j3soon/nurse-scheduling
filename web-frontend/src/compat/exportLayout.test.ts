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

import { hasLegacyExportLayout, migrateLegacyExportLayout } from '@/compat/exportLayout';

describe('legacy Export Layout detection', () => {
  it('detects appendText and when.preference rules', () => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', appendText: ' [X]' }] })).toBe(true);
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', when: { preference: {} } }] })).toBe(true);
  });

  it('keeps current rules and malformed values', () => {
    expect(hasLegacyExportLayout({ formatting: [{ type: 'cell', when: [{ type: 'shiftRequest', status: 'unmet' }] }] }))
      .toBe(false);
    expect(hasLegacyExportLayout({ formatting: [null, 'text', { type: 'defaults' }] })).toBe(false);
    expect(hasLegacyExportLayout({ formatting: 'text' })).toBe(false);
    expect(hasLegacyExportLayout(undefined)).toBe(false);
  });

  it('resets outdated request condition mappings to the selected template defaults', () => {
    const layout = {
      template: 'nurse-ward-compact',
      rows: [{ type: 'header' }, { type: 'people' }, { type: 'alert total' }],
      formatting: [{ type: 'cell', when: { shiftRequest: { status: 'unmet' } } }],
    };
    expect(hasLegacyExportLayout(layout)).toBe(true);
    expect(migrateLegacyExportLayout(layout)).toEqual({ template: 'nurse-ward-compact' });
  });

  it('replaces retired annotations in place and keeps the supported layout', () => {
    const early = { type: 'history header', backgroundColor: '#ffffff' };
    const late = { type: 'history header', fontColor: '#112233' };
    const annotation = { type: 'cell', appendText: ' [X]' };
    const config = { formatting: [early, annotation, late, annotation], extraColumns: [] };
    expect(migrateLegacyExportLayout(config)).toEqual({
      formatting: [early, { type: 'defaults' }, late], extraColumns: [],
    });
    const current = { formatting: [] };
    expect(migrateLegacyExportLayout(current)).toBe(current);
  });

  it('keeps an existing Defaults marker in its saved position', () => {
    const rule = { type: 'history header', backgroundColor: '#ffffff' };
    const config = { formatting: [{ type: 'cell', when: { preference: {} } }, rule, { type: 'defaults' }] };
    expect(migrateLegacyExportLayout(config).formatting).toEqual([rule, { type: 'defaults' }]);
  });

  it('drops only the notes of current rules', () => {
    const rule = { type: 'cell', fontColor: '#c00000', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'] };
    const config = { shiftDisplay: [], formatting: [{ ...rule, note: { text: 'Requested shift: {shiftType}' } }, null] };
    expect(migrateLegacyExportLayout(config)).toEqual({ shiftDisplay: [], formatting: [rule, null] });
    expect(migrateLegacyExportLayout(undefined)).toBeUndefined();
  });
});
