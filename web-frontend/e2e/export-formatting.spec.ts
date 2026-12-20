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

test('export formatting rules can be added, edited, and deleted through the page UI', async ({ page }) => {
  /*
   * Steps:
   * 1. Open export formatting and confirm there are no rules yet.
   * 2. Add a formatting rule and confirm it appears in the rules list.
   * 3. Edit the same rule and confirm the updated values replace the originals.
   * 4. Delete the rule and confirm the list is empty again.
   */
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'formatting seed',
    dates: {
      range: { startDate: '2026-05-01', endDate: '2026-05-01' },
      groups: [],
    },
    people: {
      items: [{ id: 'P1', description: 'Primary nurse', history: [] }],
      groups: [],
      history: [],
    },
    shiftTypes: {
      items: [{ id: 'D', description: 'Day' }],
      groups: [],
    },
    preferences: [{ type: 'at most one shift per day' }],
    export: { formatting: [] },
  });

  await page.goto('/export-layout');
  const styleRules = page.locator('div.bg-white').filter({
    has: page.getByRole('heading', { name: 'Style Rules', exact: true }),
  });
  await expect(page.getByRole('heading', { name: 'Export Layout' })).toBeVisible();
  await expect(page.getByText('Cells use the base workbook style when no style rule applies.')).toBeVisible();

  await page.getByRole('button', { name: 'Add Export Rule' }).click();
  await page.getByRole('main').locator('select').nth(1).selectOption('cell');
  await page.getByRole('checkbox', { name: 'P1', exact: true }).check();
  await page.getByRole('checkbox', { name: '01', exact: true }).check();
  await page.getByRole('checkbox', { name: 'D', exact: true }).check();
  await page.getByTitle('Enter background color in hex').fill('#00ff00');
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  await expect(page.getByText('Shift Types: D')).toBeVisible();
  await expect(page.getByText('Background: #00ff00')).toBeVisible();

  await styleRules.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByTitle('Enter bottom border color in hex').fill('#ff0000');
  await page.getByRole('button', { name: 'Update', exact: true }).click();

  await expect(page.getByText('Background: #00ff00')).toBeVisible();
  await expect(page.getByText('Bottom Border: #ff0000')).toBeVisible();

  await styleRules.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Cells use the base workbook style when no style rule applies.')).toBeVisible();
});

test('warns at the top of Export Layout about count styles with a missing count or label', async ({ page }) => {
  await disableModalDialogs(page);
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'count style warnings',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-07' }, groups: [] },
    people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
    preferences: [{
      type: 'shift type requirement', labels: ['day regular staffing'], shiftType: ['D'], requiredNumPeople: 1,
      date: ['ALL'], weight: -1,
    }],
    export: {
      template: 'nurse-ward-compact',
      formatting: [{ type: 'defaults' }, {
        type: 'row', matchHeader: 'Senior D', fontColor: '#dc2626',
        when: [{ type: 'shiftTypeRequirement', labels: ['day senior staffing'], compare: 'below', compareTo: 'required' }],
      }],
    },
  });

  await page.goto('/export-layout');
  const warnings = page.getByRole('region', { name: 'Count style warnings' });
  await expect(warnings).toContainText('Optimization and export stop with an error until you fix these style rules:');
  await expect(warnings).toContainText('These style rules compare each count with only some of its targets:');
  await expect(warnings.getByRole('listitem')).toHaveText([
    "Style rule for count row 'Senior D': no count row has this header.",
    "Style rule for count row 'Senior D': no shift type requirement has any of these labels: day senior staffing.",
    "Style rule for count row 'D Count' from the Nurse ward (compact) defaults: no shift type requirement has any of "
      + 'these labels: day senior staffing.',
  ]);
});
