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

// This test is mostly AI generated.

import yaml from 'js-yaml';
import { expect, test } from './test';
import { disableModalDialogs, mockOptimizeAndExport, seedScheduleSpecState } from './helpers';

test('custom rules and Defaults keep their order in saved and optimizer YAML', async ({ page }) => {
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'formatting body seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: 'Primary nurse', history: [] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
    preferences: [{ type: 'at most one shift per day' }],
  });

  await page.goto('/save-and-load');
  await expect(page.locator('pre')).not.toContainText('export:');
  await page.goto('/export-layout');
  await expect(page.getByRole('heading', { name: 'Defaults', exact: true })).toHaveCount(4);
  const columns = page.locator('div.bg-white').filter({
    has: page.getByRole('heading', { name: 'Columns', exact: true }),
  });
  await columns.getByRole('button', { name: 'Expand', exact: true }).click();
  const defaultCounts = columns.getByRole('heading', { name: 'Default Counts', exact: true });
  const defaultCountsCard = columns.locator('[draggable="true"]').filter({
    has: page.getByRole('heading', { name: 'Default Counts', exact: true }),
  });
  await defaultCountsCard.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(defaultCounts).toHaveCount(0);
  await expect(columns.getByText('Person ID', { exact: true })).toBeVisible();
  await expect(columns.getByText('Dates', { exact: true })).toBeVisible();
  await columns.getByRole('button', { name: 'Add Default Counts', exact: true }).click();
  await expect(defaultCounts).toBeVisible();
  const dates = columns.locator('[draggable="true"]').filter({ has: page.getByText('Dates', { exact: true }) });
  await dates.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('combobox', { name: 'Weekday labels' }).selectOption('zh-TW');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(dates).toContainText('繁體中文');
  const rows = page.getByRole('heading', { name: 'Rows', exact: true })
    .locator('xpath=ancestor::div[contains(@class,"bg-white")][1]');
  await rows.getByRole('button', { name: 'Expand', exact: true }).click();
  const rowCards = rows.locator('[draggable="true"]');
  const rowCounts = rowCards.filter({ has: page.getByRole('heading', { name: 'Default Counts', exact: true }) });
  const people = rowCards.filter({ has: page.getByText('People', { exact: true }) });
  await people.scrollIntoViewIfNeeded();
  await rowCounts.scrollIntoViewIfNeeded();
  await rowCounts.dragTo(people, { sourcePosition: { x: 26, y: 12 }, targetPosition: { x: 30, y: 4 } });
  await expect(rowCards.nth(2)).toContainText('Default Counts');
  const orderedRows = [
    { type: 'header' }, { type: 'freeze' }, { type: 'default counts' }, { type: 'people' }, { type: 'alert total' },
    { type: 'optimization results' },
    { type: 'empty' }, { type: 'empty' }, { type: 'legends' },
  ];

  await page.getByRole('button', { name: 'Add Export Rule' }).click();
  await page.getByRole('main').locator('select').nth(1).selectOption('cell');
  await page.getByRole('checkbox', { name: 'P1', exact: true }).check();
  await page.getByRole('checkbox', { name: '01', exact: true }).check();
  await page.getByRole('checkbox', { name: 'D', exact: true }).check();
  await page.getByTitle('Enter background color in hex').fill('#00ff00');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const styleRules = page.locator('div.bg-white').filter({
    has: page.getByRole('heading', { name: 'Style Rules', exact: true }),
  });
  const cards = styleRules.locator('[draggable="true"]');
  const defaults = cards.first();
  const custom = cards.filter({ hasText: 'Background: #00ff00' });
  await expect(custom).toBeVisible();
  await custom.scrollIntoViewIfNeeded();
  const targetY = await custom.evaluate(card => card.getBoundingClientRect().height * 0.75);
  await defaults.dragTo(custom, { targetPosition: { x: 30, y: targetY } });
  await expect(cards.first()).toContainText('Background: #00ff00');

  await custom.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByPlaceholder('Optional note for this export rule').fill('Draft after reorder');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cards.first()).toContainText('Defaults');
  await page.getByPlaceholder('Optional note for this export rule').press('Enter');
  await expect(cards.first()).toContainText('Defaults');
  const update = page.getByRole('button', { name: 'Update', exact: true });
  await expect(update).toBeDisabled();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('The export layout changed while you were editing.');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(update).toBeEnabled();
  await update.click();

  await page.goto('/save-and-load');
  const saved = yaml.load(await page.locator('pre').innerText()) as { export: unknown };
  expect(saved.export).toEqual({
    formatting: [
      expect.objectContaining({ type: 'cell', backgroundColor: '#00ff00', description: 'Draft after reorder' }),
      { type: 'defaults' },
    ],
    columns: [
      { type: 'person id' }, { type: 'freeze' }, { type: 'history' },
      { type: 'dates', weekdayLabels: 'zh-TW' }, { type: 'empty' }, { type: 'default counts' },
    ],
    rows: orderedRows,
  });

  let submittedBody = '';
  await mockOptimizeAndExport(page, { onSubmit: body => { submittedBody = body; } });

  await page.goto('/optimize-and-export');
  await expect(page.getByText('Schedule optimized and downloaded successfully!')).toHaveCount(0);
  await page.getByRole('button', { name: 'Optimize and Download' }).click();
  await expect(page.getByText('Schedule optimized and downloaded successfully!')).toBeVisible();
  expect(submittedBody.match(/type: defaults/g)).toHaveLength(1);
  expect(submittedBody).toMatch(/rows:[\s\S]*type: default counts[\s\S]*type: people[\s\S]*type: optimization results/);
  expect(submittedBody).toContain('type: default counts');
  expect(submittedBody).toContain('weekdayLabels: zh-TW');
  expect(submittedBody).toMatch(/backgroundColor:[^\n]*00ff00[\s\S]*type: defaults/);
  expect(submittedBody).toContain('backgroundColor');
  expect(submittedBody).toContain('00ff00');
  expect(submittedBody).toContain('shiftTypes');
  expect(submittedBody).toContain('D');
});

test('compact History warns about digit-prefixed display values without blocking save', async ({ page }) => {
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'history format seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: '', history: ['D'] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }, { id: '2D', description: 'Second day shift' }], groups: [] },
    preferences: [{ type: 'at most one shift per day' }],
  });
  await page.goto('/export-layout');
  const columns = page.getByRole('heading', { name: 'Columns', exact: true }).locator('xpath=../..');
  await columns.getByRole('button', { name: 'Expand', exact: true }).click();
  const history = page.locator('[draggable="true"]').filter({ has: page.getByText('History', { exact: true }) });
  await history.getByRole('button', { name: 'Edit', exact: true }).click();
  const format = page.getByRole('combobox', { name: 'Display format' });
  await expect(format).toHaveValue('per-day');
  const warning = page.getByRole('alert').filter({ hasText: 'Compact history may be ambiguous' });
  await expect(warning).toHaveCount(0);
  await format.selectOption('compact');
  await expect(warning).toContainText('These display values start with a digit: 2D.');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(history).toContainText('Compact (count before shift)');
  await expect(warning).toBeVisible();
  await page.goto('/save-and-load');
  await expect(page.locator('pre')).toContainText('displayFormat: compact');
});
