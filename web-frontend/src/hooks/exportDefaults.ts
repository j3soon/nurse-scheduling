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

// This code is mostly AI generated.
// Generate the entries of each Defaults entry like core/nurse_scheduling/export_defaults.py.
// exportTemplates.ts holds the template parts that do not depend on display values.
// core/tests/export_defaults_cases.yaml keeps the two copies in agreement.
import type {
  ExportColumn, ExportConfig, ExportDefaultCountRow, ExportTemplate, Group, Item, ExportExtraColumn, ExportExtraRow,
  ExportDefaults, ExportFormatting, ExportRow,
  ExportCountTargetFormatting,
  Preference, ExportShiftRequestCondition,
} from '@/types/scheduling';

import { generateDefaultShiftDisplay, WARD_ROLE_HEADER, WARD_SHIFT_VALUES } from './exportTemplates';
import { getDefaultRowBlocks, getShiftDisplayValues, isStyleDisplayValue } from './schedulingExportConfig';

// Pinned light fills for standard ward shift display values so their colors stay
// fixed regardless of shift-type declaration order or palette position.
const PINNED_SHIFT_FILL_COLORS: Record<string, string> = {
  D: '#fef9c3',
  E: '#ffedd5',
  N: '#e0e7ff',
  A: '#f3e8ff',
  K: '#c7f4f2',
};
const SHIFT_FILL_COLORS = [
  '#fce7f3',
  '#e0f2fe',
  '#fecdd3',
  '#e7f5c4',
  '#fed7aa',
  '#f5d0fe',
  '#c6dffe',
  '#fdeb9e',
  '#ddd6fe',
  '#e8d5bd',
  '#bae8f8',
  '#fcc2ba',
  '#cfd9e5',
  '#dce6c3',
  '#e2cadb',
];
const OFF_FILL_COLOR = '#fafafa';
// An unmet personal request shows the requested shift's fill with 25% white dots. Each fill is darker,
// so that it averages with the dots to the fill of the requested shift or day off.
const PINNED_SHIFT_REQUEST_FILL_COLORS: Record<string, string> = {
  D: '#fef7af',
  E: '#ffe7c7',
  N: '#d6dfff',
  A: '#efe0ff',
  K: '#b4f0ee',
};
const SHIFT_REQUEST_FILL_COLORS = [
  '#fbdfef',
  '#d6eefe',
  '#febcc4',
  '#dff2b0',
  '#feca8e',
  '#f2c0fe',
  '#b3d4fe',
  '#fce47e',
  '#d2c8fe',
  '#e0c7a7',
  '#a3e0f6',
  '#fbaea3',
  '#bfccdc',
  '#d0deaf',
  '#d8b8cf',
];
const OFF_REQUEST_FILL_COLOR = '#f8f8f8';
const REQUEST_PATTERN_COLOR = '#ffffff';
const PERSONAL_REQUEST_BORDER_COLOR = '#2563eb';
const CRITICAL_REQUEST_BORDER_COLOR = '#dc2626';
const CRITICAL_REQUEST_WEIGHT = 11_000_000_000;
// Compact count styles share one description, so the legend shows them as one entry.
const COUNT_ALERT_FONT_COLOR = '#dc2626';
const COUNT_ALERT_DESCRIPTION = 'Count below target';
const WARD_SENIOR_ROLES = ['Senior', 'Admin', 'Head Nurse'];
// Ward counts include only these Role values. A ward can add roles that it does not count, such as
// Student, and countColumnValues can only include values. Do not exclude Student instead.
const WARD_STAFF_ROLES = ['Nurse', ...WARD_SENIOR_ROLES];

export interface GeneratedExportDefaults {
  formatting: ExportFormatting[];
  extraColumns: ExportExtraColumn[];
  extraRows: ExportDefaultCountRow[];
}

/** List count columns after the leading columns and Dates block have been expanded. */
export function getCountColumns(columns: readonly ExportColumn[], defaults: readonly ExportExtraColumn[]): ExportExtraColumn[] {
  return columns.flatMap(entry => entry.type === 'default counts' ? defaults : entry.type === 'count' ? [entry] : []);
}

export function getCountRows(rows: ExportRow[], template: ExportTemplate, defaults: readonly ExportDefaultCountRow[]): ExportExtraRow[] {
  return rows.flatMap(row => row.type === 'defaults' ? getDefaultRowBlocks(rows, template) : [row])
    .flatMap(row => row.type === 'default counts'
      ? defaults.filter(entry => entry.type === 'count')
      : row.type === 'count' ? [row] : []);
}

const joinWords = (words: string[]) => words.length < 3
  ? words.join(' and ')
  : `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}`;

const assignShiftFillColors = (fillLabels: string[]): [string, string, string][] => {
  let paletteIndex = 0;
  return fillLabels.map((label) => {
    const pinned = Object.hasOwn(PINNED_SHIFT_FILL_COLORS, label);
    if (pinned) {
      return [label, PINNED_SHIFT_FILL_COLORS[label], PINNED_SHIFT_REQUEST_FILL_COLORS[label]];
    }
    const slot = paletteIndex % SHIFT_FILL_COLORS.length;
    paletteIndex += 1;
    return [label, SHIFT_FILL_COLORS[slot], SHIFT_REQUEST_FILL_COLORS[slot]];
  });
};

export function generateExportDefaults(
  shiftTypeIds: string[],
  shiftGroupIds: string[],
  dateGroups: ReadonlySet<string>,
  // roleValues lists the configured Role values and is undefined when there is no unique Role column.
  options: { labelsById?: Map<string, string[]>; template?: ExportTemplate; roleValues?: readonly string[] } = {},
): GeneratedExportDefaults {
  const { template, roleValues } = options;
  const labelsById = options.labelsById ?? new Map([
    ['OFF', [generateDefaultShiftDisplay(template, shiftTypeIds, shiftGroupIds).at(-1)!.displayValue]],
  ]);
  const offValues = labelsById.get('OFF') ?? [''];
  const itemLabels = [...new Set(shiftTypeIds.map(id => labelsById.get(id)?.[0] ?? id))];
  const selector = () => ({ people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL', 'OFF'] });
  const request = () => ({ type: 'shiftRequest' as const, requestShape: ['person-item-to-date-item'] as ExportShiftRequestCondition['requestShape'] });
  const formatting: ExportFormatting[] = [];
  // Days off use gray, and blank cells keep no fill. Style rules match at most 255 characters.
  const assignedFills = template === 'nurse-ward-compact'
    ? assignShiftFillColors(itemLabels.filter(label => !offValues.includes(label) && isStyleDisplayValue(label)))
    : [];
  if (template === 'nurse-ward-compact') {
    const fills: [string, string][] = assignedFills.map(([label, backgroundColor]) => [label, backgroundColor]);
    if (isStyleDisplayValue(offValues[0])) {
      fills.push([offValues[0], OFF_FILL_COLOR]);
    }
    formatting.push(...fills.map(([label, backgroundColor]): ExportFormatting => ({
      type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: [label], backgroundColor,
    })));
  }
  const unmetRequest = () => ([{ ...request(), status: 'unmet' as const }]);
  if (template === 'nurse-ward-compact') {
    // A dotted fill shows the requested shift when a personal request is unmet.
    const requestedFill = (label: string, backgroundColor: string, shiftTypes: string[]): ExportFormatting => ({
      type: 'cell', description: `Unmet request for ${label}`, backgroundColor, patternColor: REQUEST_PATTERN_COLOR,
      people: ['ALL'], dates: ['ALL'], shiftTypes, when: unmetRequest(),
    });
    formatting.push(
      // This rule comes before the request rules, so that its format does not separate their
      // formats. LibreOffice needs them merged.
      {
        type: 'cell', description: 'Unmet primary shift', underline: true, ...selector(),
        alert: true,
        when: [
          { type: 'shiftRequest', labels: ['primary shift'], status: 'unmet', weightRange: [-Infinity, -1] },
          { ...request(), weightRange: [1, Infinity], matchShift: 'assigned', presence: 'absent' },
        ],
      },
      ...assignedFills.map(([label, , requestColor]) => requestedFill(
        label, requestColor,
        shiftTypeIds.filter(id => (labelsById.get(id)?.[0] ?? id) === label),
      )),
      requestedFill(offValues[0] || 'OFF', OFF_REQUEST_FILL_COLOR, ['OFF']),
    );
  }
  // The request rules share one condition, so LibreOffice merges their formats. The critical
  // border comes last and replaces the blue one.
  formatting.push({
    type: 'cell', description: 'Unmet personal request', bold: true, borderColor: PERSONAL_REQUEST_BORDER_COLOR,
    ...selector(), when: unmetRequest(),
  });
  for (const weightRange of [[-Infinity, -CRITICAL_REQUEST_WEIGHT], [CRITICAL_REQUEST_WEIGHT, Infinity]] as const) {
    formatting.push({
      type: 'cell', description: 'Unmet critical personal request', borderColor: CRITICAL_REQUEST_BORDER_COLOR,
      ...(template === 'nurse-ward-compact' ? { alert: true } : {}),
      ...selector(), when: [{ ...request(), status: 'unmet', weightRange: [...weightRange] }],
    });
  }
  formatting.push(
    { type: 'history header', backgroundColor: '#fefce8' },
    { type: 'history', people: ['ALL'], backgroundColor: '#fefce8' },
  );
  if (template === 'nurse-ward-compact') {
    // Shift fills cover the roster, so only the FREEDAY headers are filled.
    if (dateGroups.has('FREEDAY')) {
      formatting.push({ type: 'date header', dates: ['FREEDAY'], backgroundColor: '#dcfce7' });
    }
    // Without weekend fills, gray borders after Friday and Sunday frame the weekend.
    formatting.push({ type: 'column', dates: ['FRIDAY', 'SUNDAY'], rightBorderColor: '#9ca3af' });
  } else {
    // Shade weekends. FREEDAY and WORKDAY, when present, override the weekend rule,
    // so a holiday looks like a day off and a make-up workday looks like a weekday.
    formatting.push({ type: 'column', dates: ['SATURDAY', 'SUNDAY'], backgroundColor: '#dbeafe' });
    if (dateGroups.has('FREEDAY')) {
      formatting.push({ type: 'column', dates: ['FREEDAY'], backgroundColor: '#dcfce7' });
    }
    if (dateGroups.has('WORKDAY')) {
      formatting.push({ type: 'column', dates: ['WORKDAY'], backgroundColor: 'none' });
    }
    formatting.push({ type: 'column', dates: ['SATURDAY'], rightBorderColor: '#9ca3af' });
  }
  const columns: ExportExtraColumn[] = [{
    type: 'count', header: 'OFF (Total)', countDisplayValues: offValues, countDates: ['ALL'], rightBorderColor: '#000000',
  }];
  const holidayColumns: ExportExtraColumn[] = ['WORKDAY', 'FREEDAY']
    .filter(group => dateGroups.has(group))
    .map(group => ({ type: 'count', header: `OFF (${group})`, countDisplayValues: offValues, countDates: [group] }));
  if (holidayColumns.length > 0) {
    holidayColumns[holidayColumns.length - 1].rightBorderColor = '#000000';
  }
  columns.push(...holidayColumns);
  // The compact template counts only the values that its cells show.
  const compact = template === 'nurse-ward-compact';
  if (!compact) {
    columns.push(
      { type: 'count', header: 'OFF (Weekday)', countDisplayValues: offValues, countDates: ['WEEKDAY'] },
      {
        type: 'count', header: 'OFF (Weekend)', countDisplayValues: offValues, countDates: ['WEEKEND'], rightBorderColor: '#000000',
      },
    );
  }
  const rows: ExportDefaultCountRow[] = [];
  const matchStaffRoles = compact && roleValues !== undefined;
  const targets: [string, string[]][] = [
    ...itemLabels.map((label): [string, string[]] => [label || 'Blank', [label]]),
    ...(compact ? [] : shiftGroupIds.map((group): [string, string[]] => [group, labelsById.get(group) ?? [group]])),
  ];
  targets.forEach(([label, values], index) => {
    if (!values.length) return;
    const column: ExportExtraColumn = {
      type: 'count', header: `${label} Count`, countDisplayValues: values, countDates: ['ALL'],
    };
    const row: ExportExtraRow = {
      type: 'count', header: `${label} Count`, countDisplayValues: values, countPeople: ['ALL'],
    };
    if (matchStaffRoles && WARD_SHIFT_VALUES.includes(label)) {
      row.description = `Counts ${joinWords(WARD_STAFF_ROLES)}.`;
      row.countColumnValues = { header: WARD_ROLE_HEADER, values: [...WARD_STAFF_ROLES] };
    }
    // A border separates the shift type counts from the shift type group counts.
    if (index === itemLabels.length - 1) {
      column.rightBorderColor = '#000000';
      row.bottomBorderColor = '#000000';
    }
    columns.push(column);
    rows.push(row);
  });
  const seniorRoles = WARD_SENIOR_ROLES.filter(role => roleValues?.includes(role));
  if (compact && seniorRoles.length) {
    rows.push({ type: 'empty' }, ...itemLabels.map((label): ExportExtraRow => ({
      type: 'count', header: `Senior ${label || 'Blank'}`, description: `Counts ${joinWords(seniorRoles)}.`,
      countDisplayValues: [label], countPeople: ['ALL'], countColumnValues: { header: WARD_ROLE_HEADER, values: seniorRoles },
    })));
  }
  return { formatting, extraColumns: columns, extraRows: rows };
}

/** Return the configured values of the Role column if exactly one exists. */
export function getRoleColumnValues(columns: readonly ExportColumn[]): string[] | undefined {
  const roleColumns = columns.filter(column => column.type === 'people display' && column.header === WARD_ROLE_HEADER);
  const [roleColumn] = roleColumns;
  if (roleColumns.length !== 1 || roleColumn.type !== 'people display') return undefined;
  return roleColumn.peopleDisplay.map(rule => rule.displayValue);
}

export function compactCountStyles(
  columnHeaders: readonly string[],
  rowHeaders: readonly string[],
  preferences: readonly Preference[],
): ExportCountTargetFormatting[] {
  // D Count also shows senior shifts, so it compares with the sum of the regular and senior targets.
  // A style appears when its count exists and a preference has its first label.
  const entries: ['column' | 'row', string, string[]][] = [
    ['column', 'OFF (Total)', ['total off target']],
    ['column', 'OFF (FREEDAY)', ['freeday off target']],
    ['row', 'Senior D', ['day senior staffing']],
    ['row', 'Senior E', ['evening senior staffing']],
    ['row', 'Senior N', ['night senior staffing']],
    ['row', 'D Count', ['day regular staffing', 'day senior staffing']],
    ['row', 'E Count', ['evening regular staffing', 'evening senior staffing']],
    ['row', 'N Count', ['night regular staffing', 'night senior staffing']],
  ];
  return entries.flatMap(([type, matchHeader, labels]) => {
    const column = type === 'column';
    const countHeaders = column ? columnHeaders : rowHeaders;
    const preferenceType = column ? 'shift count' : 'shift type requirement';
    if (countHeaders.filter(header => header === matchHeader).length !== 1
        || !preferences.some(preference => preference.type === preferenceType && preference.labels?.includes(labels[0]))) {
      return [];
    }
    return [{
      type, description: COUNT_ALERT_DESCRIPTION, matchHeader, fontColor: COUNT_ALERT_FONT_COLOR, bold: true, alert: true,
      when: [{
        type: column ? 'shiftCount' : 'shiftTypeRequirement',
        labels, compare: 'below', ...(column ? {} : { compareTo: 'preferred' as const }),
        ...(labels.length > 1 ? { reduction: 'sum' as const } : {}),
      }],
    }];
  });
}

export interface CountStyleWarning {
  type: 'row' | 'column';
  matchHeader: string;
  // The Nurse ward (compact) template generated the style rule from Defaults.
  generated: boolean;
  // The backend rejects the Schedule Spec, so optimization and export stop with an error.
  blocking: boolean;
  // The number of counts with the header, when it is not exactly one.
  headerMatches?: number;
  // The labels that no scheduling preference of the compared type has.
  missingLabels?: string[];
}

/** List the count styles whose count or preference labels are missing, which the backend checks at export. */
export function getCountStyleWarnings(
  formatting: readonly (ExportFormatting | ExportDefaults)[],
  generatedCountStyles: readonly ExportCountTargetFormatting[],
  countHeaders: Record<'row' | 'column', readonly string[]>,
  preferences: readonly Preference[],
): CountStyleWarning[] {
  return formatting.flatMap(entry => entry.type === 'defaults'
    ? generatedCountStyles.map(rule => ({ rule, generated: true }))
    : 'matchHeader' in entry ? [{ rule: entry, generated: false }] : [],
  ).flatMap(({ rule, generated }) => {
    const { type, matchHeader } = rule;
    const condition = rule.when[0];
    const warnings: CountStyleWarning[] = [];
    const headerMatches = countHeaders[type].filter(header => header === matchHeader).length;
    if (headerMatches !== 1) warnings.push({ type, matchHeader, generated, blocking: true, headerMatches });
    const preferenceType = condition.type === 'shiftCount' ? 'shift count' : 'shift type requirement';
    const labels = new Set(preferences.flatMap(preference =>
      preference.type === preferenceType ? preference.labels ?? [] : []));
    const missingLabels = condition.labels.filter(label => !labels.has(label));
    if (missingLabels.length) {
      // A style that sums several targets still works with some of them, but each count then misses a target.
      const blocking = missingLabels.length === condition.labels.length;
      warnings.push({ type, matchHeader, generated, blocking, missingLabels });
    }
    return warnings;
  });
}

/**
 * Find a count style that matched exactly one count before a change and does not after it.
 * A style that is already broken does not block other edits, so the user can still fix each style in turn.
 */
export function findBrokenCountStyle(
  formatting: ExportConfig['formatting'],
  before: Record<'row' | 'column', readonly string[]>,
  after: Record<'row' | 'column', readonly string[]>,
) {
  const matches = (headers: readonly string[], header: string) => headers.filter(value => value === header).length;
  return formatting?.find((rule): rule is ExportCountTargetFormatting => 'matchHeader' in rule
    && matches(before[rule.type], rule.matchHeader) === 1 && matches(after[rule.type], rule.matchHeader) !== 1);
}

type CountTargetIssue = 'missing target' | 'empty target scope' | 'different dates' | 'several targets' | 'several shift types' | 'multiple count targets';

function countScope(selectors: readonly string[], data: { items: Item[]; groups: Group[] }): Set<string> | undefined {
  const items = new Set(data.items.map(item => item.id));
  const groups = new Map(data.groups.map(group => [group.id, group.members]));
  const scope = new Set<string>();
  for (const selector of selectors) {
    const members = selector === 'ALL' ? items : items.has(selector) ? [selector] : groups.get(selector);
    if (!members) return undefined;
    for (const member of members) {
      if (!items.has(member)) return undefined;
      scope.add(member);
    }
  }
  return scope;
}

/** Check count style targets whose selectors the browser can resolve. The backend validates the full spec. */
export function getCountTargetIssue(
  axis: 'row' | 'column',
  labels: readonly string[],
  sum: boolean,
  columnDates: readonly string[],
  preferences: readonly Preference[],
  dates: { items: Item[]; groups: Group[] },
  people: { items: Item[]; groups: Group[] },
): CountTargetIssue | undefined {
  const type = axis === 'row' ? 'shift type requirement' : 'shift count';
  const targets = preferences.filter(pref => pref.type === type && pref.labels?.some(label => labels.includes(label)));
  if (!targets.length) return 'missing target';

  const countDates = axis === 'column' ? countScope(columnDates, dates) : undefined;
  const seen = new Set<string>();
  let allScopesEmpty = true;
  for (const pref of targets) {
    let scope: Set<string> | undefined;
    if (pref.type === 'shift count') {
      if (Array.isArray(pref.target) && pref.target.length !== 1) return 'multiple count targets';
      const preferenceDates = countScope(pref.countDates, dates);
      if (countDates && preferenceDates && (
        preferenceDates.size !== countDates.size || [...preferenceDates].some(date => !countDates.has(date))
      )) return 'different dates';
      scope = countScope(pref.person, people);
    } else if (pref.type === 'shift type requirement') {
      if (pref.shiftType.length > 1) return 'several shift types';
      scope = countScope(pref.date, dates);
    }
    if (scope?.size !== 0) allScopesEmpty = false;
    if (!sum && scope) {
      for (const id of scope) {
        if (seen.has(id)) return 'several targets';
        seen.add(id);
      }
    }
  }
  if (allScopesEmpty) return 'empty target scope';
}

interface IdEntries {
  items: { id: string }[];
  groups: { id: string }[];
}

/** Generate the Defaults entries from the current Schedule Spec, as the backend does at export. */
export function generateCurrentExportDefaults(
  shiftTypes: { items: Item[]; groups: Group[] },
  dates: IdEntries,
  shiftDisplay?: ExportConfig['shiftDisplay'],
  template?: ExportTemplate,
  // The columns with Defaults expanded, which can include the Role column.
  columns: readonly ExportColumn[] = [],
): GeneratedExportDefaults {
  const { labels, expanded, workingIds } = getShiftDisplayValues(shiftDisplay, shiftTypes, template);
  const labelsById = new Map([...expanded].map(([id, members]) => [
    id, [...new Set(members.map(member => labels.get(member) ?? member))],
  ]));
  return generateExportDefaults(
    workingIds,
    shiftTypes.groups.filter(group => !group.isAutoGenerated).map(group => group.id),
    new Set(dates.groups.map(group => group.id)),
    { labelsById, template, roleValues: getRoleColumnValues(columns) },
  );
}
