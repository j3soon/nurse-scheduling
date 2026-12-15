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
import { readFileSync } from 'fs';
import { resolve } from 'path';
import yaml from 'js-yaml';
import { generateCurrentExportDefaults, generateExportDefaults } from './exportDefaults';

interface DefaultsCase {
  shiftTypeIds: string[];
  shiftGroupIds: string[];
  dateGroups: string[];
  expected: unknown;
}

// The backend test core/tests/test_export_defaults.py reads the same cases.
const cases = yaml.load(readFileSync(resolve('../core/tests/export_defaults_cases.yaml'), 'utf8')) as DefaultsCase[];

describe('generateExportDefaults', () => {
  it.each(cases)('matches the backend defaults for shift types $shiftTypeIds', (testCase) => {
    expect(generateExportDefaults(
      testCase.shiftTypeIds, testCase.shiftGroupIds, new Set(testCase.dateGroups),
    )).toEqual(testCase.expected);
  });

  it('reads the date groups and shift display rules of the current Schedule Spec', () => {
    const defaults = generateCurrentExportDefaults(
      { items: [{ id: 'D', description: '' }, { id: 'D+', description: '' }], groups: [] },
      { items: [], groups: [{ id: 'FREEDAY' }] },
      [{ shiftTypes: ['D+'], displayValue: 'D' }],
    );
    expect(defaults.formatting.slice(-3)).toEqual([
      { type: 'column', dates: ['SATURDAY', 'SUNDAY'], backgroundColor: '#dbeafe' },
      { type: 'column', dates: ['FREEDAY'], backgroundColor: '#dcfce7' },
      { type: 'column', dates: ['FRIDAY', 'SUNDAY'], rightBorderColor: '#9ca3af' },
    ]);
    expect(defaults.extraRows).toEqual([
      { type: 'count', header: 'D Count', countDisplayValues: ['D'], countPeople: ['ALL'], bottomBorderColor: '#000000' },
    ]);
  });
});
