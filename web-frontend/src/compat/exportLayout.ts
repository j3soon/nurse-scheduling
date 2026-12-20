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
  const counts = config?.extraColumns ?? [{ type: 'defaults' }];
  if (counts.length === 1 && counts[0].type === 'defaults') {
    return [{ type: 'defaults' }];
  }
  return [
    ...leadingDefaults,
    { type: 'dates' },
    ...(counts.length ? [{ type: 'empty' } as const] : []),
    ...counts.map((column): ExportColumn => column.type === 'defaults' ? { type: 'default counts' } : column),
  ];
}

export function withExportColumns(config: ExportConfig, columns: ExportColumn[]): ExportConfig {
  const next = { ...config, columns };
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
  'The app uses Defaults for any Export Layout with retired style or count rules.';

function isRetiredStyleRule(rule: unknown): boolean {
  if (!rule || typeof rule !== 'object') return false;
  const when = (rule as { when?: unknown }).when;
  return 'appendText' in rule || 'note' in rule
    || (when !== null && typeof when === 'object' && 'preference' in when);
}

/** Detect retired rules so the caller can discard the entire Export Layout. */
export function hasLegacyExportLayout(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false;
  const { formatting, columns, rows, extraColumns, extraRows } = config as Record<string, unknown>;
  return (Array.isArray(formatting) && formatting.some(isRetiredStyleRule))
    || [columns, rows, extraColumns, extraRows].some(entries => Array.isArray(entries)
      && entries.some((rule: unknown) => rule !== null && typeof rule === 'object'
        && 'type' in rule && rule.type === 'count' && ('countShiftTypes' in rule || 'countShiftTypeCoefficients' in rule)));
}
