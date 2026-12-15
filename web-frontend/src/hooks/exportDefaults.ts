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
// core/tests/export_defaults_cases.yaml keeps the two copies in agreement.
import type {
  ExportConfig, Group, Item, ExportExtraColumn, ExportExtraRow, ExportFormatting, ExportPreferenceCondition,
} from '@/types/scheduling';

import { getShiftDisplayValues } from './schedulingExportConfig';

export interface GeneratedExportDefaults {
  formatting: ExportFormatting[];
  extraColumns: ExportExtraColumn[];
  extraRows: ExportExtraRow[];
}

export function generateExportDefaults(
  shiftTypeIds: string[],
  shiftGroupIds: string[],
  dateGroups: ReadonlySet<string>,
  dateHeaderFills = false,
  labelsById = new Map<string, string[]>([['OFF', ['']]]),
): GeneratedExportDefaults {
  // With assignment colors, weekend and holiday fills mark only the date headers.
  const dateFillType = dateHeaderFills ? 'date header' : 'column';
  const selector = () => ({ people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL', 'OFF'] });
  const preference = (): ExportPreferenceCondition => ({
    types: ['shift request'],
    requestShape: ['person-item-to-date-item'],
    weightRange: [-Infinity, Infinity],
  });
  const formatting: ExportFormatting[] = [
    { type: 'cell', note: { text: 'Requested shift: {shiftType}' }, ...selector(), when: { preference: preference() } },
    {
      type: 'cell',
      fontColor: '#c00000',
      note: { text: 'Weight of unmet single-style request: {totalAbsWeight}' },
      ...selector(),
      when: { preference: { ...preference(), satisfied: false } },
    },
    { type: 'history header', backgroundColor: '#fefce8' },
    { type: 'history', people: ['ALL'], backgroundColor: '#fefce8' },
    { type: dateFillType, dates: ['SATURDAY', 'SUNDAY'], backgroundColor: '#dbeafe' },
    { type: 'column', dates: ['SATURDAY'], rightBorderColor: '#9ca3af' },
  ];
  if (dateGroups.has('FREEDAY')) {
    formatting.push({ type: dateFillType, dates: ['FREEDAY'], backgroundColor: '#dcfce7' });
  }
  const offValues = labelsById.get('OFF') ?? [''];
  const columns: ExportExtraColumn[] = [{
    type: 'count', header: 'OFF (Total)', countDisplayValues: offValues, countDates: ['ALL'], rightBorderColor: '#000000',
  }];
  const holidayColumns: ExportExtraColumn[] = ['WORKDAY', 'FREEDAY']
    .filter(group => dateGroups.has(group))
    .map(group => ({ type: 'count', header: `OFF (${group})`, countDisplayValues: offValues, countDates: [group] }));
  if (holidayColumns.length > 0) {
    holidayColumns[holidayColumns.length - 1].rightBorderColor = '#000000';
  }
  columns.push(
    ...holidayColumns,
    { type: 'count', header: 'OFF (Weekday)', countDisplayValues: offValues, countDates: ['WEEKDAY'] },
    {
      type: 'count', header: 'OFF (Weekend)', countDisplayValues: offValues, countDates: ['WEEKEND'], rightBorderColor: '#000000',
    },
  );
  const rows: ExportExtraRow[] = [];
  const itemLabels = [...new Set(shiftTypeIds.map(id => labelsById.get(id)?.[0] ?? id))];
  const targets: [string, string[]][] = [
    ...itemLabels.map((label): [string, string[]] => [label || 'Blank', [label]]),
    ...shiftGroupIds.map((group): [string, string[]] => [group, labelsById.get(group) ?? [group]]),
  ];
  targets.forEach(([label, values], index) => {
    if (!values.length) return;
    const column: ExportExtraColumn = {
      type: 'count', header: `${label} Count`, countDisplayValues: values, countDates: ['ALL'],
    };
    const row: ExportExtraRow = {
      type: 'count', header: `${label} Count`, countDisplayValues: values, countPeople: ['ALL'],
    };
    // A border separates the shift type counts from the shift type group counts.
    if (index === itemLabels.length - 1) {
      column.rightBorderColor = '#000000';
      row.bottomBorderColor = '#000000';
    }
    columns.push(column);
    rows.push(row);
  });
  return { formatting, extraColumns: columns, extraRows: rows };
}

interface IdEntries {
  items: { id: string }[];
  groups: { id: string }[];
}

/** Generate the Defaults entries from the current Schedule Spec, as the backend does at export. */
export function generateCurrentExportDefaults(
  shiftTypes: { items: Item[]; groups: Group[] },
  dates: IdEntries,
  formatting: ExportConfig['formatting'],
  shiftDisplay?: ExportConfig['shiftDisplay'],
): GeneratedExportDefaults {
  const { labels, expanded, workingIds } = getShiftDisplayValues(shiftDisplay, shiftTypes);
  const labelsById = new Map([...expanded].map(([id, members]) => [
    id, [...new Set(members.map(member => labels.get(member) ?? member))],
  ]));
  return generateExportDefaults(
    workingIds,
    shiftTypes.groups.filter(group => !group.isAutoGenerated).map(group => group.id),
    new Set(dates.groups.map(group => group.id)),
    (formatting ?? []).some(rule => 'displayValues' in rule && rule.displayValues.length > 0),
    labelsById,
  );
}
