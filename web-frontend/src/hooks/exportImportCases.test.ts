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

// This file is mostly AI generated.

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { act, renderHook } from '@testing-library/react';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { ScheduleSpecProvider, useScheduleSpec } from '@/hooks/useScheduleSpec';

interface ImportCase {
  name: string;
  accepted: boolean;
  export: Record<string, unknown>;
}

// The backend test core/tests/test_export_import_cases.py reads the same cases.
const { baseScheduleSpec, baseExport, cases } = yaml.load(
  readFileSync(resolve('../core/tests/export_import_cases.yaml'), 'utf8'),
) as { baseScheduleSpec: Record<string, unknown>; baseExport: Record<string, unknown>; cases: ImportCase[] };

const scheduleSpec = (testCase: ImportCase) => structuredClone({
  ...baseScheduleSpec, export: { ...baseExport, ...testCase.export },
});

// An accepted case uses null only where the backend reads it as an omitted field.
const withoutNullFields = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutNullFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null)
    .map(([key, field]) => [key, withoutNullFields(field)]));
};

describe('browser import of Export Layouts', () => {
  it.each(cases.filter(testCase => testCase.accepted))('loads $name with the same meaning', (testCase) => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml(scheduleSpec(testCase)));
    expect(result.current.exportData).toEqual(withoutNullFields(scheduleSpec(testCase).export));
  });

  it.each(cases.filter(testCase => !testCase.accepted))('rejects $name', (testCase) => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    // A TypeError means that a later step crashed on the input instead of rejecting it with a message.
    expect(() => result.current.loadFromYaml(scheduleSpec(testCase))).toThrow(
      expect.not.objectContaining({ name: 'TypeError' }),
    );
  });
});
