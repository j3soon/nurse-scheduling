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

import type { ExportColumn, ExportConfig, ExportLeadingColumn, ExportRow } from '@/types/scheduling';

export const DEFAULT_LEADING_COLUMNS: ExportLeadingColumn[] = [
  { type: 'person id' }, { type: 'freeze' }, { type: 'history' },
];

export function getDefaultLeadingColumns(
  columns: readonly ExportColumn[] | undefined, defaults: readonly ExportLeadingColumn[] = DEFAULT_LEADING_COLUMNS,
) {
  const hasExplicitFreeze = columns?.some(column => column.type === 'freeze');
  return defaults.filter(column => !hasExplicitFreeze || column.type !== 'freeze');
}

/** Read old layouts in order without expanding the dynamic count defaults. */
export function readExportColumns(
  config: ExportConfig | undefined, leadingDefaults: readonly ExportLeadingColumn[] = DEFAULT_LEADING_COLUMNS,
): ExportColumn[] {
  if (config?.columns) return config.columns;
  const leading = config?.leadingColumns ?? [{ type: 'defaults' }];
  const counts = config?.extraColumns ?? [{ type: 'defaults' }];
  if (leading.length === 1 && leading[0].type === 'defaults' && counts.length === 1 && counts[0].type === 'defaults') {
    return [{ type: 'defaults' }];
  }
  return [
    ...leading.flatMap(column => column.type === 'defaults' ? getDefaultLeadingColumns(leading, leadingDefaults) : [column]),
    { type: 'dates' },
    ...(counts.length ? [{ type: 'empty' } as const] : []),
    ...counts.map((column): ExportColumn => column.type === 'defaults' ? { type: 'default counts' } : column),
  ];
}

export function withExportColumns(config: ExportConfig, columns: ExportColumn[]): ExportConfig {
  const next = { ...config, columns };
  delete next.leadingColumns;
  delete next.extraColumns;
  return next;
}

/** Read legacy count rows in their original position after Score and Status. */
export function readExportRows(config: ExportConfig | undefined): ExportRow[] {
  if (config?.rows) return config.rows;
  if (!config?.extraRows || (config.extraRows.length === 1 && config.extraRows[0].type === 'defaults')) {
    return [{ type: 'defaults' }];
  }
  return [
    { type: 'header' },
    { type: 'freeze' },
    { type: 'people' },
    { type: 'optimization results' },
    ...(config.extraRows.length ? [{ type: 'empty' } as const] : []),
    ...config.extraRows.map((row): ExportRow => row.type === 'defaults' ? { type: 'default counts' } : row),
    { type: 'empty' },
    { type: 'legends' },
  ];
}

export function withExportRows(config: ExportConfig, rows: ExportRow[]): ExportConfig {
  const next = { ...config, rows };
  delete next.extraRows;
  return next;
}

export const LEGACY_EXPORT_LAYOUT_WARNING =
  'The app updates retired request annotations. Layouts with the old Shift Request condition reset to the selected template defaults.';

function isRetiredRequestAnnotation(rule: unknown): boolean {
  if (!rule || typeof rule !== 'object') return false;
  const when = (rule as { when?: unknown }).when;
  return 'appendText' in rule || (when !== null && typeof when === 'object' && 'preference' in when);
}

function hasRetiredRequestCondition(rule: unknown): boolean {
  if (!rule || typeof rule !== 'object') return false;
  const when = (rule as { when?: unknown }).when;
  return Boolean(when && typeof when === 'object' && 'shiftRequest' in when);
}

/** Detect request styles that the workbook no longer supports. */
export function hasLegacyExportLayout(config: unknown): boolean {
  const formatting = (config as { formatting?: unknown } | null | undefined)?.formatting;
  return Array.isArray(formatting) && formatting.some(rule => isRetiredRequestAnnotation(rule) || hasRetiredRequestCondition(rule));
}

/** Remove the Excel note of each rule, because workbooks no longer contain notes. */
function dropExportNotes<T>(config: T): T {
  const formatting = (config as { formatting?: unknown } | null | undefined)?.formatting;
  if (!Array.isArray(formatting) || !formatting.some(rule => rule && typeof rule === 'object' && 'note' in rule)) {
    return config;
  }
  return {
    ...config,
    formatting: formatting.map((rule: unknown) => {
      if (!rule || typeof rule !== 'object' || !('note' in rule)) return rule;
      const { note: _note, ...rest } = rule as Record<string, unknown>;
      void _note;
      return rest;
    }),
  };
}

/** Keep supported layout entries and put Defaults in the place of retired annotations. */
export function migrateLegacyExportLayout<T>(config: T): T {
  const formatting = (config as { formatting?: unknown } | null | undefined)?.formatting;
  if (Array.isArray(formatting) && formatting.some(hasRetiredRequestCondition)) {
    const template = (config as { template?: unknown }).template;
    // Missing layout entries expand to the selected template's defaults.
    return (template === undefined ? {} : { template }) as T;
  }
  if (!Array.isArray(formatting) || !formatting.some(isRetiredRequestAnnotation)) {
    return dropExportNotes(config);
  }
  let hasDefaults = formatting.some((rule: unknown) => (rule as { type?: string } | null)?.type === 'defaults');
  const entries = formatting.flatMap((rule: unknown) => {
    if (!isRetiredRequestAnnotation(rule)) return [rule];
    if (hasDefaults) return [];
    hasDefaults = true;
    return [{ type: 'defaults' }];
  });
  return dropExportNotes({ ...config, formatting: entries });
}
