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

// Reject the style rules that the backend rejects, so an imported Export Layout can be optimized.
// The checks copy the style rule validators in core/nurse_scheduling/models.py.
// core/tests/export_import_cases.yaml keeps the two copies in agreement.

import type { Translator } from '@/i18n/messages';

const BASE_FIELDS = ['type', 'description', 'backgroundColor', 'bottomBorderColor', 'rightBorderColor', 'fontColor', 'bold', 'underline'];
const COUNT_TARGET_FIELDS = [...BASE_FIELDS, 'matchHeader', 'when', 'borderColor', 'alert'];
const FIELDS_BY_TYPE: Record<string, string[]> = {
  cell: [...BASE_FIELDS, 'people', 'dates', 'shiftTypes', 'displayValues', 'when', 'borderColor', 'patternColor', 'alert'],
  row: [...COUNT_TARGET_FIELDS, 'people'],
  'people header': [...COUNT_TARGET_FIELDS, 'people'],
  history: [...COUNT_TARGET_FIELDS, 'people'],
  column: [...COUNT_TARGET_FIELDS, 'dates'],
  'date header': [...COUNT_TARGET_FIELDS, 'dates'],
  'history header': BASE_FIELDS,
};
const COUNT_CONDITION_FIELDS = ['type', 'labels', 'compare', 'compareTo', 'reduction'];
const COLOR_FIELDS = ['bottomBorderColor', 'rightBorderColor', 'fontColor', 'borderColor', 'patternColor'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const isColor = (value: unknown) => typeof value === 'string' && COLOR.test(value);
// Pydantic reads these words in any case as booleans, so the backend accepts them. Python's YAML
// parser also reads unquoted yes and no as booleans, while js-yaml keeps them as text.
const BOOLEAN_TEXT = new Map(Object.entries({
  0: false, off: false, f: false, false: false, n: false, no: false,
  1: true, on: true, t: true, true: true, y: true, yes: true,
}));
const readBoolean = (value: unknown) => typeof value === 'boolean' ? value
  : value === 0 || value === 1 ? value === 1
    : typeof value === 'string' ? BOOLEAN_TEXT.get(value.toLowerCase()) : undefined;

type Rule = Record<string, unknown>;
type RequestCondition = { presence?: string; matchShift?: string; status?: string; weightRange?: number[] };

const fail = (message: string): never => {
  throw new Error(message);
};

function validateFields(rule: Rule, path: string, t: Translator): void {
  const type = String(rule.type);
  const fields = FIELDS_BY_TYPE[type]
    ?? fail(t("{path} must be one of {values}.", { path: `${path}.type`, values: [...Object.keys(FIELDS_BY_TYPE), 'defaults'].join(', ') }));
  const unknownField = Object.keys(rule).find(field => !fields.includes(field));
  if (unknownField) fail(t("{path} has an unknown field {field}.", { path, field: unknownField }));
  if (rule.description !== undefined && typeof rule.description !== 'string') {
    fail(t("{path} must be text.", { path: `${path}.description` }));
  }
  // Store the boolean that the backend reads, so the editor shows the same format.
  for (const field of ['bold', 'underline', 'alert']) {
    if (rule[field] === undefined) continue;
    rule[field] = readBoolean(rule[field]) ?? fail(t("{path} must be true or false.", { path: `${path}.${field}` }));
  }
  if (rule.backgroundColor !== undefined && rule.backgroundColor !== 'none' && !isColor(rule.backgroundColor)) {
    fail(t("{path} must be a color such as #2563eb, or none.", { path: `${path}.backgroundColor` }));
  }
  for (const field of COLOR_FIELDS) {
    if (rule[field] !== undefined && !isColor(rule[field])) {
      fail(t("{path} must be a color such as #2563eb.", { path: `${path}.${field}` }));
    }
  }
}

// Mirror ExportCountTargetFormattingRule.validate_target.
function validateCountTarget(rule: Rule, path: string, t: Translator): void {
  const selector = rule.type === 'column' || rule.type === 'date header' ? 'dates' : 'people';
  if (rule.matchHeader === undefined) {
    if (rule[selector] === undefined) fail(t("{path} needs {field} or matchHeader.", { path, field: selector }));
    // The backend rejects any when or alert value here, even an empty list or false.
    if (rule.when !== undefined || rule.borderColor || rule.alert !== undefined) {
      fail(t("{path} needs matchHeader for a count condition, a border color or an alert.", { path }));
    }
    return;
  }
  const conditions = Array.isArray(rule.when) ? rule.when as Rule[] : [];
  for (const [index, condition] of conditions.entries()) {
    const unknownField = Object.keys(condition).find(field => !COUNT_CONDITION_FIELDS.includes(field));
    if (unknownField) fail(t("{path} has an unknown field {field}.", { path: `${path}.when[${index}]`, field: unknownField }));
  }
  if (rule.backgroundColor === 'none') fail(t("{path} cannot remove a fill in a count style.", { path }));
  if (!(rule.borderColor || rule.backgroundColor || rule.fontColor || rule.bold !== undefined || rule.underline !== undefined
    || rule.rightBorderColor || rule.bottomBorderColor || rule.alert)) {
    fail(t("{path} needs a format or an alert.", { path }));
  }
}

// Mirror ExportCellFormattingRule.validate_cell_target.
function validateCell(rule: Rule, path: string, t: Translator): void {
  if (rule.people === undefined || rule.dates === undefined) fail(t("{path} needs people and dates.", { path }));
  const when = Array.isArray(rule.when) ? rule.when as RequestCondition[] : undefined;
  const present = when?.filter(condition => (condition.presence ?? 'present') === 'present') ?? [];
  const trigger = present[0];
  if (when) {
    if (present.length !== 1) fail(t("{path} needs exactly one present shift request condition.", { path }));
    if (trigger.matchShift !== undefined) fail(t("{path} can use matchShift only on an absent condition.", { path }));
    if (when.length > 1 && (trigger.status !== 'unmet' || trigger.weightRange?.length !== 2 || trigger.weightRange[1] >= 0
      || when.some(condition => condition.presence === 'absent' && condition.matchShift !== 'assigned'))) {
      fail(t("{path} needs an unmet avoid request before an absent condition, and matchShift: assigned on each absent condition.", { path }));
    }
  }
  if ((rule.shiftTypes === undefined) === (rule.displayValues === undefined)) {
    fail(t("{value0} needs either shift types or a list of single-line display values.", { value0: path }));
  }
  const status = trigger?.status;
  if (rule.backgroundColor === 'none' && (rule.displayValues !== undefined || status !== undefined)) {
    fail(t("{path} can remove a fill only in a fixed style.", { path }));
  }
  if (rule.displayValues !== undefined && (when || rule.bottomBorderColor || rule.rightBorderColor
    || !(rule.backgroundColor || rule.fontColor || rule.bold !== undefined || rule.underline !== undefined))) {
    fail(t("{path} with display values supports only a background color, a font color, bold and underline, and needs one of them.", { path }));
  }
  if (rule.borderColor && !when) fail(t("{path} needs a shift request condition for a border color.", { path }));
  if (rule.patternColor && status === undefined) fail(t("{path} needs a shift request status for a pattern color.", { path }));
  if (rule.alert && status !== 'unmet') fail(t("{path} needs the shift request status unmet for an alert.", { path }));
  if (status !== undefined && (rule.bottomBorderColor || rule.rightBorderColor
    || !(rule.backgroundColor || rule.fontColor || rule.bold !== undefined || rule.underline !== undefined
      || rule.borderColor || rule.patternColor || rule.alert))) {
    fail(t("{path} with a shift request status supports only a background color, a font color, bold, underline, a border color, a pattern color and an alert, and needs one of them.", { path }));
  }
}

export function validateFormattingRuleForImport(rule: Rule, path: string, t: Translator): void {
  if (rule.type === 'defaults') return;
  validateFields(rule, path, t);
  if (rule.type === 'cell') validateCell(rule, path, t);
  else if (rule.type !== 'history header') validateCountTarget(rule, path, t);
}
