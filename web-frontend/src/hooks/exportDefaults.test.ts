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
import type { ExportDefaultCountRow, ExportExtraRow, ExportTemplate } from '@/types/scheduling';
import { compactCountStyles, generateCurrentExportDefaults, generateExportDefaults } from './exportDefaults';
import { generateDefaultLeadingColumns, generateDefaultShiftDisplay } from './exportTemplates';

interface DefaultsCase {
  template?: ExportTemplate;
  shiftTypeIds: string[];
  shiftGroupIds: string[];
  peopleGroupIds?: string[];
  roleValues?: string[];
  dateGroups: string[];
  expected: Record<string, unknown>;
}

// The backend test core/tests/test_export_defaults.py reads the same cases.
const cases = yaml.load(readFileSync(resolve('../core/tests/export_defaults_cases.yaml'), 'utf8')) as DefaultsCase[];

describe('generateExportDefaults', () => {
  it.each(cases)('matches the backend defaults for shift types $shiftTypeIds', (testCase) => {
    const { shiftDisplay, leadingColumns, ...expected } = testCase.expected;
    const { template, shiftTypeIds, shiftGroupIds, roleValues } = testCase;
    if (shiftDisplay) expect(generateDefaultShiftDisplay(template, shiftTypeIds, shiftGroupIds)).toEqual(shiftDisplay);
    if (leadingColumns) expect(generateDefaultLeadingColumns(template, testCase.peopleGroupIds ?? [])).toEqual(leadingColumns);
    expect(generateExportDefaults(shiftTypeIds, shiftGroupIds, new Set(testCase.dateGroups), { template, roleValues }))
      .toEqual(expected);
  });

  it('fills each working display value of the nurse ward template until the palette ends', () => {
    const shiftTypeIds = ['D', 'D+', 'X', 'B', 'L', ...'PQRSTU'];
    const labelsById = new Map<string, string[]>([
      ['OFF', ['O']], ['D', ['D']], ['D+', ['D']], ['X', ['O']], ['B', ['']], ['L', ['L'.repeat(256)]],
      ...[...'PQRSTU'].map((id): [string, string[]] => [id, [id]]),
    ]);
    const { formatting } = generateExportDefaults(shiftTypeIds, [], new Set(), { labelsById, template: 'nurse-ward-compact' });
    // D and D+ share one display value. X shows like a day off, and U is past the end of the palette.
    // Days off keep their own gray fill.
    expect(formatting.filter(rule => 'displayValues' in rule).map(rule => [rule.displayValues, rule.backgroundColor]))
      .toEqual([
        [['D'], '#fef9c3'], [['P'], '#ffedd5'], [['Q'], '#e0e7ff'], [['R'], '#f3e8ff'], [['S'], '#fce7f3'], [['T'], '#e0f2fe'],
        [['O'], '#fafafa'],
      ]);
    expect(generateExportDefaults(shiftTypeIds, [], new Set()).formatting.some(rule => 'displayValues' in rule)).toBe(false);
  });

  it('applies the template to the display values of the current Schedule Spec', () => {
    const defaults = generateCurrentExportDefaults(
      { items: [{ id: 'D', description: '' }, { id: 'K', description: '' }, { id: 'N', description: '' }], groups: [] },
      { items: [], groups: [] },
      undefined,
      'nurse-ward-compact',
    );
    // The template shows days off as O, so O gets the gray fill and its count reads O.
    expect(defaults.formatting.slice(0, 4)).toEqual([
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D'], backgroundColor: '#fef9c3' },
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['K'], backgroundColor: '#c7f4f2' },
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['N'], backgroundColor: '#e0e7ff' },
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['O'], backgroundColor: '#fafafa' },
    ]);
    expect(defaults.formatting.find(rule => rule.description === 'Unmet request for K'))
      .toMatchObject({ shiftTypes: ['K'], backgroundColor: '#b4f0ee', patternColor: '#ffffff' });
    expect(defaults.extraColumns[0]).toMatchObject({ header: 'OFF (Total)', countDisplayValues: ['O'] });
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
      { type: 'column', dates: ['SATURDAY'], rightBorderColor: '#9ca3af' },
    ]);
    expect(defaults.extraRows).toEqual([
      { type: 'count', header: 'D Count', countDisplayValues: ['D'], countPeople: ['ALL'], bottomBorderColor: '#000000' },
    ]);
  });

  const dayCountRoleMatch = (defaults: { extraRows: ExportDefaultCountRow[] }) => defaults.extraRows
    .find((row): row is ExportExtraRow => row.type === 'count' && row.header === 'D Count')?.countColumnValues;

  it.each([
    [['Nurse', 'Senior', 'Student'], ['Nurse', 'Senior']],
    // A blank value means that some people show no role, so a count limited to role values would leave them out.
    [['Senior', 'Student', ''], undefined],
    // No value other than Student remains to count.
    [['Student'], undefined],
    [['Nurse', 'Senior'], undefined],
  ])('leaves students out of the nurse ward D count only when everyone else shows a role: %j', (roleValues, staffRoles) => {
    const defaults = generateExportDefaults(['D'], ['Day'], new Set(), { template: 'nurse-ward-compact', roleValues });
    expect(dayCountRoleMatch(defaults)).toEqual(staffRoles && { header: 'Role', values: staffRoles });
  });

  it('reads a blank role for the people that no rule of the Role column covers', () => {
    const generate = (peopleDisplay: { people: string[]; displayValue: string }[]) => generateCurrentExportDefaults(
      { items: [{ id: 'D', description: '' }], groups: [{ id: 'Day', members: ['D'], description: '' }] },
      { items: [], groups: [] },
      undefined,
      'nurse-ward-compact',
      [{ type: 'people display', header: 'Role', peopleDisplay }],
    );
    const students = { people: ['Students'], displayValue: 'Student' };
    expect(dayCountRoleMatch(generate([{ people: ['ALL'], displayValue: 'Nurse' }, students])))
      .toEqual({ header: 'Role', values: ['Nurse'] });
    expect(dayCountRoleMatch(generate([{ people: ['Senior Nurses'], displayValue: 'Senior' }, students]))).toBeUndefined();
  });
});

describe('compactCountStyles', () => {
  it('styles each labeled Compact count in bold red text and sums the D, E, and N targets', () => {
    // N Count gets no style, because no preference has the night regular staffing label.
    const styles = compactCountStyles(['OFF (Total)', 'OFF (FREEDAY)'], ['D Count', 'N Count', 'Senior D', 'Senior N'], [
      { type: 'shift count', labels: ['total off target'], person: ['ALL'], countDates: ['ALL'], countShiftTypes: ['OFF'],
        expression: 'x >= T', target: 1, weight: 1 },
      { type: 'shift type requirement', labels: ['day senior staffing'], shiftType: ['D+'], requiredNumPeople: 1,
        date: ['ALL'], weight: -1 },
      { type: 'shift type requirement', labels: ['day regular staffing'], shiftType: ['D'], requiredNumPeople: 1,
        date: ['ALL'], weight: -1 },
    ]);
    expect(styles).toEqual([
      {
        type: 'column', description: 'Count below target', matchHeader: 'OFF (Total)', fontColor: '#dc2626', bold: true,
        alert: true, when: [{ type: 'shiftCount', labels: ['total off target'], compare: 'below' }],
      },
      {
        type: 'row', description: 'Count below target', matchHeader: 'Senior D', fontColor: '#dc2626', bold: true,
        alert: true,
        when: [{ type: 'shiftTypeRequirement', labels: ['day senior staffing'], compare: 'below', compareTo: 'preferred' }],
      },
      {
        type: 'row', description: 'Count below target', matchHeader: 'D Count', fontColor: '#dc2626', bold: true,
        alert: true,
        when: [{
          type: 'shiftTypeRequirement', labels: ['day regular staffing', 'day senior staffing'], compare: 'below',
          compareTo: 'preferred', reduction: 'sum',
        }],
      },
    ]);
  });
});
