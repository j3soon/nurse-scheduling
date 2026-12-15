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

import type { Translator } from '@/i18n/messages';
import {
  ExportColumn, ExportConfig, ExportDefaults, ExportExtraColumn, ExportHistoryFormat, ExportLeadingColumn, ExportPeopleDisplayRule, ExportShiftDisplayRule, Group, Item,
} from '@/types/scheduling';
import { getExpandedShiftTypeIdsById } from '@/utils/countShiftTypeCoefficients';
import { ALL, OFF } from '@/utils/keywords';
import { getOrderedEntries, sortIdsByEntryOrder, sortPairsByFirstIdEntryOrder } from '@/utils/entityOrdering';
import { ScheduleSpecState } from './scheduleSpecState';
import { DEFAULT_LEADING_COLUMNS, getDefaultLeadingColumns, readExportColumns } from '@/compat/exportLayout';

export function isShiftDisplayValue(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && [...value].length <= 32767
    && !/[\x00-\x08\x0a-\x1f\ud800-\udfff\ufffe\uffff]/u.test(value);
}

// A shift display rule can also show a blank cell with an empty value.
export function isShiftDisplayRuleValue(value: unknown): value is string {
  return value === '' || isShiftDisplayValue(value);
}

export function isCountDisplayValue(value: unknown): value is string {
  return isShiftDisplayRuleValue(value);
}

// The shift display rules that the workbook uses when the Schedule Spec lists none.
export const DEFAULT_SHIFT_DISPLAY: ExportShiftDisplayRule[] = [{ shiftTypes: [OFF], displayValue: '' }];

export function getShiftDisplayValues(
  rules: ExportConfig['shiftDisplay'],
  shiftTypeData: { items: Item[]; groups: Group[] },
) {
  const expanded = getExpandedShiftTypeIdsById(shiftTypeData);
  const workingIds = shiftTypeData.items.map(item => item.id).filter(id => id !== OFF);
  expanded.set(ALL, workingIds);
  expanded.set(OFF, [OFF]);
  const labels = new Map([...workingIds, OFF].map(id => [id, id]));
  for (const rule of (rules ?? DEFAULT_SHIFT_DISPLAY).flatMap(rule => 'type' in rule ? DEFAULT_SHIFT_DISPLAY : [rule])) {
    for (const selector of rule.shiftTypes) {
      for (const id of expanded.get(selector) ?? []) labels.set(id, rule.displayValue);
    }
  }
  return { labels, expanded, workingIds };
}

/** List the shift types other than OFF that the shift display rules show as a blank cell. */
export function getBlankShiftTypeIds(
  rules: ExportConfig['shiftDisplay'],
  shiftTypeData: { items: Item[]; groups: Group[] },
): string[] {
  const { labels, workingIds } = getShiftDisplayValues(rules, shiftTypeData);
  return workingIds.filter(id => labels.get(id) === '');
}

export function normalizeExportFormattingOrder(formatting: ExportConfig['formatting'], state: ScheduleSpecState) {
  if (!formatting) return formatting;

  const peopleEntries = getOrderedEntries(state.people);
  const shiftTypeEntries = getOrderedEntries(state.shiftTypes);
  const dateEntries = getOrderedEntries(state.dates);

  return formatting.map(rule => {
    let updatedRule = { ...rule };
    if ('people' in updatedRule) {
      updatedRule = { ...updatedRule, people: sortIdsByEntryOrder(updatedRule.people, peopleEntries) };
    }
    if ('dates' in updatedRule) {
      updatedRule = { ...updatedRule, dates: sortIdsByEntryOrder(updatedRule.dates, dateEntries) };
    }
    if ('shiftTypes' in updatedRule) {
      updatedRule = { ...updatedRule, shiftTypes: sortIdsByEntryOrder(updatedRule.shiftTypes, shiftTypeEntries) };
    }
    return updatedRule;
  });
}

export function normalizeExportExtraColumnsOrder<T extends ExportColumn>(columns: T[] | undefined, state: ScheduleSpecState) {
  if (!columns) return columns;

  const shiftTypeEntries = getOrderedEntries(state.shiftTypes);
  const dateEntries = getOrderedEntries(state.dates);
  return columns.map(rule => {
    if (rule.type !== 'count') return rule;
    const countRule: ExportExtraColumn = rule;
    return {
      ...rule,
      countDates: sortIdsByEntryOrder(countRule.countDates, dateEntries),
      ...(countRule.countShiftTypes !== undefined && {
        countShiftTypes: sortIdsByEntryOrder(countRule.countShiftTypes, shiftTypeEntries),
        countShiftTypeCoefficients: sortPairsByFirstIdEntryOrder(countRule.countShiftTypeCoefficients, shiftTypeEntries),
      }),
    };
  });
}

export function normalizeExportExtraRowsOrder(extraRows: ExportConfig['extraRows'], state: ScheduleSpecState) {
  if (!extraRows) return extraRows;

  const peopleEntries = getOrderedEntries(state.people);
  const shiftTypeEntries = getOrderedEntries(state.shiftTypes);
  return extraRows.map(rule => {
    if (rule.type === 'defaults') return rule;
    const normalized = { ...rule, countPeople: sortIdsByEntryOrder(rule.countPeople, peopleEntries) };
    if (normalized.countShiftTypes === undefined) return normalized;
    return { ...normalized, countShiftTypes: sortIdsByEntryOrder(normalized.countShiftTypes, shiftTypeEntries) };
  });
}

const LEADING_COLUMN_FIELDS: Record<ExportLeadingColumn['type'] | 'defaults', string[]> = {
  'person id': ['description', 'type', 'header'],
  'people display': ['description', 'type', 'header', 'peopleDisplay'],
  history: ['description', 'type', 'header', 'displayFormat'],
  freeze: ['description', 'type'],
  defaults: ['type'],
};
const PEOPLE_DISPLAY_RULE_FIELDS = ['description', 'people', 'displayValue'];

const isOptionalString = (value: unknown) => value === undefined || typeof value === 'string';

export const DEFAULT_HISTORY_FORMAT: ExportHistoryFormat = 'per-day';

export function isExportHistoryFormat(value: unknown): value is ExportHistoryFormat {
  return value === 'comma-separated' || value === 'compact' || value === 'per-day';
}

/** Check imported leading columns with the same rules as the backend. */
export function validateLeadingColumnsForImport(
  columns: unknown,
  state: ScheduleSpecState,
  t: Translator,
): (ExportLeadingColumn | ExportDefaults)[] {
  if (!Array.isArray(columns)) {
    throw new Error(t("Leading columns must be a list."));
  }
  const people = new Set([ALL, ...state.people.items.map(item => item.id), ...state.people.groups.map(group => group.id)]);
  const entries = columns.map((column: unknown) =>
    column && typeof column === 'object' ? column as Record<string, unknown> : {});
  const types = entries.map(column => column.type);
  if (types.filter(type => type === 'defaults').length > 1) {
    throw new Error(t("Each export section allows one Defaults entry with no additional fields."));
  }
  if (types.filter(type => type === 'freeze').length > 1) {
    throw new Error(t("Leading columns can contain only one freeze entry."));
  }
  return entries.map((column, index): ExportLeadingColumn | ExportDefaults => {
    const path = `export.leadingColumns[${index}]`;
    const type = column.type as ExportLeadingColumn['type'] | 'defaults';
    const fields = LEADING_COLUMN_FIELDS[type] as string[] | undefined;
    const { description, header, peopleDisplay } = column;
    if (!fields || Object.keys(column).some(key => !fields.includes(key))
      || !isOptionalString(header) || !isOptionalString(description)) {
      throw new Error(t("Invalid leading column at {value0}.", { value0: path }));
    }
    if (type === 'defaults') return defaultExportEntry;
    const descriptionField = description !== undefined ? { description } : {};
    if (type === 'history' && 'displayFormat' in column) {
      if (!isExportHistoryFormat(column.displayFormat)) {
        throw new Error(t("History displayFormat must be comma-separated, compact, or per-day."));
      }
      return { ...descriptionField, type, displayFormat: column.displayFormat, ...(header !== undefined ? { header } : {}) };
    }
    if (type !== 'people display') {
      return { ...descriptionField, type, ...(header !== undefined ? { header } : {}) };
    }
    if (typeof header !== 'string' || !Array.isArray(peopleDisplay)) {
      throw new Error(t("Invalid leading column at {value0}.", { value0: path }));
    }
    return {
      ...descriptionField,
      type,
      header,
      peopleDisplay: peopleDisplay.map((rule: unknown, ruleIndex: number) => {
        const rulePath = `${path}.peopleDisplay[${ruleIndex}]`;
        const { description: ruleDescription, people: targets, displayValue } = (
          rule && typeof rule === 'object' ? rule : {}
        ) as Record<string, unknown>;
        if (!rule || typeof rule !== 'object' || Object.keys(rule).some(key => !PEOPLE_DISPLAY_RULE_FIELDS.includes(key))
          || !isOptionalString(ruleDescription)) {
          throw new Error(t("Invalid people display rule at {value0}.", { value0: rulePath }));
        }
        if (!isShiftDisplayValue(displayValue)) {
          throw new Error(t("{value0} needs a nonblank, single-line display value.", { value0: rulePath }));
        }
        if (!Array.isArray(targets) || !targets.length || targets.some((target: unknown) =>
          (typeof target !== 'string' && typeof target !== 'number') || !people.has(String(target)))) {
          throw new Error(t("{value0} needs a list of known people or groups.", { value0: rulePath }));
        }
        return {
          ...(ruleDescription !== undefined ? { description: ruleDescription } : {}),
          people: targets.map(String),
          displayValue,
        };
      }),
    };
  });
}

export function mapPeopleDisplayRules<T extends ExportColumn>(
  columns: T[] | undefined,
  mapRule: (rule: ExportPeopleDisplayRule) => ExportPeopleDisplayRule | undefined,
) {
  return columns?.map(column => column.type === 'people display'
    ? {
      ...column,
      peopleDisplay: column.peopleDisplay.flatMap(rule => mapRule(rule) ?? []),
    }
    : column);
}

export function normalizeExportConfigOrder(exportConfig: ExportConfig | undefined, state: ScheduleSpecState) {
  if (!exportConfig) return exportConfig;

  const shiftTypeEntries = getOrderedEntries(state.shiftTypes);
  return {
    ...exportConfig,
    shiftDisplay: exportConfig.shiftDisplay?.map(rule => 'type' in rule ? rule : ({
      ...rule,
      shiftTypes: sortIdsByEntryOrder(rule.shiftTypes, shiftTypeEntries),
    })),
    ...(exportConfig.columns && { columns: mapPeopleDisplayRules(normalizeExportExtraColumnsOrder(exportConfig.columns, state), rule => ({
      ...rule,
      people: sortIdsByEntryOrder(rule.people, getOrderedEntries(state.people)),
    })) }),
    leadingColumns: mapPeopleDisplayRules(exportConfig.leadingColumns, rule => ({
      ...rule,
      people: sortIdsByEntryOrder(rule.people, getOrderedEntries(state.people)),
    })),
    formatting: normalizeExportFormattingOrder(exportConfig.formatting, state),
    extraColumns: normalizeExportExtraColumnsOrder(exportConfig.extraColumns, state),
    extraRows: normalizeExportExtraRowsOrder(exportConfig.extraRows, state),
  };
}

export const defaultExportEntry: ExportDefaults = { type: 'defaults' };

export function expandColumnDefaults(columns: ExportColumn[]): ExportColumn[] {
  return columns.flatMap(column => column.type === 'defaults'
    ? [...getDefaultLeadingColumns(columns), { type: 'dates' }, { type: 'default counts' }]
    : [column]);
}

/** Return the 0-based workbook columns that hold person IDs, as the backend lays them out. */
export function workbookPersonIdColumns(state: ScheduleSpecState, prettify: boolean, defaultCounts: ExportExtraColumn[] = []): number[] {
  const columns = prettify ? expandColumnDefaults(readExportColumns(state.export)) : DEFAULT_LEADING_COLUMNS;
  const historyDays = prettify
    ? state.people.items.reduce((days, person) => Math.max(days, person.history?.length ?? 0), 0)
    : 0;
  const { startDate, endDate } = state.dates.range;
  const dateCount = startDate && endDate ? Math.round((endDate.getTime() - startDate.getTime()) / 86400000) + 1 : 0;
  const ids: number[] = [];
  let index = 0;
  let afterDates = false;
  for (const column of columns.flatMap(column => column.type === 'default counts' ? defaultCounts : [column])) {
    if (column.type === 'freeze' || (column.type === 'history' && !historyDays)) continue;
    if (column.type === 'dates') {
      index += dateCount;
      afterDates = true;
    } else {
      if (afterDates && column.type === 'count') index++;
      if (column.type === 'person id') ids.push(index);
      index += column.type === 'history' && (column.displayFormat ?? DEFAULT_HISTORY_FORMAT) === 'per-day' ? historyDays : 1;
      afterDates = false;
    }
  }
  return ids;
}

export const defaultExportConfig = {
  formatting: [defaultExportEntry],
  extraColumns: [defaultExportEntry],
  extraRows: [defaultExportEntry],
} satisfies ExportConfig;

export function getEffectiveExportConfig(config: ExportConfig | undefined): ExportConfig {
  return {
    ...config,
    formatting: config?.formatting ?? defaultExportConfig.formatting,
    ...(config?.columns ? {} : { extraColumns: config?.extraColumns ?? defaultExportConfig.extraColumns }),
    extraRows: config?.extraRows ?? defaultExportConfig.extraRows,
  };
}

export function usesExportSectionDefaults(config: ExportConfig, section: keyof ExportConfig) {
  const entries = config[section];
  if (!entries) return true;
  return entries.length === 1 && 'type' in entries[0] && entries[0].type === 'defaults';
}

export function usesOnlyExportDefaults(config: ExportConfig | undefined) {
  return config && (['shiftDisplay', 'columns', 'leadingColumns', 'formatting', 'extraColumns', 'extraRows'] as const)
    .every(section => usesExportSectionDefaults(config, section));
}
