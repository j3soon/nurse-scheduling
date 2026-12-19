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

// The types for the Schedule Spec.
export type ExportFormattingType =
  | 'cell'
  | 'row'
  | 'column'
  | 'people header'
  | 'date header'
  | 'history'
  | 'history header';

export type ExportRequestShape =
  | 'person-item-to-date-item'
  | 'people-group-to-date-item'
  | 'person-item-to-date-group'
  | 'people-group-to-date-group'
  | 'ALL';

export type ExportShiftRequestStatus = 'met' | 'unmet';

export interface ExportShiftRequestCondition {
  // A request matches when it has any of these labels.
  labels?: string[];
  requestShape?: ExportRequestShape[];
  // The workbook checks the status against the displayed cell text, so it follows edits.
  status?: ExportShiftRequestStatus;
  weightRange?: [number, number];
}

export type ExportFormattingCondition = ExportShiftRequestCondition & {
  type: 'shiftRequest';
  presence?: 'present' | 'absent';
  matchShift?: 'assigned';
};

export interface ExportCountCondition {
  type: 'shiftCount' | 'shiftTypeRequirement';
  labels: string[];
  compare: 'below' | 'above';
  // A preferred staffing target falls back to the required count when the preference has no preferred count.
  compareTo?: 'required' | 'preferred';
  // Sum the targets that apply to one count. Without it, each count takes at most one target.
  reduction?: 'sum';
}

interface BaseExportFormatting {
  description?: string;
  backgroundColor?: string;
  bottomBorderColor?: string;
  rightBorderColor?: string;
  fontColor?: string;
  bold?: boolean;
  underline?: boolean;
}

export interface ExportPersonFormatting extends BaseExportFormatting {
  type: 'row' | 'people header' | 'history';
  people: string[];
}

export interface ExportDateFormatting extends BaseExportFormatting {
  type: 'column' | 'date header';
  dates: string[];
}

export interface ExportCountTargetFormatting extends BaseExportFormatting {
  type: 'row' | 'column';
  matchHeader: string;
  when: ExportCountCondition[];
  borderColor?: string;
  alert?: boolean;
}

export interface ExportHistoryHeaderFormatting extends BaseExportFormatting {
  type: 'history header';
}

export interface ExportShiftCellFormatting extends BaseExportFormatting {
  type: 'cell';
  people: string[];
  dates: string[];
  shiftTypes: string[];
  when?: ExportFormattingCondition[];
  // Outlines a shift request with a thick border.
  borderColor?: string;
  // Covers 25% of the cell with dots over backgroundColor or the fill below. Needs a shift request status.
  patternColor?: string;
  // Needs an unmet status. Optimization progress counts each unmet request that the rule matches.
  alert?: boolean;
}

// Matches the displayed cell text, so the color follows edits in the workbook.
// The backend accepts only backgroundColor, fontColor, bold and underline here.
export interface ExportDisplayValueCellFormatting extends BaseExportFormatting {
  type: 'cell';
  people: string[];
  dates: string[];
  displayValues: string[];
}

export type ExportCellFormatting = ExportShiftCellFormatting | ExportDisplayValueCellFormatting;

export type ExportFormatting =
  | ExportPersonFormatting
  | ExportDateFormatting
  | ExportCountTargetFormatting
  | ExportHistoryHeaderFormatting
  | ExportCellFormatting;

type ExportShiftTypeCount = {
  countShiftTypes: string[];
  countDisplayValues?: never;
  countDisplayValueCoefficients?: never;
};

type ExportDisplayValueCount = {
  countShiftTypes?: never;
  countDisplayValues: string[];
  countDisplayValueCoefficients?: [string, number][];
};

export type ExportExtraColumn = {
  description?: string;
  rightBorderColor?: string;
  type: 'count';
  header: string;
  countDates: string[];
} & (
  | (ExportShiftTypeCount & { countShiftTypeCoefficients?: ShiftCountTypeCoefficient[] })
  | (ExportDisplayValueCount & { countShiftTypeCoefficients?: never })
);

// Count only the people whose cell in the People Display column with this header shows one of the values.
export interface ExportCountColumnValues {
  header: string;
  values: string[];
}

export type ExportExtraRow = {
  description?: string;
  bottomBorderColor?: string;
  type: 'count';
  header: string;
  countPeople: string[];
  countColumnValues?: ExportCountColumnValues;
} & (ExportShiftTypeCount | ExportDisplayValueCount);

// Default Counts in Rows can separate groups of count rows with an empty row.
export type ExportDefaultCountRow = ExportExtraRow | { type: 'empty'; description?: never };

export interface ExportDefaults {
  type: 'defaults';
  description?: never;
}

export interface ExportShiftDisplayRule {
  description?: string;
  shiftTypes: string[];
  displayValue: string;
}

export interface ExportPeopleDisplayRule {
  description?: string;
  people: string[];
  displayValue: string;
}

export type ExportHistoryFormat = 'comma-separated' | 'compact' | 'per-day';

export type ExportLeadingColumn =
  | { description?: string; type: 'person id'; header?: string }
  | { description?: string; type: 'people display'; header: string; peopleDisplay: ExportPeopleDisplayRule[] }
  | { description?: string; type: 'history'; header?: string; displayFormat?: ExportHistoryFormat }
  // Freeze the columns listed before this entry while the dates scroll.
  | { type: 'freeze'; description?: never };

export type ExportWeekdayLabels = 'en' | 'zh-TW';
export type ExportDatesColumn = { type: 'dates'; weekdayLabels?: ExportWeekdayLabels; description?: never };
export type ExportRowBlockType = 'header' | 'people' | 'optimization results' | 'alert total' | 'legends' | 'empty' | 'freeze';
export type ExportRow = ExportExtraRow | ExportDefaults | {
  type: ExportRowBlockType | 'default counts';
  description?: never;
};

export type ExportColumn = ExportLeadingColumn | ExportExtraColumn | ExportDefaults | ExportDatesColumn | { type: 'default counts' | 'empty'; description?: never };

export type ExportTemplate = 'standard' | 'nurse-ward-compact';

export interface ExportConfig {
  // Choose what each Defaults entry stands for. Omit for the standard template.
  template?: ExportTemplate;
  columns?: ExportColumn[];
  shiftDisplay?: (ExportShiftDisplayRule | ExportDefaults)[];
  // Omit to show person IDs and, when any person has history, the History columns.
  leadingColumns?: (ExportLeadingColumn | ExportDefaults)[];
  formatting?: (ExportFormatting | ExportDefaults)[];
  extraColumns?: (ExportExtraColumn | ExportDefaults)[];
  rows?: ExportRow[];
  extraRows?: (ExportExtraRow | ExportDefaults)[];
}

export interface Item {
  id: string;
  description: string;
  history?: string[];  // Array of shift type IDs representing historical assignments for people
  isAutoGenerated?: boolean;
}

export interface Group {
  id: string;
  members: string[]; // Array of item IDs
  description: string;
  isAutoGenerated?: boolean;
}

export interface AutoGeneratedItem {
  id: string;
  description: string;
}

export interface AutoGeneratedGroup {
  id: string;
  description: string;
  generateMembers: (items: Item[], dateRange?: DateRange) => string[];
}

export interface DateRange {
  startDate?: Date;
  endDate?: Date;
}

export enum DataType {
  DATES = 'dates',
  PEOPLE = 'people',
  SHIFT_TYPES = 'shiftTypes'
}

export const AT_MOST_ONE_SHIFT_PER_DAY = 'at most one shift per day';
export const SHIFT_TYPE_REQUIREMENT = 'shift type requirement';
export const SHIFT_REQUEST = 'shift request';
export const SHIFT_TYPE_SUCCESSIONS = 'shift type successions';
export const SHIFT_COUNT = 'shift count';
export const SHIFT_AFFINITY = 'shift affinity';

export const SUPPORTED_EXPRESSIONS = ['|x - T|^2', 'x >= T', 'x <= T', 'x > T', 'x < T', 'x = T'] as const;
export type ShiftCountTypeCoefficient = [string, number];

export interface BasePreference {
  type: string;
  description?: string;
}

export interface AtMostOneShiftPerDayPreference extends BasePreference {
  type: typeof AT_MOST_ONE_SHIFT_PER_DAY;
}

export interface ShiftTypeRequirementsPreference extends BasePreference {
  type: typeof SHIFT_TYPE_REQUIREMENT;
  description?: string;
  labels?: string[];
  shiftType: string[];
  shiftTypeCoefficients?: ShiftCountTypeCoefficient[];
  requiredNumPeople: number;
  // Backend input accepts either null/missing or the reserved ALL selector for
  // all people. Frontend state intentionally stores the explicit ALL selector
  // so forms and persisted client state never have an implicit empty scope.
  qualifiedPeople: string[];
  preferredNumPeople?: number;
  // Backend input accepts null/missing for all dates; frontend state uses the
  // explicit ALL selector for the same reason as qualifiedPeople.
  date: string[];
  weight: number;
}

export interface ShiftRequestPreference extends BasePreference {
  type: typeof SHIFT_REQUEST;
  description?: string;
  person: string[];  // Should only contain one person
  date: string[];  // Can contain multiple dates
  shiftType: string[];  // Should only contain one shift type
  weight: number;
  labels?: string[];  // Free text without commas
}

export interface ShiftTypeSuccessionsPreference extends BasePreference {
  type: typeof SHIFT_TYPE_SUCCESSIONS;
  description?: string;
  person: string[];
  pattern: string[];  // List of shift type IDs that are in succession
  // The backend permits null/missing to mean all dates; frontend state uses ALL.
  date: string[];
  weight: number;
}

export interface ShiftCountPreference extends BasePreference {
  type: typeof SHIFT_COUNT;
  description?: string;
  labels?: string[];
  person: string[];
  countDates: string[];
  countShiftTypes: string[];
  countShiftTypeCoefficients?: ShiftCountTypeCoefficient[];
  expression: typeof SUPPORTED_EXPRESSIONS[number];
  target: number;
  weight: number;
}

export interface ShiftAffinityPreference extends BasePreference {
  type: typeof SHIFT_AFFINITY;
  description?: string;
  date: string[];
  people1: string[];
  people2: string[];
  shiftTypes: string[];
  weight: number;
}

// Union type for all preference types in the flattened structure
export type Preference =
  | AtMostOneShiftPerDayPreference
  | ShiftTypeRequirementsPreference
  | ShiftRequestPreference
  | ShiftTypeSuccessionsPreference
  | ShiftCountPreference
  | ShiftAffinityPreference;
