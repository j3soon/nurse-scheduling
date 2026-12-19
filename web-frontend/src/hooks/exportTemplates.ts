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
// Mirror the template defaults of core/nurse_scheduling/export_defaults.py.
// core/tests/export_defaults_cases.yaml keeps the two copies in agreement.
import type { ExportLeadingColumn, ExportShiftDisplayRule, ExportTemplate } from '@/types/scheduling';

export const EXPORT_TEMPLATES: ExportTemplate[] = ['standard', 'nurse-ward-compact'];

// The nurse ward template reads these groups when the Schedule Spec has them.
const WARD_SHIFT_GROUPS: [string, string][] = [['Day', 'D'], ['Evening', 'E'], ['Night', 'N']];
export const WARD_SHIFT_VALUES = WARD_SHIFT_GROUPS.map(([, value]) => value);
const WARD_ROLE_GROUPS: [string, string][] = [
  ['Senior Nurses', 'Senior'], ['Admin People', 'Admin'], ['Head Nurses', 'Head Nurse'], ['Students', 'Student'],
];
const WARD_PRIMARY_SHIFT_GROUPS: [string, string][] = [['Day People', 'D'], ['Evening People', 'E'], ['Night People', 'N']];
export const WARD_ROLE_HEADER = 'Role';

/** Show days off as O, or as OFF when a shift type or group ID already reads as O. */
export function defaultOffDisplayValue(shiftIds: string[]): string {
  return shiftIds.some(id => String(id).toUpperCase() === 'O') ? 'OFF' : 'O';
}

/** Build the shift display rules that the Defaults entry stands for. */
export function generateDefaultShiftDisplay(
  template: ExportTemplate | undefined, shiftTypeIds: string[], shiftGroupIds: string[],
): ExportShiftDisplayRule[] {
  if (template !== 'nurse-ward-compact') return [{ shiftTypes: ['OFF'], displayValue: '' }];
  const groups = new Set(shiftGroupIds.map(String));
  return [
    ...WARD_SHIFT_GROUPS.filter(([group]) => groups.has(group)).map(([group, displayValue]) => ({ shiftTypes: [group], displayValue })),
    { shiftTypes: ['OFF'], displayValue: defaultOffDisplayValue([...shiftTypeIds, ...shiftGroupIds]) },
  ];
}

/** Build the person columns before the dates that the Defaults entry stands for. */
export function generateDefaultLeadingColumns(template: ExportTemplate | undefined, peopleGroupIds: string[]): ExportLeadingColumn[] {
  if (template !== 'nurse-ward-compact') return [{ type: 'person id' }, { type: 'freeze' }, { type: 'history' }];
  const groups = new Set(peopleGroupIds.map(String));
  const rules = (entries: [string, string][]) => entries
    .filter(([group]) => groups.has(group))
    .map(([group, displayValue]) => ({ people: [group], displayValue }));
  const columns: ExportLeadingColumn[] = [{ type: 'person id' }, { type: 'freeze' }];
  const roles = rules(WARD_ROLE_GROUPS);
  if (roles.length) {
    // Later rules override earlier ones, so everyone else stays a nurse.
    columns.push({
      type: 'people display', header: WARD_ROLE_HEADER, peopleDisplay: [{ people: ['ALL'], displayValue: 'Nurse' }, ...roles],
    });
  }
  const primary = rules(WARD_PRIMARY_SHIFT_GROUPS);
  if (primary.length) columns.push({ type: 'people display', header: 'Shift', peopleDisplay: primary });
  return [...columns, { type: 'history', displayFormat: 'compact' }];
}
