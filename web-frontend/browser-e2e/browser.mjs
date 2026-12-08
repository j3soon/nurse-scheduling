// SPDX-License-Identifier: AGPL-3.0-or-later
// This test is mostly AI generated.

import { chromium, expect } from '@playwright/test';
import { validateWorkbook } from './ward.mjs';

export const resultTimeout = 300_000;
const exampleName = 'large-ward-with-87-people-2025-11.yaml';
const stableExample = 'https://raw.githubusercontent.com/j3soon/nurse-scheduling/'
  + `79d8e253d386e36ad6c30fbde173817dd23d0d43/core/tests/testcases/real/${exampleName}`;

async function fetchExample(page, url) {
  const response = await page.request.get(url);
  await expect(response).toBeOK();
  return response.body();
}

async function loadExample(page) {
  await page.goto('/');
  // The build label is resolved by the client after Home can handle clicks.
  const buildSelector = page.getByRole('button', { name: /^Build:/ });
  await expect(buildSelector.filter({ hasNotText: 'loading...' })).toBeVisible();
  const picker = page.getByRole('button', { name: 'Choose new Schedule Spec type' });
  // The stable v0.2.0 frontend predates the example picker.
  const legacyButton = page.getByRole('button', { name: 'New Schedule', exact: true });
  await expect(picker.or(legacyButton)).toBeVisible();
  if (await picker.isVisible()) {
    await picker.click();
    await page.getByRole('button', { name: /87-person example/ }).click();
    const load = page.getByRole('button', { name: 'Load example', exact: true });
    await load.click();
    await expect(page.getByRole('heading', { name: 'Confirm Reset' })).toBeHidden();
    return fetchExample(page, `/examples/${exampleName}`);
  }

  const example = await fetchExample(page, stableExample);
  // Reach Save and Load through the initialized app before using its file input.
  await page.getByRole('button', { name: /^\d+\. Save and Load$/ }).click();
  await expect(page.getByRole('heading', { name: 'Save and Load', exact: true })).toBeVisible();
  const handleDialog = dialog => dialog.accept();
  page.on('dialog', handleDialog);
  try {
    const [dialog] = await Promise.all([
      page.waitForEvent('dialog', { predicate: item => item.type() === 'alert' }),
      page.locator('input[type=file]').setInputFiles({
        name: exampleName, mimeType: 'application/x-yaml', buffer: example,
      }),
    ]);
    expect(dialog.message()).toBe('YAML file loaded successfully!');
    await expect(page.locator('pre')).toContainText('P87');
  } finally {
    page.off('dialog', handleDialog);
  }
  return example;
}

export async function runBrowserCheck(check) {
  const url = new URL(process.argv[2] ?? '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Pass an HTTP(S) frontend URL without embedded credentials.');
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL: url.origin, locale: 'en-US' });
    page.setDefaultTimeout(25_000);
    const example = (await loadExample(page)).toString('utf8');
    console.log('Loaded the 87-person example');
    const started = Date.now();
    const download = await check(page);
    const { score, status } = await validateWorkbook(await download.path(), example);
    console.log(`Schedule passed: ${status}, score ${score}, ${Math.round((Date.now() - started) / 1000)}s elapsed`);
  } finally {
    await browser.close();
  }
}
