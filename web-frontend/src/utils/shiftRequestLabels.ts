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

// The backend uses the same rule. The cell editor edits labels as a
// comma-separated list, so a label has no comma and no surrounding whitespace.
const LABEL_PATTERN = /^[^,\s](?:[^,\r\n]*[^,\s])?$/;

// Shift counts and staffing requirements accept repeated labels, as the backend does.
export function isLabelList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(label => typeof label === 'string' && LABEL_PATTERN.test(label));
}

export function isShiftRequestLabelList(value: unknown): value is string[] {
  return isLabelList(value) && new Set(value).size === value.length;
}

export function parseShiftRequestLabels(text: string): string[] {
  return [...new Set(text.split(',').map(label => label.trim()).filter(Boolean))];
}

export function formatShiftRequestLabels(labels: readonly string[] | undefined): string {
  return (labels ?? []).join(', ');
}

// Requests with the same labels in any order can share one entry.
export function shiftRequestLabelKey(labels: readonly string[] | undefined): string {
  return JSON.stringify([...(labels ?? [])].sort());
}
