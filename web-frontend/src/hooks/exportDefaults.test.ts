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
import type { ExportCountTargetFormatting, ExportDefaultCountRow, ExportExtraRow, ExportTemplate, Preference } from '@/types/scheduling';
import {
  compactCountStyles, generateCurrentExportDefaults, generateExportDefaults, getCountStyleWarnings, getCountTargetIssue,
} from './exportDefaults';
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

  it('pins standard ward shifts and cycles the general palette without stopping', () => {
    const customIds = Array.from({ length: 16 }, (_, index) => `S${index + 1}`);
    const shiftTypeIds = ['P', 'D', 'D+', 'X', 'B', 'L', ...customIds, 'E', 'N', 'A', 'K'];
    const labelsById = new Map<string, string[]>([
      ['OFF', ['O']], ['P', ['P']], ['D', ['D']], ['D+', ['D']], ['X', ['O']], ['B', ['']], ['L', ['L'.repeat(256)]],
      ...[...customIds, 'E', 'N', 'A', 'K'].map((id): [string, string[]] => [id, [id]]),
    ]);
    const { formatting } = generateExportDefaults(shiftTypeIds, [], new Set(), { labelsById, template: 'nurse-ward-compact' });
    const generalColors = [
      '#fce7f3', '#e0f2fe', '#fecdd3', '#e7f5c4', '#fed7aa', '#f5d0fe', '#c6dffe', '#fdeb9e',
      '#ddd6fe', '#e8d5bd', '#bae8f8', '#fcc2ba', '#cfd9e5', '#dce6c3', '#e2cadb',
    ];
    const customExpected = ['P', ...customIds].map((label, index): [string[], string] => [
      [label], generalColors[index % generalColors.length],
    ]);
    // Pinned shifts keep their fixed fills regardless of position and do not consume general palette slots.
    // Unpinned values cycle through the 15-color general palette instead of stopping.
    expect(formatting.filter(rule => 'displayValues' in rule).map(rule => [rule.displayValues, rule.backgroundColor]))
      .toEqual([
        customExpected[0],
        [['D'], '#fef9c3'],
        ...customExpected.slice(1),
        [['E'], '#ffedd5'],
        [['N'], '#e0e7ff'],
        [['A'], '#f3e8ff'],
        [['K'], '#c7f4f2'],
        [['O'], '#fafafa'],
      ]);
    expect(formatting.find(rule => rule.description === 'Unmet request for K'))
      .toMatchObject({ shiftTypes: ['K'], backgroundColor: '#b4f0ee', patternColor: '#ffffff' });
    expect(formatting.find(rule => rule.description === 'Unmet request for S16'))
      .toMatchObject({ shiftTypes: ['S16'], backgroundColor: '#d6eefe', patternColor: '#ffffff' });
    expect(generateExportDefaults(shiftTypeIds, [], new Set()).formatting.some(rule => 'displayValues' in rule)).toBe(false);
  });

  it('uses the workbook code point limit for Compact work and OFF fills', () => {
    const day = '😀'.repeat(128);
    const off = '🌙'.repeat(255);
    const long = '😀'.repeat(256);
    const labelsById = new Map([['D', [day]], ['N', [long]], ['OFF', [off]]]);
    const { formatting } = generateExportDefaults(['D', 'N'], [], new Set(), { labelsById, template: 'nurse-ward-compact' });
    expect(formatting.flatMap(rule => 'displayValues' in rule ? rule.displayValues : [])).toEqual([day, off]);
    expect(formatting).toContainEqual(expect.objectContaining({ shiftTypes: ['D'], patternColor: '#ffffff' }));
    expect(formatting).not.toContainEqual(expect.objectContaining({ shiftTypes: ['N'], patternColor: '#ffffff' }));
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

  it('uses fixed staff roles for the nurse ward D count when the Role column exists', () => {
    const generate = (peopleDisplay?: { people: string[]; displayValue: string }[]) => generateCurrentExportDefaults(
      { items: [{ id: 'D', description: '' }], groups: [{ id: 'Day', members: ['D'], description: '' }] },
      { items: [], groups: [] },
      undefined,
      'nurse-ward-compact',
      peopleDisplay === undefined ? [] : [{ type: 'people display', header: 'Role', peopleDisplay }],
    );
    const staffMatch = { header: 'Role', values: ['Nurse', 'Senior', 'Admin', 'Head Nurse'] };
    expect(dayCountRoleMatch(generate([{ people: ['ALL'], displayValue: 'Agency' }]))).toEqual(staffMatch);
    expect(dayCountRoleMatch(generate([{ people: ['Students'], displayValue: 'Student' }]))).toEqual(staffMatch);
    expect(dayCountRoleMatch(generate([]))).toEqual(staffMatch);
    expect(dayCountRoleMatch(generate())).toBeUndefined();
  });
});

it('reports an empty target scope only when every matched preference is known to be empty', () => {
  const dates = { items: [{ id: '01', description: '' }], groups: [] };
  const people = { items: [{ id: 'P1', description: '' }], groups: [] };
  const empty = {
    type: 'shift type requirement', labels: ['coverage'], shiftType: ['D'], requiredNumPeople: 1, date: [], weight: -1,
  } satisfies Preference;
  const issue = (preferences: Preference[]) => getCountTargetIssue('row', ['coverage'], true, [], preferences, dates, people);
  expect(issue([empty])).toBe('empty target scope');
  expect(issue([empty, { ...empty, date: ['01'] }])).toBeUndefined();
  expect(issue([empty, { ...empty, date: ['01~02'] }])).toBeUndefined();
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

describe('getCountStyleWarnings', () => {
  const requirement = (label: string): Preference => ({
    type: 'shift type requirement', labels: [label], shiftType: ['D'], requiredNumPeople: 1, date: ['ALL'], weight: -1,
  });
  const style = (matchHeader: string, labels: string[]): ExportCountTargetFormatting => ({
    type: 'row', matchHeader, fontColor: '#dc2626',
    when: [{ type: 'shiftTypeRequirement', labels, compare: 'below', compareTo: 'required', reduction: 'sum' }],
  });
  const countHeaders = { row: ['D Count', 'Senior D', 'Twice', 'Twice'], column: ['OFF (Total)'] };

  it('lists the style rules whose count or labels the backend cannot find', () => {
    const preferences = [requirement('day regular staffing'), requirement('day senior staffing')];
    const formatting = [
      { type: 'row' as const, people: ['ALL'], bold: true },
      style('Senior D', ['day senior staffing']),
      style('Missing', ['day senior staffing']),
      style('Twice', ['day senior staffing']),
      style('D Count', ['night senior staffing']),
      style('D Count', ['day regular staffing', 'evening senior staffing']),
    ];
    expect(getCountStyleWarnings(formatting, [], countHeaders, preferences)).toEqual([
      { type: 'row', matchHeader: 'Missing', generated: false, blocking: true, headerMatches: 0 },
      { type: 'row', matchHeader: 'Twice', generated: false, blocking: true, headerMatches: 2 },
      { type: 'row', matchHeader: 'D Count', generated: false, blocking: true, missingLabels: ['night senior staffing'] },
      {
        type: 'row', matchHeader: 'D Count', generated: false, blocking: false,
        missingLabels: ['evening senior staffing'],
      },
    ]);
  });

  it('checks the generated Compact styles where Defaults stands', () => {
    // D Count also sums the senior target, but no shift type requirement has that label.
    const preferences = [requirement('day regular staffing')];
    const generated = compactCountStyles([], countHeaders.row, preferences);
    expect(generated.map(rule => rule.matchHeader)).toEqual(['D Count']);
    expect(getCountStyleWarnings([{ type: 'defaults' }], generated, countHeaders, preferences)).toEqual([{
      type: 'row', matchHeader: 'D Count', generated: true, blocking: false, missingLabels: ['day senior staffing'],
    }]);
    expect(getCountStyleWarnings([], generated, countHeaders, preferences)).toEqual([]);
  });
});
