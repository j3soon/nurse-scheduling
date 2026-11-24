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

import { expect, test as base, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import reference from '../../core/tests/ai_fixtures/chat-export-archive.json';

const archiveBytes = Buffer.from(reference.zip_base64, 'base64');
interface ExportBackend {
  endpoint: string;
  requests: string[];
  saved: boolean;
  preparationDelay: number;
  error: 'POST' | 'GET' | null;
}

const test = base.extend<{ backend: ExportBackend }>({
  backend: async ({ baseURL }, runTest) => {
    const backend: ExportBackend = { endpoint: '', requests: [], saved: true, preparationDelay: 0, error: null };
    // Native Chromium downloads bypass route interception. Serve real bytes over HTTP.
    const server = createServer((request, response) => {
      request.resume();
      response.setHeader('Access-Control-Allow-Origin', new URL(baseURL!).origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Last-Event-ID');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (request.method === 'OPTIONS') {
        response.writeHead(204).end();
        return;
      }
      const path = new URL(request.url!, 'http://127.0.0.1').pathname;
      let body: unknown;
      if (path.endsWith('/capabilities')) {
        body = {
          app_version: 'v0.4.3', saved_chat_export: backend.saved,
          session_retention_seconds: 3600, auth: { required: false, scheme: 'bearer' },
          file_attachments: { enabled: true, retained: true, max_files: 8, max_bytes_per_file: 5000000, max_bytes_per_session: 200000000 },
        };
      } else if (path.endsWith('/export')) {
        backend.requests.push(request.method!);
        if (backend.error === request.method) {
          response.statusCode = 503;
          body = { detail: 'Saved history is temporarily unavailable.' };
        } else if (request.method === 'POST') body = { download_token: null, download_id: 'a'.repeat(32) };
        else {
          response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="complete-chat.zip"' }).end(archiveBytes);
          return;
        }
      } else if (path.endsWith('/v1/sessions')) {
        response.statusCode = 201;
        body = { id: 'export-session' };
      } else if (path.endsWith('/uploads')) body = [];
      else if (path.endsWith('/events')) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' }).end([
          'id: 1\nevent: run_start\ndata: {"run_id":"export-run","trigger":"user"}\n\n',
          'id: 2\nevent: delta\ndata: {"run_id":"export-run","text":"The server has the complete chat archive."}\n\n',
          'id: 3\nevent: done\ndata: {"run_id":"export-run"}\n\n',
        ].join(''));
        return;
      } else if (path.endsWith('/messages')) {
        response.statusCode = 202;
        body = { run_id: 'export-run' };
      } else body = { expires_in_seconds: 3600 };
      response.setHeader('Content-Type', 'application/json');
      if (request.method === 'POST' && path.endsWith('/export') && backend.preparationDelay) {
        setTimeout(() => response.end(JSON.stringify(body)), backend.preparationDelay);
      } else response.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    backend.endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai`;
    try {
      await runTest(backend);
    } finally {
      const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await closed;
    }
  },
});
test.use({ timezoneId: 'Pacific/Honolulu', locale: 'zh-TW' });

async function openChat(page: Page, backend: ExportBackend, options: { saved?: boolean; error?: 'POST' | 'GET' } = {}) {
  backend.saved = options.saved ?? true;
  backend.error = options.error ?? null;
  await page.addInitScript(endpoint => localStorage.setItem('nurse-scheduling-ai-server', endpoint), backend.endpoint);
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: '詢問目前的排班設定' }).fill('Export the saved chat.');
  await page.getByRole('button', { name: '傳送', exact: true }).click();
  await expect(page.getByText('The server has the complete chat archive.')).toBeVisible();
  return backend.requests;
}

test('one Export Chat control downloads the server ZIP without changing its bytes', async ({ page, backend }) => {
  const requests = await openChat(page, backend);
  await page.getByRole('checkbox', { name: '顯示此輪詳細資料' }).uncheck();
  await page.getByRole('checkbox', { name: '顯示模型', exact: true }).uncheck();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  const delivered = await download;
  expect(delivered.url()).toBe(`${backend.endpoint}/v1/sessions/export-session/export?download=${"a".repeat(32)}`);
  expect(delivered.suggestedFilename()).toBe('complete-chat.zip');
  expect((await readFile((await delivered.path())!)).equals(archiveBytes)).toBe(true);
  expect(requests).toEqual(['POST', 'GET']);
  expect(page.context().pages()).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'HTML', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Markdown', exact: true })).toHaveCount(0);
});

test('an export preparation failure keeps the chat available for retry', async ({ page, backend }) => {
  await openChat(page, backend, { error: 'POST' });
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  await expect(page.getByText('Saved history is temporarily unavailable.')).toBeVisible();
  await expect(page.getByText('The server has the complete chat archive.')).toBeVisible();
  await expect(page.getByRole('button', { name: '匯出對話', exact: true })).toBeEnabled();
  expect(page.context().pages()).toHaveLength(1);
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('a native export GET failure appears inline and leaves the chat available', async ({ page, backend }) => {
  const requests = await openChat(page, backend, { error: 'GET' });
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  await expect(page.getByText('無法開始下載對話。請再次嘗試「匯出對話」。')).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  expect(requests).toEqual(['POST', 'GET']);
  await expect(page.getByText('The server has the complete chat archive.')).toBeVisible();
  await expect(page.getByRole('button', { name: '匯出對話', exact: true })).toBeEnabled();
});

test('delayed preparation downloads without a popup and a failed request can be retried', async ({ page, backend }) => {
  await openChat(page, backend);
  backend.error = 'GET';
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  await expect(page.getByText('無法開始下載對話。請再次嘗試「匯出對話」。')).toBeVisible();
  backend.error = null;
  // Exceed the transient user activation window used by popup-gated APIs.
  backend.preparationDelay = 6000;
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  await expect(page.getByRole('button', { name: '正在準備匯出…' })).toBeDisabled();
  const delivered = await download;
  expect((await readFile((await delivered.path())!)).equals(archiveBytes)).toBe(true);
  expect(page.context().pages()).toHaveLength(1);
  await expect(page.getByText('無法開始下載對話。請再次嘗試「匯出對話」。')).toHaveCount(0);
  await expect(page.getByText('The server has the complete chat archive.')).toBeVisible();
});

test('export status and retry controls fit on a phone', async ({ page, backend }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openChat(page, backend);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '匯出對話', exact: true }).click();
  await download;
  await expect(page.getByText('已請求下載對話。請查看瀏覽器的下載項目。')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '../artifacts/chat-export-phone.png' });
});

test('export is unavailable when the server does not retain saved history', async ({ page, backend }) => {
  const requests = await openChat(page, backend, { saved: false });
  await expect(page.getByRole('button', { name: '匯出對話', exact: true })).toBeDisabled();
  expect(requests).toEqual([]);
});

test('bundled Python HTML remains readable at desktop and phone widths', async ({ page }) => {
  await page.setContent(reference.html);
  await expect(page.locator('script')).toHaveCount(1);
  // The Session files index links the same file, so name the uploaded-file entry exactly.
  await expect(page.getByRole('link', { name: 'staff.csv (1 KB)', exact: true })).toHaveAttribute('href', /^attachments\//);
  await expect(page.getByText('Stopped before completion.')).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const optimizer = page.locator('article.optimizer').first();
    await expect(optimizer).toContainText('Final score:');
    const download = optimizer.getByRole('link', { name: 'Download schedule', exact: true });
    await expect(download).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(download).toHaveCSS('background-color', 'rgb(4, 120, 87)');
    expect(await optimizer.locator('dl').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const timestamp of await page.locator('article time').all()) {
      await expect(timestamp).toContainText('UTC');
      const contrast = await timestamp.evaluate(element => {
        const luminance = (color: string) => {
          const rgb = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(channel => channel / 255);
          const linear = rgb.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
          return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
        };
        const foreground = luminance(getComputedStyle(element).color);
        const background = luminance(getComputedStyle(element.closest('article')!).backgroundColor);
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    }
    await expect(optimizer.getByText('Final score:', { exact: true })).toHaveCSS('font-weight', '600');
  }
});

test('downloads the archived schedule from the exported HTML offline', async ({ page }, testInfo) => {
  const archive = await JSZip.loadAsync(archiveBytes);
  const htmlPath = testInfo.outputPath('chat.html');
  await mkdir(dirname(htmlPath), { recursive: true });
  await writeFile(htmlPath, await archive.file('chat.html')!.async('nodebuffer'));
  await page.goto(pathToFileURL(htmlPath).href);

  const link = page.getByRole('link', { name: 'Download schedule', exact: true });
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^attachments\/optimizer-workbook\/.+\.xlsx$/);
  const archivePath = decodeURIComponent(href!);
  const workbookPath = join(dirname(htmlPath), archivePath);
  const workbook = await archive.file(archivePath)!.async('nodebuffer');
  await mkdir(dirname(workbookPath), { recursive: true });
  await writeFile(workbookPath, workbook);
  const downloadEvent = page.waitForEvent('download');
  await link.click();
  const download = await downloadEvent;
  expect(await readFile(await download.path())).toEqual(workbook);
});
