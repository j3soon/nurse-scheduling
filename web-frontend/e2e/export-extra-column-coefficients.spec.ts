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

test('a fresh layout exposes individual cards only after expanding Defaults', async ({ page }) => {
  await page.goto('/export-layout');
  for (const [title, firstLabel, blocks] of [['Columns', 'Person ID', 6], ['Rows', 'Header', 8]] as const) {
    const section = page.getByRole('heading', { name: title, exact: true }).locator('xpath=../..');
    const cards = section.locator('[draggable]');
    const defaults = section.getByRole('heading', { name: 'Defaults', exact: true });
    const show = section.getByRole('button', { name: `Show Entries (${blocks})`, exact: true });
    const reset = section.getByRole('button', { name: `Reset ${title}`, exact: true });
    await expect(cards).toHaveCount(1);
    await expect(defaults).toBeVisible();
    await expect(reset).toHaveCount(0);
    await show.click();
    await expect(section.getByText(firstLabel, { exact: true })).toBeVisible();
    await expect(cards).toHaveCount(1);
    await expect(reset).toHaveCount(0);
    await section.getByRole('button', { name: 'Expand', exact: true }).click();
    await expect(defaults).toHaveCount(0);
    await expect(cards).toHaveCount(blocks);
    await expect(section.getByRole('heading', { name: 'Default Counts', exact: true })).toBeVisible();
    const [entry, spacer] = title === 'Columns' ? ['Column', 'Empty Column'] : ['Row', 'Empty Row'];
    await section.getByRole('button', { name: `Add ${entry}`, exact: true }).click();
    await page.getByRole('combobox', { name: `${entry} Type` }).selectOption('empty');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(cards).toHaveCount(blocks + 1);
    await expect(cards.last()).toContainText(spacer);
    await cards.last().getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(cards).toHaveCount(blocks);
    await reset.click();
    await expect(cards).toHaveCount(1);
    await expect(defaults).toBeVisible();
    await expect(reset).toHaveCount(0);
  }
});

test('extra column coefficients persist through Save and Load YAML and page navigation', async ({ page }) => {
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'coefficient persistence seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: 'Primary nurse', history: [] }], groups: [], history: [] },
    shiftTypes: {
      items: [{ id: 'D', description: 'Day' }, { id: 'N', description: 'Night' }],
      groups: [],
    },
    preferences: [{ type: 'at most one shift per day' }],
  });

  await page.goto('/export-layout');
  await page.getByRole('button', { name: 'Add Export Rule' }).click();
  await page.getByRole('main').locator('select').first().selectOption('column');
  await page.getByPlaceholder('OFF (Weekend)').fill('Weighted shifts');
  const choices = page.getByRole('group', { name: 'Available display values' });
  await choices.getByRole('button', { name: 'D', exact: true }).click();
  await choices.getByRole('button', { name: 'N', exact: true }).click();
  await choices.getByRole('button', { name: 'Blank', exact: true }).click();
  const weights = page.getByRole('group', { name: 'Count weights' });
  const dayWeight = weights.getByRole('spinbutton', { name: 'D', exact: true });
  const nightWeight = weights.getByRole('spinbutton', { name: 'N', exact: true });
  const blankWeight = weights.getByRole('spinbutton', { name: 'Blank cell', exact: true });
  expect((await nightWeight.boundingBox())!.y).toBe((await dayWeight.boundingBox())!.y);
  expect((await blankWeight.boundingBox())!.y).toBe((await dayWeight.boundingBox())!.y);
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 800 });
  expect((await nightWeight.boundingBox())!.y).toBe((await dayWeight.boundingBox())!.y);
  expect((await blankWeight.boundingBox())!.y).toBeGreaterThan((await dayWeight.boundingBox())!.y);
  await page.setViewportSize(desktop);
  await nightWeight.fill('3');
  await page.getByRole('checkbox', { name: '01', exact: true }).check();
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  await page.goto('/save-and-load');
  const yamlPreview = page.locator('pre');
  await expect(yamlPreview).toContainText('columns:');
  await expect(yamlPreview).not.toContainText('extraColumns:');
  await expect(yamlPreview).toContainText('header: Weighted shifts');
  await expect(yamlPreview).toContainText('countDisplayValueCoefficients');
  await expect(yamlPreview).toContainText('[N, 3]');

  await page.goto('/export-layout');
  await page.reload();
  const extraColumnCard = page.getByText('Header: Weighted shifts').locator(
    'xpath=ancestor::div[contains(@class, "px-4 py-2")][1]'
  );
  await extraColumnCard.getByRole('button', { name: 'Edit' }).click();
  await expect(dayWeight).toHaveValue('');
  await expect(nightWeight).toHaveValue('3');
  await expect(choices.getByRole('button', { name: 'Blank', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  const resetButtons = page.getByRole('button', { name: /^Reset / });
  await expect(resetButtons).toHaveCount(1);
  await page.getByRole('button', { name: 'Reset Columns', exact: true }).click();
  await expect(resetButtons).toHaveCount(0);
});

test('a legacy count with no distinct display value keeps its shift selector on edit', async ({ page }) => {
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'legacy count seed',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
    people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }, { id: 'D2', description: 'Second day shift' }], groups: [] },
    preferences: [{ type: 'at most one shift per day' }],
    export: {
      shiftDisplay: [{ shiftTypes: ['D2'], displayValue: 'D' }],
      extraColumns: [{ type: 'count', header: 'Day count', countShiftTypes: ['D'], countDates: ['2026-05-01'] }],
    },
  });

  await page.goto('/export-layout');
  await expect(page.getByRole('alert').filter({ hasText: 'Day count needs review' })).toBeVisible();
  const count = page.locator('[draggable="true"]').filter({ hasText: 'Header: Day count' });
  await count.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Display Values *' })).toHaveValue('');
  await page.getByPlaceholder('Optional note for this export rule').fill('Review day count');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(count).toContainText('Review day count');

  await page.goto('/save-and-load');
  const yamlPreview = page.locator('pre');
  await expect(yamlPreview).toContainText('description: Review day count');
  await expect(yamlPreview).toContainText('countShiftTypes:');
  await expect(yamlPreview).not.toContainText('countDisplayValues:');
});
