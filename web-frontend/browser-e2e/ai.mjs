// SPDX-License-Identifier: AGPL-3.0-or-later
// This test is mostly AI generated.

import { expect } from '@playwright/test';
import { resultTimeout, runBrowserCheck } from './browser.mjs';
import { timeoutSeconds } from './ward.mjs';

const token = process.env.E2E_AI_TOKEN?.trim();
if (!token) throw new Error('Set E2E_AI_TOKEN to the frontend AI Assistant token.');

await runBrowserCheck(async page => {
  await page.goto('/ai-assistant');
  try {
    await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
    await page.getByLabel('Token for AI Assistant', { exact: true }).fill(token);
    await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
    await expect(page.getByRole('button', { name: 'Change token for AI Assistant', exact: true })).toBeVisible();
  } catch {
    // Browser action diagnostics can include the value passed to fill().
    throw new Error('The AI Assistant token could not be saved.');
  }

  const prompt = `optimize ${timeoutSeconds}s for me`;
  const composer = page.getByRole('form', { name: 'Message composer', exact: true });
  await composer.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill(prompt);
  const send = composer.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled({ timeout: 45_000 });
  await send.click();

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
