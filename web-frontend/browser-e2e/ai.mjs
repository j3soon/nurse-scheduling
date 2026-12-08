// SPDX-License-Identifier: AGPL-3.0-or-later
// This test is mostly AI generated.

import { expect } from '@playwright/test';
import { resultTimeout, runBrowserCheck } from './browser.mjs';
import { timeoutSeconds } from './ward.mjs';

const token = process.env.AI_BROWSER_TOKEN?.trim();
if (!token) throw new Error('Set AI_BROWSER_TOKEN to the frontend AI Assistant token.');

await runBrowserCheck(async page => {
  await page.goto('/ai-assistant');
  const composer = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  try {
    await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
    await page.getByRole('textbox', { name: 'Token for AI Assistant' }).fill(token);
    await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
    await expect(composer).toBeEnabled({ timeout: 45_000 });
  } catch {
    // Browser action diagnostics can include the value passed to fill().
    throw new Error('The AI Assistant token could not be saved or the composer is unavailable.');
  }

  const prompt = `optimize ${timeoutSeconds}s for me`;
  await composer.fill(prompt);
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const messages = page.getByRole('region', { name: 'Chat messages' });
  const downloadControl = page.getByRole('button', { name: 'Download schedule', exact: true });
  const result = messages.locator('article').filter({ has: downloadControl });
  const downloadButton = result.getByRole('button', { name: 'Download schedule', exact: true });
  await expect(downloadButton).toBeVisible({ timeout: resultTimeout });
  const timeout = result.locator('.optimizer-detail').filter({ hasText: 'Solver timeout:' });
  await expect(timeout.locator('dd')).toHaveText(`${timeoutSeconds}s`);
  console.log(`AI Assistant completed optimization with the ${timeoutSeconds}s solver limit`);

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    downloadButton.click(),
  ]);
  return download;
});
