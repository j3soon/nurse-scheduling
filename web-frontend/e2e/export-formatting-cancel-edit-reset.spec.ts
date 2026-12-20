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

import { expect, test } from './test';
import { disableModalDialogs, seedScheduleSpecState } from './helpers';

test('canceling export layout style edits restores persisted rule values on reopen', async ({ page }) => {
  /*
   * Steps:
   * 1. Confirm the original seeded formatting rule is visible.
   * 2. Open edit mode, change colors, then cancel.
   * 3. Confirm the rendered rule still shows the original persisted values.
   * 4. Reopen edit mode and confirm the form inputs reset to the persisted values.
   */
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'formatting cancel edit seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: 'Primary nurse', history: [] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
    preferences: [{ type: 'at most one shift per day' }],
    export: { formatting: [] },
  });

  await page.goto('/export-layout');
  await page.getByRole('button', { name: 'Add Export Rule' }).click();
  await page.getByRole('main').locator('select').nth(1).selectOption('cell');
  await page.getByRole('checkbox', { name: 'P1', exact: true }).check();
  await page.getByRole('checkbox', { name: '01', exact: true }).check();
  await page.getByRole('checkbox', { name: 'D', exact: true }).check();
  await page.getByTitle('Enter background color in hex').fill('#00ff00');
  await page.getByTitle('Enter bottom border color in hex').fill('#0000ff');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Background: #00ff00')).toBeVisible();
  await expect(page.getByText('Bottom Border: #0000ff')).toBeVisible();

  const styleCard = page.locator('[draggable="true"]').filter({ hasText: 'Background: #00ff00' });
  await styleCard.getByRole('button', { name: 'Edit' }).click();
  await page.getByTitle('Enter background color in hex').fill('#ff0000');
  await page.getByTitle('Enter bottom border color in hex').fill('#ffff00');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByText('Background: #00ff00')).toBeVisible();
  await expect(page.getByText('Bottom Border: #0000ff')).toBeVisible();
  await expect(page.getByText('Background: #ff0000')).toHaveCount(0);

  await styleCard.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTitle('Enter background color in hex')).toHaveValue('#00ff00');
  await expect(page.getByTitle('Enter bottom border color in hex')).toHaveValue('#0000ff');
});

test('dragging across people labels selects people and leaves rule reordering available', async ({ page }) => {
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'people display drag seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: 'First nurse' }, { id: 'P2', description: 'Second nurse' }], groups: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
    preferences: [{ type: 'at most one shift per day' }],
  });

  await page.goto('/export-layout');
  await page.getByRole('button', { name: 'Add Column', exact: true }).click();
  await page.getByRole('combobox', { name: 'Column Type' }).selectOption('people display');
  const values = page.getByRole('textbox', { name: 'Display Value' });
  await values.first().fill('First');
  await page.getByRole('button', { name: 'Add Rule', exact: true }).click();
  await values.last().fill('Second');

  const cards = page.locator('[draggable]').filter({ has: values });
  const first = cards.first();
  await first.getByRole('button', { name: 'Choose People' }).click();
  const p1 = first.getByText('P1', { exact: true });
  const p2 = first.getByText('P2', { exact: true });
  await p1.scrollIntoViewIfNeeded();
  const start = (await p1.boundingBox())!;
  const end = (await p2.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await expect(first).toHaveAttribute('draggable', 'false');
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(first.getByRole('checkbox', { name: 'P1', exact: true })).toBeChecked();
  await expect(first.getByRole('checkbox', { name: 'P2', exact: true })).toBeChecked();
  await expect(values.first()).toHaveValue('First');

  await first.getByRole('button', { name: 'Hide People' }).click();
  const second = cards.last();
  await second.scrollIntoViewIfNeeded();
  await first.scrollIntoViewIfNeeded();
  await second.dragTo(first, { sourcePosition: { x: 5, y: 5 }, targetPosition: { x: 5, y: 5 } });
  await expect(values.first()).toHaveValue('Second');
  await expect(values.last()).toHaveValue('First');
});
