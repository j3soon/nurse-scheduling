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

import type { ExportConfig, ExportExtraColumn, ExportExtraRow } from '@/types/scheduling';
import { getShiftDisplayValues } from '@/hooks/schedulingExportConfig';
import type { ScheduleSpecState } from '@/hooks/scheduleSpecState';

type Count = ExportExtraColumn | ExportExtraRow;
type DisplayMapping = ReturnType<typeof getShiftDisplayValues>;

export function getCountTargets(rule: Count, { labels, expanded }: DisplayMapping) {
  if (rule.countDisplayValues) {
    return {
      values: rule.countDisplayValues,
      weights: rule.countDisplayValueCoefficients ?? [],
      needsReview: false,
    };
  }

  const weightsByShift = new Map<string, number>();
  let needsReview = false;
  for (const selector of rule.countShiftTypes ?? []) {
    const ids = expanded.get(selector);
    if (!ids?.length) needsReview = true;
    for (const id of ids ?? []) weightsByShift.set(id, 1);
  }
  const overrides = 'countShiftTypeCoefficients' in rule ? rule.countShiftTypeCoefficients : undefined;
  const assignedOverrides = new Set<string>();
  for (const [selector, coefficient] of overrides ?? []) {
    const ids = expanded.get(selector);
    if (!ids?.length || !Number.isSafeInteger(coefficient) || coefficient < 1 ||
        ids.some(id => !weightsByShift.has(id) || assignedOverrides.has(id))) {
      needsReview = true;
      continue;
    }
    for (const id of ids) {
      assignedOverrides.add(id);
      weightsByShift.set(id, coefficient);
    }
  }

  const weightsByLabel = new Map<string, Set<number>>();
  for (const [id, label] of labels) {
    const weights = weightsByLabel.get(label) ?? new Set<number>();
    weights.add(weightsByShift.get(id) ?? 0);
    weightsByLabel.set(label, weights);
  }
  const targets = new Map<string, number>();
  for (const [id, coefficient] of weightsByShift) {
    const label = labels.get(id) ?? id;
    if (weightsByLabel.get(label)?.size === 1) {
      targets.set(label, coefficient);
    } else {
      needsReview = true;
      if (!weightsByLabel.has(id)) targets.set(id, coefficient);
    }
  }
  return {
    values: [...targets.keys()],
    weights: [...targets].filter(([, coefficient]) => coefficient !== 1),
    needsReview: needsReview || targets.size === 0,
  };
}

/** Migrate counts with a faithful display-value equivalent, including each Undo entry. */
export function migrateExportCounts(state: ScheduleSpecState): ExportConfig | undefined {
  const config = state.export;
  if (!config) return config;
  const mapping = getShiftDisplayValues(config.shiftDisplay, state.shiftTypes, config.template);
  function migrate<T extends Count>(rule: T): T {
    const count: T & { mode?: unknown } = { ...rule };
    delete count.mode;
    if (rule.countDisplayValues) return count;
    const { values, weights, needsReview } = getCountTargets(rule, mapping);
    if (needsReview) return count;
    const { countShiftTypes: _shifts, countShiftTypeCoefficients: _coefficients, ...fields } =
      count as T & { countShiftTypeCoefficients?: unknown };
    void _shifts;
    void _coefficients;
    return {
      ...fields,
      countDisplayValues: values,
      ...(weights.length ? { countDisplayValueCoefficients: weights } : {}),
    } as T;
  }
  return {
    ...config,
    ...(config.columns && { columns: config.columns.map(rule => rule.type === 'count' ? migrate(rule) : rule) }),
    extraColumns: config.extraColumns?.map(rule => rule.type === 'defaults' ? rule : migrate(rule)),
    ...(config.rows && { rows: config.rows.map(rule => rule.type === 'count' ? migrate(rule) : rule) }),
    extraRows: config.extraRows?.map(rule => rule.type === 'defaults' ? rule : migrate(rule)),
  };
}
