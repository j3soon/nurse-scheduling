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
  ExportConfig, ExportExtraColumn, ExportExtraRow, ExportFormatting, ExportPreferenceCondition,
} from '@/types/scheduling';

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
    { type: 'cell', appendText: ' [{shortShiftType}]', ...selector(), when: { preference: preference() } },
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
  const columns: ExportExtraColumn[] = [{
    type: 'count', header: 'OFF (Total)', countShiftTypes: ['OFF'], countDates: ['ALL'], rightBorderColor: '#000000',
  }];
  const holidayColumns: ExportExtraColumn[] = ['WORKDAY', 'FREEDAY']
    .filter(group => dateGroups.has(group))
    .map(group => ({ type: 'count', header: `OFF (${group})`, countShiftTypes: ['OFF'], countDates: [group] }));
  if (holidayColumns.length > 0) {
    holidayColumns[holidayColumns.length - 1].rightBorderColor = '#000000';
  }
  columns.push(
    ...holidayColumns,
    { type: 'count', header: 'OFF (Weekday)', countShiftTypes: ['OFF'], countDates: ['WEEKDAY'] },
    {
      type: 'count', header: 'OFF (Weekend)', countShiftTypes: ['OFF'], countDates: ['WEEKEND'], rightBorderColor: '#000000',
    },
  );
  const rows: ExportExtraRow[] = [];
  [...shiftTypeIds, ...shiftGroupIds].forEach((shiftId, index) => {
    const column: ExportExtraColumn = {
      type: 'count', header: `${shiftId} Count`, countShiftTypes: [shiftId], countDates: ['ALL'],
    };
    const row: ExportExtraRow = {
      type: 'count', header: `${shiftId} Count`, countShiftTypes: [shiftId], countPeople: ['ALL'],
    };
    // A border separates the shift type counts from the shift type group counts.
    if (index === shiftTypeIds.length - 1) {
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
  shiftTypes: IdEntries,
  dates: IdEntries,
  formatting: ExportConfig['formatting'],
): GeneratedExportDefaults {
  return generateExportDefaults(
    shiftTypes.items.map(item => item.id),
    shiftTypes.groups.map(group => group.id),
    new Set(dates.groups.map(group => group.id)),
    (formatting ?? []).some(rule => 'displayValues' in rule && rule.displayValues.length > 0),
  );
}
