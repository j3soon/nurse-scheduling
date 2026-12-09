// SPDX-License-Identifier: AGPL-3.0-or-later
// This test is mostly AI generated.

import { expect } from '@playwright/test';
import { resultTimeout, runBrowserCheck } from './browser.mjs';
import { timeoutSeconds } from './ward.mjs';

await runBrowserCheck(async page => {
  await page.goto('/optimize-and-export');
  const optimize = page.getByRole('button', { name: 'Optimize and Download', exact: true });
  await expect(optimize).toBeEnabled({ timeout: 45_000 });

  // v0.2.0 renders this input next to a label without associating it.
  const timeout = page.getByLabel('Solver Timeout', { exact: true });
  const input = await timeout.count() ? timeout : page.getByRole('spinbutton');
  await input.fill(String(timeoutSeconds));
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: resultTimeout }),
    optimize.click(),
  ]);
  return download;
});
