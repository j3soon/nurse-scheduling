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
import { seedScheduleSpecState } from './helpers';

test('edits request labels in the cell editor and merges dates only within the same labels', async ({ page }) => {
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: '',
    dates: { range: { startDate: '2026-05-01', endDate: '2026-05-02' }, groups: [] },
    people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
    shiftTypes: { items: [{ id: 'D', description: 'Day shift' }], groups: [] },
    preferences: [
      { type: 'shift request', person: ['P1'], date: ['01'], shiftType: ['D'], weight: 2 },
      { type: 'shift request', person: ['P1'], date: ['02'], shiftType: ['D'], weight: 2, labels: ['vacation'] },
    ],
    export: { formatting: [] },
  });

  await page.goto('/shift-requests');
  const requests = page.getByRole('article');
  await expect(requests).toHaveCount(2);
  await expect(requests.filter({ hasText: 'Date: 02' })).toContainText('Labels:vacation');

  // Saving the cell editor keeps the labels of the request that it rewrites.
  const editor = page.getByRole('dialog', { name: 'Shift Preference Matrix' });
  await page.getByTitle('Click to update preferences for P1 on date 02', { exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'Request labels for D' })).toHaveValue('vacation');
  await editor.getByRole('button', { name: 'Save Preferences' }).click();
  await expect(requests.filter({ hasText: 'Date: 02' })).toContainText('Labels:vacation');

  // Adding the same label to the other date merges both dates into one request.
  await page.getByTitle('Click to update preferences for P1 on date 01', { exact: true }).click();
  await editor.getByRole('button', { name: 'Add label vacation to D' }).press('Enter');
  await expect(editor.getByRole('textbox', { name: 'Request labels for D' })).toHaveValue('vacation');
  await editor.getByRole('button', { name: 'Save Preferences' }).click();
  await expect(requests).toHaveCount(1);
  await expect(requests).toContainText('Date: 01, 02');

  await page.goto('/save-and-load');
  const preview = page.locator('pre');
  await expect(preview).toContainText('vacation');
  expect(yaml.load(await preview.innerText())).toMatchObject({
    preferences: [{ person: ['P1'], date: ['01', '02'], shiftType: ['D'], weight: 2, labels: ['vacation'] }],
  });
});
