// SPDX-License-Identifier: AGPL-3.0-or-later
// This test is mostly AI generated.

import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import yaml from 'js-yaml';

export const timeoutSeconds = 30;

export async function validateWorkbook(path, exampleYaml) {
  const example = yaml.load(exampleYaml);
  const people = example.people.items.map(({ id }) => id);
  assert.equal(people.length, 87, 'The example must include 87 people');
  const shiftTypes = new Set(example.shiftTypes.items.map(({ id }) => id));
  const days = Array.from({ length: 30 }, (_, index) => index + 1);
  const staffing = example.preferences.filter(rule => rule.type === 'shift type requirement');

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  // The roster can show display values and move with the export layout.
  // Original Assignments keeps the person and shift type IDs in fixed positions.
  const sheet = workbook.getWorksheet('Original Assignments');
  assert.ok(sheet, 'The workbook must have an Original Assignments worksheet');
  assert.equal(sheet.getCell(1, 1).text, 'Person ID');
  const assignments = new Map();
  for (const [index, person] of people.entries()) {
    const row = index + 2;
    assert.equal(sheet.getCell(row, 1).text, person, `Person at row ${row}`);
    assignments.set(person, days.map(day => {
      const shift = sheet.getCell(row, day + 1).text;
      assert.ok(shift === 'OFF' || shiftTypes.has(shift), `Invalid shift for ${person} on November ${day}`);
      return shift;
    }));
  }

  // A blank row separates the assignments from Score, Status and Full dates.
  const scoreRow = people.length + 3;
  const fullDatesRow = scoreRow + 2;
  assert.equal(sheet.getCell(fullDatesRow, 1).text, 'Full dates');
  for (const day of days) {
    assert.equal(sheet.getCell(1, day + 1).text, String(day), 'November day header');
    assert.equal(sheet.getCell(fullDatesRow, day + 1).text, `2025-11-${String(day).padStart(2, '0')}`, 'Full date');

    for (const rule of staffing) {
      const applies = rule.date.includes('ALL') || example.dates.groups.some(group => (
        rule.date.includes(group.id) && group.members.includes(String(day).padStart(2, '0'))
      ));
      if (!applies) continue;
      const [shift] = rule.shiftType;
      const assigned = people.filter(person => assignments.get(person)[day - 1] === shift);
      const qualified = example.people.groups.find(group => group.id === rule.qualifiedPeople[0]).members;
      const minimum = rule.requiredNumPeople;
      const maximum = rule.preferredNumPeople ?? minimum;
      assert.ok(assigned.length >= minimum && assigned.length <= maximum,
        `November ${day} ${shift}: expected ${minimum}–${maximum} people, got ${assigned.length}`);
      assert.ok(assigned.every(person => qualified.includes(person)),
        `November ${day} ${shift}: found an unqualified assignment`);
    }
  }

  const score = sheet.getCell(scoreRow, 2).value;
  const status = sheet.getCell(scoreRow + 1, 2).text;
  assert.equal(sheet.getCell(scoreRow, 1).text, 'Score');
  assert.equal(sheet.getCell(scoreRow + 1, 1).text, 'Status');
  assert.ok(Number.isFinite(score), 'The schedule must have a numeric score');
  assert.match(status, /^(FEASIBLE|OPTIMAL)$/i, 'The solver must report a feasible schedule');
  return { score, status };
}
