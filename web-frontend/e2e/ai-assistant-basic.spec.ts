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

import { expect, Page, test } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { selectLanguageInNewTab } from './helpers';

const FRONTEND_TIMEZONE = 'America/Los_Angeles';
test.use({ timezoneId: FRONTEND_TIMEZONE });

interface CapturedRequests {
  scheduleSpecYaml: string;
  frontendTimezone: string;
  messageBody: string;
  messageBodies: string[];
  messageContentType: string;
  uploadBody: string;
  uploadBatches: string[][];
  uploadContentType: string;
  authorizationHeaders: string[];
  modelSelections: { model: string; reasoning: string }[];
}

function frontendOrigin(): string {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('Playwright baseURL is required for the AI backend mock.');
  return new URL(baseURL).origin;
}

async function startCancelableAiBackend(retainUploads = false) {
  let hasUpload = false;
  let uploadId = '';
  let disconnected = false;
  let stopped = false;
  let eventResponse: ServerResponse | undefined;
  const journal: string[] = [];
  const publish = (type: string, data: Record<string, unknown>) => {
    const frame = `id: ${journal.length + 1}\nevent: ${type}\ndata: ${JSON.stringify({ ...data, run_id: 'cancel-run' })}\n\n`;
    journal.push(frame);
    eventResponse?.write(frame);
  };
  const allowedOrigin = frontendOrigin();
  const server = createServer((request, response) => {
    request.resume();
    const headers: Record<string, string> = {
      'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    if (request.headers.origin === allowedOrigin) {
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Access-Control-Allow-Origin'] = allowedOrigin;
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers).end();
      return;
    }
    if (request.url === '/ai/capabilities') {
      response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify({
        file_attachments: {
          enabled: true,
          max_files: 8,
          max_bytes_per_file: 5_000_000, max_bytes_per_session: 200_000_000,
          retained: retainUploads,
        },
      }));
      return;
    }
    if (request.url === '/ai/v1/sessions') {
      response.writeHead(201, { ...headers, 'Content-Type': 'application/json' })
        .end(JSON.stringify({ id: 'cancel-session' }));
      return;
    }
    if (request.url === '/ai/v1/sessions/cancel-session/events') {
      eventResponse = response;
      response.writeHead(200, { ...headers, 'Cache-Control': 'no-cache', 'Content-Type': 'text/event-stream' });
      response.flushHeaders();
      const cursor = Number(request.headers['last-event-id'] ?? 0);
      journal.slice(cursor).forEach(frame => response.write(frame));
      response.on('close', () => {
        if (!response.writableEnded) disconnected = true;
        if (eventResponse === response) eventResponse = undefined;
      });
      return;
    }
    const uploadUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (uploadUrl.pathname === '/ai/v1/sessions/cancel-session/uploads') {
      if (request.method === 'POST') {
        hasUpload = retainUploads;
        uploadId = uploadUrl.searchParams.get('upload_id')!;
      }
      response.writeHead(request.method === 'POST' ? 201 : 200, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(
        hasUpload ? [{ id: uploadId, filename: 'ward.csv', media_type: 'text/csv', bytes: 26 }] : [],
      ));
      return;
    }
    if (request.url === '/ai/v1/sessions/cancel-session/messages') {
      response.writeHead(202, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify({ run_id: 'cancel-run' }));
      publish('run_start', { trigger: 'user' });
      publish('tool_start', { name: 'bash', tool_call_id: 'call', arguments: JSON.stringify({ command: 'sleep 30' }) });
      return;
    }
    if (request.url === '/ai/v1/sessions/cancel-session/stop' && request.method === 'POST') {
      stopped = true;
      response.writeHead(202, headers).end();
      publish('stopped', {});
      return;
    }
    response.writeHead(404, headers).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${address.port}`,
    wasDisconnected: () => disconnected,
    wasStopped: () => stopped,
    close: async () => {
      const closed = new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
      server.closeAllConnections();
      await closed;
    },
  };
}

async function mockAiBackend(
  page: Page,
  answerDeltas = ['The image and schedule ', 'were received.'],
  failFirstMessage = false,
  requiredAuthToken?: string,
  sessionEvents: { type: string; data: Record<string, unknown> }[] = [],
  reportContext = true,
  // Run events published before `done`, such as a generated ZIP.
  answerEvents: { type: string; data: Record<string, unknown> }[] = [],
  modelCatalog?: { default_model: string; models: unknown[] },
): Promise<CapturedRequests & {
  publishEvent: (type: string, data: Record<string, unknown>) => void;
  hasWaitingReader: () => boolean;
  holdNextTurn: () => void;
  finishTurn: () => void;
}> {
  const captured = {
    scheduleSpecYaml: '',
    frontendTimezone: '',
    messageBody: '',
    messageBodies: [] as string[],
    messageContentType: '',
    uploadBody: '',
    uploadBatches: [] as string[][],
    uploadContentType: '',
    authorizationHeaders: [] as string[],
    modelSelections: [] as { model: string; reasoning: string }[],
  };
  const allowedOrigin = frontendOrigin();
  // Like the backend, record each upload as an app event that the next request sends before the question.
  const pendingAppEvents: string[] = [];
  let historyLength = 0;
  const journal: string[] = [];
  let wakeReader: (() => void) | undefined;
  let holdNextTurn = false;
  let heldTerminal: { type: string; data: Record<string, unknown> } | undefined;
  let currentSelection = { model: modelCatalog?.default_model ?? 'fast', reasoning: 'default' };
  const publish = (type: string, data: Record<string, unknown>) => {
    journal.push(`id: ${journal.length + 1}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    wakeReader?.();
    wakeReader = undefined;
  };
  sessionEvents.forEach(event => publish(event.type, event.data));

  await page.route('**/info', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ app_version: 'v0.4.3-backend' }),
  }));
  await page.route('**/ai/**', async route => {
    const request = route.request();
    const corsHeaders = {
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Origin': allowedOrigin,
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    if (request.url().endsWith('/capabilities')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          model_selection: modelCatalog !== undefined,
          ...(requiredAuthToken ? { auth: { required: true, scheme: 'bearer' } } : {}),

          file_attachments: {
            enabled: true,
            max_files: 8,
            max_bytes_per_file: 5_000_000, max_bytes_per_session: 200_000_000,
          },
        }),
      });
      return;
    }
    const authorization = request.headers()['authorization'] ?? '';
    captured.authorizationHeaders.push(authorization);
    if (request.url().endsWith('/models') && modelCatalog) {
      await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders,
        body: JSON.stringify(modelCatalog) });
      return;
    }
    if (requiredAuthToken && authorization !== `Bearer ${requiredAuthToken}`) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ detail: 'Backend credentials are invalid.' }),
      });
      return;
    }
    if (request.url().endsWith('/v1/sessions')) {
      const body = request.postDataJSON() as { schedule_spec_yaml: string; frontend_timezone: string; selection?: typeof currentSelection };
      currentSelection = body.selection ?? currentSelection;
      captured.scheduleSpecYaml = body.schedule_spec_yaml;
      captured.frontendTimezone = body.frontend_timezone;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ id: 'browser-session' }),
      });
      return;
    }
    if (request.url().endsWith('/v1/sessions/browser-session/model-selection')) {
      if (request.method() === 'PUT') {
        currentSelection = request.postDataJSON() as typeof currentSelection;
        captured.modelSelections.push(currentSelection);
      }
      // Like the backend, report the model as fixed after the first accepted message.
      await route.fulfill({ status: 200, contentType: 'application/json', headers: corsHeaders,
        body: JSON.stringify({ ...currentSelection, locked: captured.messageBodies.length > 0 }) });
      return;
    }
    if (request.url().endsWith('/v1/sessions/browser-session/messages/queue')) {
      await route.fulfill({ status: 202, headers: corsHeaders });
      return;
    }
    if (request.url().endsWith('/v1/sessions/browser-session/events')) {
      const cursor = Number(request.headers()['last-event-id'] ?? 0);
      if (journal.length <= cursor) await new Promise<void>(resolve => { wakeReader = resolve; });
      await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: corsHeaders, body: journal.slice(cursor).join('') });
      return;
    }
    if (request.url().endsWith('/v1/sessions/browser-session') && request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ expires_in_seconds: 172800 }),
      });
      return;
    }

    if (new URL(request.url()).pathname.endsWith('/v1/sessions/browser-session/uploads') && request.method() === 'POST') {
      const uploadBody = request.postDataBuffer()?.toString('latin1') ?? '';
      captured.uploadBody += uploadBody;
      captured.uploadContentType = request.headers()['content-type'] ?? '';
      const filenames = [...uploadBody.matchAll(/filename="([^"]+)"/g)].map(match => match[1]);
      captured.uploadBatches.push(filenames);
      pendingAppEvents.push(`[App event] The user uploaded files: ${JSON.stringify(filenames.map(filename => ({ filename, bytes: 1 })))}`);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(filenames.map(filename => ({
          id: new URL(request.url()).searchParams.get('upload_id'), filename, media_type: 'application/octet-stream', bytes: 1,
        }))),
      });
      return;
    }

    if (request.url().endsWith('/v1/sessions/browser-session/compact')) {
      publish('run_start', { run_id: 'manual-summary', trigger: 'compaction' });
      publish('compaction_start', { run_id: 'manual-summary', reason: 'manual', tokens_before: 8000 });
      await route.fulfill({ status: 202, contentType: 'application/json', headers: corsHeaders,
        body: JSON.stringify({ run_id: 'manual-summary' }) });
      return;
    }

    captured.messageBody = request.postData() ?? '';
    captured.messageBodies.push(captured.messageBody);
    captured.messageContentType = request.headers()['content-type'] ?? '';
    const firstMessageFailed = failFirstMessage && captured.messageBodies.length === 1;
    const runId = `answer-${captured.messageBodies.length}`;
    publish('run_start', { run_id: runId, trigger: 'user' });
    const sent = JSON.parse(captured.messageBody || '{}') as { message?: string };
    const appEvents = pendingAppEvents.splice(0).map(content => ({
      kind: 'app', index: historyLength++, content, title: 'Files Uploaded',
    }));
    historyLength += 2;
    publish('model_input', {
      run_id: runId,
      system: 'Mock system prompt',
      messages: [...appEvents, { kind: 'question', content: sent.message }],
    });
    const frames = firstMessageFailed
        ? [
          `event: tool_start\ndata: ${JSON.stringify({ name: 'bash', arguments: '{"command":"sleep 30"}' })}\n\n`,
          'event: delta\ndata: {"text":"Provisional response."}\n\n',
          `event: tool\ndata: ${JSON.stringify({ name: 'bash', arguments: '{"command":"sleep 30"}', result: 'No result provided. The tool exchange was interrupted.', ok: false })}\n\n`,
          'event: response_end\ndata: {"stop_reason":"error","context_note":"[App event] The run workspace was discarded."}\n\n',
          'event: error\ndata: {"message":"The temporary AI sandbox failed."}\n\n',
        ].join('')
        : [
          'event: context_usage\ndata: {"used_chars":500,"max_chars":2000,"used_tokens":8000,"max_tokens":32000,"estimated":false}\n\n',
          ...answerDeltas.map(text => `event: delta\ndata: ${JSON.stringify({ text })}\n\n`),
          ...answerEvents.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`),
          'event: done\ndata: {"run_id":"answer-id"}\n\n',
        ].join('');
    for (const frame of frames.trim().split('\n\n')) {
      const lines = frame.split('\n');
      const type = lines.find(line => line.startsWith('event: '))!.slice(7);
      if (!reportContext && type === 'context_usage') continue;
      const data = JSON.parse(lines.find(line => line.startsWith('data: '))!.slice(6));
      if (holdNextTurn && ['done', 'error', 'stopped'].includes(type)) {
        heldTerminal = { type, data: { ...data, run_id: runId } };
        holdNextTurn = false;
      } else publish(type, { ...data, run_id: runId });
    }
    await route.fulfill({ status: 202, contentType: 'application/json', headers: corsHeaders, body: JSON.stringify({ run_id: runId }) });
  });

  return Object.assign(captured, {
    publishEvent: publish, hasWaitingReader: () => wakeReader !== undefined,
    holdNextTurn: () => { holdNextTurn = true; },
    finishTurn: () => {
      if (heldTerminal) publish(heldTerminal.type, heldTerminal.data);
      heldTerminal = undefined;
    },
  });
}

for (const oldPath of ['/experimental-ai', '/experimental-ai/']) {
  test(`redirects ${oldPath} and preserves query parameters, fragments, and Back navigation`, async ({ page }) => {
    await mockAiBackend(page, []);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Nurse Scheduling System', exact: true })).toBeVisible();
    await page.goto(`${oldPath}?source=bookmark&note=a%20b#conversation`);
    await expect(page).toHaveURL(/\/ai-assistant\?source=bookmark&note=a%20b#conversation$/);
    await expect(page.getByRole('heading', { name: 'AI Assistant', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '12. AI Assistant', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'AI Assistant documentation' })).toHaveAttribute(
      'href', '/docs/user-guide/ai-assistant/',
    );
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Nurse Scheduling System', exact: true })).toBeVisible();
  });
}

for (const clearPending of [false, true]) {
  test(`recovers a tab after a failed first history write and respects ${clearPending ? 'clearing pending history' : 'later removal'}`, async ({ page }) => {
    await mockAiBackend(page, ['Recovered answer.']);
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === 'nurse-scheduling-ai-history'
          && sessionStorage.getItem('test-history-full') !== 'false'
          && JSON.parse(value).entries.length > 0) {
          throw new DOMException('Full', 'QuotaExceededError');
        }
        setItem.call(this, key, value);
      };
    });
    await page.goto('/ai-assistant');
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Keep this chat.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const transcript = page.getByRole('region', { name: 'Chat messages' });
    await expect(transcript.getByText('Recovered answer.')).toBeVisible();
    await expect(page.getByText(/Recent chats could not be saved/)).toBeVisible();
    const snapshot = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('nurse-scheduling-ai-conversation') ?? 'null'));
    await expect.poll(async () => (await snapshot())?.historyPending).toBe(true);
    await page.reload();
    await expect(transcript.getByText('Recovered answer.')).toBeVisible();
    await expect.poll(async () => (await snapshot())?.historyPending).toBe(true);

    if (clearPending) {
      await page.evaluate(() => {
        const stored = JSON.parse(sessionStorage.getItem('nurse-scheduling-ai-conversation')!);
        sessionStorage.setItem('test-history-full', 'false');
        localStorage.setItem('nurse-scheduling-ai-history', JSON.stringify({ appVersion: 'test', entries: [{
          lastActivityAt: stored.lastActivityAt,
          conversation: { ...stored, sessionId: 'older', messages: [{ id: 'old', role: 'user', content: 'Older chat' }] },
        }] }));
        window.dispatchEvent(new Event('ai-chat-history-changed'));
        sessionStorage.setItem('test-history-full', 'true');
      });
      page.on('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: 'Clear history', exact: true }).click();
      await expect.poll(snapshot).toBeNull();
      await page.evaluate(() => {
        sessionStorage.setItem('test-history-full', 'false');
        window.dispatchEvent(new Event('pagehide'));
      });
      expect(await snapshot()).toBeNull();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nurse-scheduling-ai-history')!).entries)).toEqual([]);
      await page.reload();
      await expect(transcript.getByText('Recovered answer.')).toHaveCount(0);
      return;
    }

    await page.evaluate(() => sessionStorage.setItem('test-history-full', 'false'));
    await page.reload();
    const history = page.getByRole('complementary', { name: 'Recent chats' });
    await expect(history.getByRole('button', { name: /^Keep this chat/ })).toBeVisible();
    await expect.poll(async () => (await snapshot())?.historyPending).toBe(false);
    await history.getByRole('button', { name: 'Remove chat: Keep this chat.' }).click();
    // Removing a chat waits for the history lock before it commits.
    await expect(history.getByText('No recent chats.')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect(await snapshot()).toBeNull();
    await page.reload();
    await expect(transcript.getByText('Recovered answer.')).toHaveCount(0);
    await expect(history.getByText('No recent chats.')).toBeVisible();
  });
}

test('submits a long question without a character limit', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Long question received.']);
  await page.route('**/capabilities', route => route.fulfill({ json: {
    app_version: 'v0.4.3',
    auth: { required: false, scheme: 'bearer' },
    session_retention_seconds: 2592000,
    file_attachments: { enabled: true, max_files: 8, max_bytes_per_file: 5000000, max_bytes_per_session: 200000000 },
  } }));
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(input).toBeEnabled();
  await expect(input).not.toHaveAttribute('maxlength');
  const question = 'x'.repeat(300000);
  await input.fill(question);
  await expect(input).toHaveValue(question);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Long question received.', { exact: true })).toBeVisible();
  expect(JSON.parse(captured.messageBody).message).toBe(question);
  await page.getByText('Long question received.', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '../artifacts/ai-long-message.png' });
});

test('converts rich clipboard text to Markdown before sending', async ({ page, context }) => {
  const captured = await mockAiBackend(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(input).toBeEnabled();
  await input.fill('Please replace this.');
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(7, 19));
  await page.evaluate(async () => {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob(['<p><b>Read</b> <a href="https://example.com/ward">the ward rules</a></p>'], { type: 'text/html' }),
      'text/plain': new Blob(['Read the ward rules'], { type: 'text/plain' }),
    })]);
  });
  await input.press('ControlOrMeta+v');
  const markdown = 'Please **Read** [the ward rules](https://example.com/ward).';
  await expect(input).toHaveValue(markdown);
  await expect.poll(() => input.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(markdown.length - 1);
  await page.screenshot({ path: '../artifacts/ai-formatted-paste.png' });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('The image and schedule were received.')).toBeVisible();
  expect(JSON.parse(captured.messageBody).message).toBe(markdown);
});

for (const { label, html, text } of [
  {
    label: 'table cells',
    html: '<table><tr><td><b>Person</b></td><td>Day</td></tr><tr><td>P1</td><td>2</td></tr></table>',
    text: 'Person\tDay\nP1\t2',
  },
  {
    label: 'YAML indentation',
    html: '<p><b>Keep this YAML:</b></p><pre>people:\n  - id: P1\n</pre>',
    text: 'Keep this YAML:\npeople:\n  - id: P1\n',
  },
  {
    label: 'CSS preformatted indentation',
    html: '<div style="white-space: pre-wrap"><b>people:</b>\n  - id: P1\n</div>',
    text: 'people:\n  - id: P1\n',
  },
  {
    label: 'explicit rule numbers',
    html: '<ol start="5"><li><b>Coverage</b></li><li value="9">Rest</li></ol>',
    text: '5. Coverage\n9. Rest',
  },
]) {
  test(`preserves pasted source text with ${label}`, async ({ page, context }) => {
    const captured = await mockAiBackend(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/ai-assistant');
    const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
    await expect(input).toBeEnabled();
    await page.evaluate(async ({ html, text }) => {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      })]);
    }, { html, text });
    await input.press('ControlOrMeta+v');
    await expect(input).toHaveValue(text);
    await input.press('ControlOrMeta+z');
    await expect(input).toHaveValue('');
    await input.press('ControlOrMeta+Shift+z');
    await expect(input).toHaveValue(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('The image and schedule were received.')).toBeVisible();
    expect(JSON.parse(captured.messageBody).message).toBe(text.trim());
  });
}

test('keeps formatted paste in native text undo history', async ({ page, context }) => {
  await mockAiBackend(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(input).toBeEnabled();
  await input.fill('Keep this sentence.');
  await page.evaluate(async () => {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob(['<b>New text</b>'], { type: 'text/html' }),
      'text/plain': new Blob(['New text'], { type: 'text/plain' }),
    })]);
  });
  await input.press('ControlOrMeta+a');
  await input.press('ControlOrMeta+v');
  await expect(input).toHaveValue('**New text**');
  await input.press('ControlOrMeta+z');
  await expect(input).toHaveValue('Keep this sentence.');
  await input.press('ControlOrMeta+Shift+z');
  await expect(input).toHaveValue('**New text**');
});

test('asks about the current Schedule Spec and renders a streamed answer', async ({ page }) => {
  const captured = await mockAiBackend(page);

  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Who works first?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('The image and schedule were received.')).toBeVisible();
  await expect(page.getByText('Backend v0.4.3-backend')).toBeVisible();
  await expect(page.getByText('Context 25.0% used')).toBeVisible();
  const userTime = page.locator('article').filter({ hasText: 'Who works first?' }).locator('time');
  await expect(userTime).toHaveAttribute('datetime', /T/);
  await expect(userTime).toHaveAttribute('title', /\d{4}/);
  await expect(page.locator('article').filter({ hasText: 'The image and schedule were received.' }).locator('time'))
    .toHaveAttribute('title', /\d{4}/);
  const composerBox = await page.locator('main form').boundingBox();
  const viewport = page.viewportSize();
  expect(composerBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(Math.abs(composerBox!.y + composerBox!.height - viewport!.height)).toBeLessThanOrEqual(2);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  expect(JSON.parse(captured.messageBody)).toEqual({ message: 'Who works first?', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE });
  expect(captured.scheduleSpecYaml).toContain('apiVersion:');
  expect(captured.frontendTimezone).toBe(FRONTEND_TIMEZONE);

  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();
  await page.getByRole('button', { name: '1. Dates' }).click();
  await expect(page).toHaveURL(/\/dates$/);
  await page.getByRole('button', { name: '12. AI Assistant' }).click();
  await expect(page.getByText('The image and schedule were received.')).toBeVisible();

  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Check next week.');
  page.once('dialog', async dialog => {
    expect(dialog.message()).toBe('You have unsaved edits. Leave this page without saving?');
    await dialog.dismiss();
  });
  await page.getByRole('button', { name: '1. Dates' }).click();
  await expect(page).toHaveURL(/\/ai-assistant$/);

  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '1. Dates' }).click();
  await expect(page).toHaveURL(/\/dates$/);
});

for (const submission of ['Enter', 'button'] as const) {
  test(`keeps draft focus after ${submission} submission while session models reload`, async ({ page }) => {
    const captured = await mockAiBackend(page, ['Answer in progress.'], false, undefined, [], true, [], {
      default_model: 'fast', models: [
        { id: 'fast', name: 'Fast', context_tokens: 32000, default_reasoning: 'default',
          reasoning_options: [{ id: 'default', label: 'Default' }, { id: 'high', label: 'High' }] },
      ],
    });
    captured.holdNextTurn();
    let allowSelectionRead!: () => void;
    const selectionReady = new Promise<void>(resolve => { allowSelectionRead = resolve; });
    let selectionReadStarted = false;
    await page.route('**/v1/sessions/browser-session/model-selection', async route => {
      selectionReadStarted = true;
      await selectionReady;
      await route.fallback();
    });
    const [modelsResponse] = await Promise.all([
      page.waitForResponse(response =>
        new URL(response.url()).pathname === '/ai/models' && response.request().method() === 'GET'
      ),
      page.goto('/ai-assistant'),
    ]);
    expect(modelsResponse.ok()).toBe(true);
    await expect(page.getByLabel('AI model')).toBeEnabled();
    const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
    await input.fill('First question');
    if (submission === 'Enter') await page.keyboard.press('Enter');
    else await page.getByRole('button', { name: 'Send', exact: true }).click();

    await expect.poll(() => selectionReadStarted).toBe(true);
    await expect(page.getByText('Answer in progress.', { exact: true })).toBeVisible();
    await expect(input).toBeEnabled();
    await expect(input).toBeFocused();
    await page.keyboard.type('Next question');
    await expect(input).toHaveValue('Next question');
    const queue = page.getByRole('button', { name: 'Queue message', exact: true });
    await expect(queue).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Next question');
    await expect(page.getByText('Queued for steering', { exact: true })).toBeHidden();

    allowSelectionRead();
    await expect(queue).toBeEnabled();
    if (submission === 'Enter') await page.keyboard.press('Enter');
    else await queue.click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await expect(page.getByText('Queued for steering', { exact: true })).toBeVisible();
    await page.keyboard.type('Draft for later');
    await expect(input).toHaveValue('Draft for later');
    await page.screenshot({ path: `../artifacts/chat-draft-focus-${submission}.png` });

    // Completion and automatic queue dispatch must leave another control focused.
    const reasoning = page.getByLabel('Reasoning', { exact: true });
    await reasoning.focus();
    captured.finishTurn();
    await expect.poll(() => captured.messageBodies.length).toBe(2);
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await expect(reasoning).toBeFocused();
    await expect(input).toHaveValue('Draft for later');
  });
}

test('updates Context, Tokens, and estimated cost while the answer is still streaming', async ({ page }) => {
  const captured = await mockAiBackend(page, []);
  captured.holdNextTurn();
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Explain the current Schedule Spec.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  const footer = page.locator('main form p[aria-live="polite"]');
  for (const [index, text] of ['First part. ', 'Second part. '].entries()) {
    captured.publishEvent('delta', { run_id: 'answer-1', text });
    captured.publishEvent('context_usage', {
      run_id: 'answer-1', used_chars: 600 + 200 * index, max_chars: 2000,
      used_tokens: 1000 + 200 * index, max_tokens: 32000,
    });
    captured.publishEvent('cost_summary', {
      run_id: 'answer-1', conversation: { usd: index ? '0.02' : '0.01', calls: 1, pending: 1, unavailable: 0, version: 100 + index },
    });
    await expect(footer).toContainText(index ? 'Context ~3.8% used' : 'Context ~3.1% used');
    await expect(footer).toContainText(index ? 'Tokens: ~1,200 / 32,000' : 'Tokens: ~1,000 / 32,000');
    await expect(footer).toContainText(index ? 'Est. cost: $0.0200' : 'Est. cost: $0.0100');
    await expect(footer).not.toContainText('1 pending');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  }
  await expect(page.getByText('First part. Second part.', { exact: true })).toBeVisible();
  await page.screenshot({ path: '../artifacts/streaming-conversation-metrics.png', fullPage: true });
  captured.finishTurn();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden();
});

test('compacts context on demand and restores the summary after reload', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Earlier answer.']);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await input.fill('Keep the night constraints.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Earlier answer.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Compact context', exact: true }).click();
  await expect(page.getByText('You requested context compaction.', { exact: true })).toBeVisible();
  await expect(page.getByText('Summarizing conversation', { exact: true })).toBeVisible();
  await expect(input).toBeEnabled();
  await input.fill('Draft during compaction');
  await expect(page.getByRole('button', { name: 'Queue message', exact: true })).toBeDisabled();
  await input.press('Enter');
  await expect(input).toHaveValue('Draft during compaction');
  expect(captured.messageBodies).toHaveLength(1);
  await input.fill('');
  await expect(page.getByRole('button', { name: 'Compact context', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  captured.publishEvent('generation_progress', { run_id: 'manual-summary', kind: 'compaction', characters: 1200, step: 1 });
  await expect(page.getByText('Summarizing conversation · 1,200 characters', { exact: true })).toBeVisible();
  captured.publishEvent('generation_progress', { run_id: 'manual-summary', kind: 'compaction', characters: 0, step: 1 });
  await expect(page.getByText('Summarizing conversation · 0 characters', { exact: true })).toBeVisible();
  captured.publishEvent('generation_progress', { run_id: 'manual-summary', kind: 'compaction', characters: 24, step: 2 });
  await expect(page.getByText('Summarizing conversation · pass 2 · 24 characters', { exact: true })).toBeVisible();
  await page.screenshot({ path: '../artifacts/compaction-character-progress.png', fullPage: true });
  captured.publishEvent('compaction_end', { run_id: 'manual-summary', reason: 'manual', tokens_before: 8000,
    success: true, aborted: false, estimated_tokens_after: 1000,
    summary: 'Keep the night constraints.', keep_messages: 2, characters: 27, step: 2 });
  captured.publishEvent('context_usage', { run_id: 'manual-summary', used_chars: 500, max_chars: 200000,
    used_tokens: 1000, max_tokens: 32000, estimated: true });
  const costSummary = { usd: '0.02', calls: 1, pending: 0, unavailable: 0, version: 10 };
  captured.publishEvent('cost_summary', { run_id: 'manual-summary', conversation: costSummary, run: costSummary });
  captured.publishEvent('done', { run_id: 'manual-summary' });
  await expect(input).toBeEnabled();
  await expect(page.getByText('Context ~3.1% used')).toBeVisible();
  await expect(page.getByText('Tokens: ~1,000 / 32,000')).toBeVisible();
  await expect(page.getByText('You requested context compaction.').locator('xpath=ancestor::article')).toHaveClass(/mx-auto/);
  await expect(page.getByText('User · Compaction summary', { exact: true }).locator('xpath=ancestor::article')).toHaveClass(/ml-auto/);
  const notice = page.getByText('Conversation summarized · pass 2 · 27 characters', { exact: true }).locator('xpath=ancestor::article');
  await expect(notice.getByText(/^Turn details ·/)).toBeVisible();
  await expect(notice.locator('time')).toBeVisible();
  await expect(page.getByText('User · Compaction summary', { exact: true }).locator('xpath=ancestor::article').locator('time')).toHaveCount(0);
  await page.getByText('Compaction summary', { exact: true }).click();
  await expect(page.getByText('[Conversation summary]\nKeep the night constraints.', { exact: true })).toBeVisible();
  expect(captured.messageBodies).toHaveLength(1);
  await page.screenshot({ path: '../artifacts/manual-compaction.png', fullPage: true });
  await page.reload();
  await expect(page.getByText('You requested context compaction.', { exact: true })).toBeVisible();
  await expect(page.getByText('Conversation summarized · pass 2 · 27 characters', { exact: true })).toBeVisible();
  await expect(notice.getByText(/^Turn details ·/)).toBeVisible();
  await expect(notice.locator('time')).toBeVisible();
  await expect(page.getByText('Earlier answer.', { exact: true })).toBeVisible();
});

test('shows character progress while preparing tools and preserves completed counts after reload', async ({ page }) => {
  const captured = await mockAiBackend(page, [], false, undefined, [], true, [
    { type: 'generation_progress', data: { kind: 'tool_calls', characters: 3, step: 1 } },
  ]);
  captured.holdNextTurn();
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Inspect the ward.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Preparing tool calls · 3 characters', { exact: true })).toBeVisible();
  captured.publishEvent('generation_progress', { run_id: 'answer-1', kind: 'tool_calls', characters: 8, step: 1 });
  await expect(page.getByText('Preparing tool calls · 8 characters', { exact: true })).toBeVisible();
  captured.publishEvent('provider_retry', { run_id: 'answer-1', message: 'Retrying the provider request.' });
  captured.publishEvent('generation_progress', { run_id: 'answer-1', kind: 'tool_calls', characters: 2, step: 1 });
  await expect(page.getByText('Preparing tool calls · 2 characters', { exact: true })).toBeVisible();
  await expect(page.getByText('Preparing tool calls · 8 characters', { exact: true })).toBeHidden();
  captured.publishEvent('reasoning', { run_id: 'answer-1', text: '新😀' });
  await expect(page.getByText('Reasoning · 2 characters', { exact: true })).toBeVisible();
  const tool = { run_id: 'answer-1', tool_call_id: 'one', name: 'bash', arguments: '{"command":"pwd"}' };
  captured.publishEvent('tool_start', tool);
  await expect(page.getByText('bash · running', { exact: true })).toBeVisible();
  await expect(page.getByText('Preparing tool calls · 2 characters', { exact: true })).toBeHidden();
  captured.publishEvent('tool', { ...tool, result: '新😀', ok: true });
  await page.getByText('bash', { exact: true }).click();
  await expect(page.getByLabel('Tool arguments').getByRole('heading', { name: 'Command · 17 characters' })).toBeVisible();
  await expect(page.getByLabel('Tool result').getByRole('heading', { name: 'Result · 2 characters' })).toBeVisible();
  captured.publishEvent('delta', { run_id: 'answer-1', text: 'Done😀' });
  await expect(page.getByText('5 characters', { exact: true })).toBeVisible();
  captured.finishTurn();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden();
  await page.screenshot({ path: '../artifacts/tool-character-progress.png', fullPage: true });
  await page.reload();
  await expect(page.getByText('Reasoning · 2 characters', { exact: true })).toBeVisible();
  await expect(page.getByText('5 characters', { exact: true })).toBeVisible();
  await page.getByText('bash', { exact: true }).click();
  await expect(page.getByLabel('Tool result').getByRole('heading', { name: 'Result · 2 characters' })).toBeVisible();
});

test('can stop manual compaction while admission waits before run_start', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Earlier answer.']);
  let accept!: () => void;
  const admission = new Promise<void>(resolve => { accept = resolve; });
  let compactionMessageId: string | undefined;
  let stoppedMessageId: string | undefined;
  await page.route('**/v1/sessions/browser-session/compact', async route => {
    compactionMessageId = (route.request().postDataJSON() as { message_id: string }).message_id;
    await admission;
    await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ run_id: 'delayed-summary' }) });
  });
  await page.route('**/v1/sessions/browser-session/stop', async route => {
    stoppedMessageId = (route.request().postDataJSON() as { message_id: string }).message_id;
    captured.publishEvent('stopped', { run_id: 'delayed-summary' });
    accept();
    await route.fulfill({ status: 202, body: '{}' });
  });
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await input.fill('Keep the night constraints.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Earlier answer.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Compact context', exact: true }).click();
  await expect(input).toBeEnabled();
  await expect.poll(() => compactionMessageId).toBeTruthy();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.screenshot({ path: '../artifacts/compaction-admission-stop.png', fullPage: true });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped before completion.', { exact: true })).toBeVisible();
  expect(stoppedMessageId).toBe(compactionMessageId);
  await expect(input).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden();
  expect(captured.messageBodies).toHaveLength(1);
});

test('keeps short context with a manual request notice instead of a compaction failure', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Hello.']);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await input.fill('Hi');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Hello.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Compact context', exact: true }).click();
  captured.publishEvent('compaction_end', { run_id: 'manual-summary', reason: 'manual', tokens_before: 4000,
    success: false, aborted: false, skipped: true });
  captured.publishEvent('done', { run_id: 'manual-summary' });
  await expect(page.getByText('You requested context compaction.', { exact: true })).toBeVisible();
  await expect(page.getByText('No compaction needed', { exact: true })).toBeVisible();
  await expect(input).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Compact context', exact: true })).toBeEnabled();
  await expect(page.getByText('Summarization failed', { exact: true })).toBeHidden();
  await page.getByText('No compaction needed', { exact: true }).click();
  await expect(page.getByText('Nothing to compact. The original context was kept.', { exact: true })).toBeVisible();
  expect(captured.messageBodies).toHaveLength(1);
  await page.screenshot({ path: '../artifacts/manual-compaction-skipped.png', fullPage: true });
  await page.reload();
  await expect(page.getByText('You requested context compaction.', { exact: true })).toBeVisible();
  await expect(page.getByText('No compaction needed', { exact: true })).toBeVisible();
  await expect(page.getByText('Hello.', { exact: true })).toBeVisible();
});

for (const trigger of ['user', 'optimizer'] as const) for (const terminal of ['error', 'stopped'] as const) {
  test(`discards summaries on earlier steering replies after ${trigger} ${terminal}`, async ({ page }) => {
    const events = [
      { type: 'compaction_end', data: { reason: 'threshold', tokens_before: 25000, success: true, aborted: false,
        summary: 'Summary from a run that later fails.', keep_messages: 1 } },
      { type: 'delta', data: { text: 'Earlier completed output.' } },
      { type: 'steering', data: { message_id: 'steer', message: 'Now edit the schedule.' } },
      { type: 'delta', data: { text: 'Partial second reply.' } },
    ];
    const captured = await mockAiBackend(page, trigger === 'user' ? [] : ['Previous run answer.'],
      false, undefined, [], true, trigger === 'user' ? events : []);
    if (trigger === 'user') captured.holdNextTurn();
    await page.goto('/ai-assistant');
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Continue with the constraints.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const runId = trigger === 'user' ? 'answer-1' : 'optimizer-review';
    const optimizerInputText = 'The optimizer finished. Review its schedule.';
    const optimizerInput = page.getByText('User · Optimizer', { exact: true }).locator('xpath=ancestor::article');
    if (trigger === 'optimizer') {
      await expect(page.getByText('Previous run answer.', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
      captured.publishEvent('run_start', { run_id: runId, trigger });
      captured.publishEvent('model_input', { run_id: runId, system: 'Mock system prompt',
        messages: [{ kind: 'optimizer', content: optimizerInputText }] });
      for (const event of events) captured.publishEvent(event.type, { ...event.data, run_id: runId });
      await expect(optimizerInput).toHaveClass(/ml-auto/);
      await optimizerInput.getByText(/characters$/).click();
      await expect(optimizerInput.getByText(optimizerInputText, { exact: true })).toBeVisible();
    }
    await expect(page.getByText('Partial second reply.', { exact: true })).toBeVisible();
    captured.publishEvent('response_end', { run_id: runId,
      stop_reason: terminal === 'error' ? 'error' : 'aborted', context_note: '[App event] The run workspace was discarded.' });
    captured.publishEvent(terminal, { run_id: runId, ...(terminal === 'error' ? { message: 'Validation failed.' } : {}) });
    await expect(page.getByText('Discarded compaction summary', { exact: true })).toBeVisible();
    await expect(page.getByText('Omitted from future model context.', { exact: true })).toBeVisible();
    await expect(page.getByText('Earlier completed output.', { exact: true })).toBeVisible();
    await expect(page.getByText('Summary used in future model context.', { exact: true })).toBeHidden();
    await page.screenshot({ path: `../artifacts/discarded-summary-${trigger}-${terminal}.png`, fullPage: true });
    await page.reload();
    await expect(page.getByText('Discarded compaction summary', { exact: true })).toBeVisible();
    await expect(page.getByText('Earlier completed output.', { exact: true })).toBeVisible();
    await expect(page.getByText('Partial second reply.', { exact: true })).toBeVisible();
    if (trigger === 'optimizer') {
      await optimizerInput.getByText(/characters$/).click();
      await expect(optimizerInput.getByText(optimizerInputText, { exact: true })).toBeVisible();
    }
  });
}

test('shows compaction status and the reduced context before an answer', async ({ page }) => {
  const captured = await mockAiBackend(page, [], false, undefined, [], true, [
    { type: 'context_usage', data: { used_chars: 1800, max_chars: 2000, used_tokens: 25000, max_tokens: 32000 } },
    { type: 'compaction_start', data: { reason: 'threshold', tokens_before: 25000 } },
  ]);
  captured.holdNextTurn();
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Continue with the current constraints.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Summarizing conversation', { exact: true })).toBeVisible();
  await expect(page.getByText('Thinking…', { exact: true })).toBeHidden();
  await expect(page.getByText('Context ~78.1% used')).toBeVisible();
  await page.screenshot({ path: '../artifacts/compaction-running.png', fullPage: true });
  captured.publishEvent('compaction_end', {
    run_id: 'answer-1', reason: 'threshold', tokens_before: 25000,
    success: true, aborted: false, estimated_tokens_after: 4000,
    summary: 'Keep P1 off nights and confirm the next edit.', keep_messages: 4,
  });
  captured.publishEvent('context_usage', {
    run_id: 'answer-1', used_chars: 400, max_chars: 2000, used_tokens: 4000, max_tokens: 32000,
  });
  await expect(page.getByText('Conversation summarized', { exact: true })).toBeVisible();
  await expect(page.getByText('Context ~12.5% used')).toBeVisible();
  await expect(page.getByText('Tokens: ~4,000 / 32,000')).toBeVisible();
  captured.publishEvent('delta', { run_id: 'answer-1', text: 'The current constraints are preserved.' });
  captured.finishTurn();
  await expect(page.getByText('The current constraints are preserved.', { exact: true })).toBeVisible();
  await page.getByText('Compaction summary', { exact: true }).click();
  await expect(page.getByText('[Conversation summary]\nKeep P1 off nights and confirm the next edit.', { exact: true })).toBeVisible();
  await expect(page.getByText('The latest 4 messages remain unchanged after the summary.')).toBeVisible();
  await page.screenshot({ path: '../artifacts/compaction-completed.png', fullPage: true });
  // The browser copy of the chat keeps the summary entry, so a reload restores the chat.
  await page.reload();
  await expect(page.getByText('The current constraints are preserved.', { exact: true })).toBeVisible();
  await page.getByText('Compaction summary', { exact: true }).click();
  await expect(page.getByText('[Conversation summary]\nKeep P1 off nights and confirm the next edit.', { exact: true })).toBeVisible();
});

test('explains unavailable context usage when the backend omits it', async ({ page }) => {
  await mockAiBackend(page, ['Done.'], false, undefined, [], false);
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const usage = page.getByText('Context unavailable');
  await expect(usage).toBeVisible();
  await expect(usage).toHaveAttribute('title', /The AI server has not reported context tokens/);
});

test('returns to the top of a long chat on desktop and mobile', async ({ page }) => {
  await mockAiBackend(page, [Array.from({ length: 80 }, (_, i) => `Chat line ${i + 1}.`).join('\n\n')]);
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Show details.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Chat line 80.', { exact: true })).toBeVisible();

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }));
    const shortcut = page.getByRole('button', { name: 'Back to top' });
    await expect(shortcut).toBeVisible();
    await shortcut.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(shortcut).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'AI Assistant' })).toBeVisible();
    await page.getByRole('button', { name: 'Scroll to bottom' }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(128);
  }
});

test('ends the pending reply when the AI session stream returns 404', async ({ page }) => {
  await mockAiBackend(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('nurse-scheduling-ai-conversation', JSON.stringify({
      sessionId: 'browser-session', endpoint: '/ai', expiresAt: Date.now() + 60_000,
      retentionSeconds: 172800, syncedScheduleSpec: '',
      messages: [{ id: 'active-run', role: 'assistant', content: '', status: 'pending' }],
      backgroundAssistantId: 'active-run',
    }));
  });
  const removeSession = Promise.withResolvers<void>();
  await page.route('**/v1/sessions/browser-session/events', async route => {
    await removeSession.promise;
    await route.fulfill({ status: 404, json: { detail: 'Chat session not found.' } });
  });

  try {
    await page.goto('/ai-assistant');
    const thinking = page.getByRole('status', { name: 'Thinking', exact: true });
    await expect(thinking).toBeVisible();
    removeSession.resolve();
    await expect(page.getByText('This chat is no longer available on the AI server. Start a new chat to continue.')).toBeVisible();
    await expect(thinking).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start new chat' })).toBeEnabled();
  } finally {
    removeSession.resolve();
  }
});

test('keeps Stop pending while the AI stream replays an earlier completed reply', async ({ page }) => {
  await mockAiBackend(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('nurse-scheduling-ai-conversation', JSON.stringify({
      sessionId: 'browser-session', endpoint: '/ai', expiresAt: Date.now() + 60_000,
      retentionSeconds: 172800, syncedScheduleSpec: '',
      messages: [{ id: 'active-run', role: 'assistant', content: '', status: 'pending' }],
      backgroundAssistantId: 'active-run', sessionEventId: 4,
    }));
  });
  const replay = Promise.withResolvers<void>();
  await page.route('**/v1/sessions/browser-session/stop', route => route.fulfill({ status: 202 }));
  await page.route('**/v1/sessions/browser-session/events', async route => {
    await replay.promise;
    const snapshot = {
      active_run_id: 'active-run',
      incomplete: false,
      events: [
        { type: 'delta', data: { run_id: 'earlier-run', text: 'Earlier answer.' } },
        { type: 'done', data: { run_id: 'earlier-run' } },
        { type: 'delta', data: { run_id: 'active-run', text: 'Active answer.' } },
      ],
    };
    await route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: `id: 7\nevent: session_reset\ndata: ${JSON.stringify(snapshot)}\n\n`,
    });
  });

  try {
    await page.goto('/ai-assistant');
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    await stop.click();
    await expect(stop).toBeDisabled();
    replay.resolve();
    await expect(page.getByText('Earlier answer.')).toBeVisible();
    await expect(page.getByText('Active answer.')).toBeVisible();
    await expect(stop).toBeDisabled();
  } finally {
    replay.resolve();
  }
});

test('reconnects an active AI reply after saving the same token again', async ({ page }) => {
  const token = 'browser-ai-auth-token';
  await mockAiBackend(page, [], false, token);
  await page.addInitScript(savedToken => {
    localStorage.setItem('nurse-scheduling-ai-auth', JSON.stringify({ tokens: { '/ai': savedToken } }));
    sessionStorage.setItem('nurse-scheduling-ai-conversation', JSON.stringify({
      sessionId: 'browser-session', endpoint: '/ai', expiresAt: Date.now() + 60_000,
      retentionSeconds: 172800, syncedScheduleSpec: '',
      messages: [{ id: 'active-run', role: 'assistant', content: 'Partial ', status: 'pending',
        activity: [{ kind: 'response', text: 'Partial ' }] }],
      backgroundAssistantId: 'active-run', sessionEventId: 4,
    }));
  }, token);
  let reads = 0;
  await page.route('**/v1/sessions/browser-session/events', async route => {
    reads++;
    if (reads === 1) {
      await route.fulfill({ status: 401, json: { detail: 'Backend credentials are invalid.' } });
    } else {
      await route.fulfill({
        status: 200, contentType: 'text/event-stream',
        body: 'id: 5\nevent: delta\ndata: {"run_id":"active-run","text":"answer."}\n\n'
          + 'id: 6\nevent: done\ndata: {"run_id":"active-run"}\n\n',
      });
    }
  });

  await page.goto('/ai-assistant');
  await expect(page.getByRole('textbox', { name: 'Token for AI Assistant' })).toHaveValue(token);
  await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
  await expect(page.getByText('Partial answer.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
});

test('authenticates AI session requests with an explicitly remembered token', async ({ page }) => {
  const authToken = 'browser-ai-auth-token';
  const captured = await mockAiBackend(
    page,
    ['Authenticated response.'],
    false,
    authToken,
  );

  await page.goto('/ai-assistant');
  const composer = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(page.getByRole('button', { name: 'Enter token for AI Assistant' })).toBeVisible();
  await expect(composer).toBeEnabled();
  await composer.fill('Draft before authentication');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await composer.press('Enter');
  await expect(composer).toHaveValue('Draft before authentication');
  expect(captured.messageBodies).toHaveLength(0);
  await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
  await page.getByRole('textbox', { name: 'Token for AI Assistant' }).fill(authToken);
  await page.getByRole('checkbox', { name: /remember on this device/i }).check();
  await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();

  const versions = page.getByRole('group', { name: 'AI versions' });
  await expect(versions).toContainText('Frontend and backend versions do not match. If nothing breaks, you can continue.');
  const tokenStatus = await page.getByText('Token saved on this device').boundingBox();
  const versionsBox = await versions.boundingBox();
  expect(versionsBox!.y).toBeGreaterThan(tokenStatus!.y + tokenStatus!.height);
  const privacyBox = await page.getByRole('link', { name: 'Privacy Policy', exact: true }).boundingBox();
  const optionsBox = await page.getByRole('checkbox', { name: 'Show reasoning' }).boundingBox();
  expect(privacyBox!.y).toBeGreaterThan(versionsBox!.y + versionsBox!.height);
  expect(optionsBox!.y).toBeGreaterThan(privacyBox!.y + privacyBox!.height);

  await expect(composer).toBeEnabled();
  await composer.fill('Use the protected service.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('Authenticated response.')).toBeVisible();
  expect(captured.authorizationHeaders.length).toBeGreaterThanOrEqual(2);
  expect(captured.authorizationHeaders.every(header => header === `Bearer ${authToken}`)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('nurse-scheduling-ai-auth'))).toBe(
    JSON.stringify({ tokens: { '/ai': authToken } }),
  );
});

test('continues a failed text run with a new message and keeps its provisional activity', async ({ page }) => {
  const captured = await mockAiBackend(
    page,
    ['Recovered response.'],
    true,
  );

  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Who works first?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('Provisional response.')).toBeVisible();
  await expect(page.getByText('This response failed before completion. Send a new message to continue.')).toBeVisible();
  const failedResponse = page.locator('article').filter({ hasText: 'Provisional response.' });
  await expect(failedResponse).toContainText('The temporary AI sandbox failed.');
  await expect(failedResponse).toContainText('Incomplete response. Omitted from future model context.');
  const contextNotice = page.getByText('[App event] The run workspace was discarded.', { exact: true });
  await expect(contextNotice).toBeVisible();
  await expect(contextNotice.locator('xpath=ancestor::article')).toHaveClass(/ml-auto/);
  await page.getByText('bash · failed').click();
  await expect(page.getByText('No result provided. The tool exchange was interrupted.', { exact: true })).toBeVisible();
  await expect(page.getByText('{"command":"sleep 30"}', { exact: true })).toBeVisible();
  await page.screenshot({ path: '../artifacts/interrupted-context.png', fullPage: true });
  await expect(page.getByRole('button', { name: /retry/i })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Continue');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('Recovered response.')).toBeVisible();
  await expect(failedResponse).toContainText('Provisional response.');
  const bodies = captured.messageBodies.map(body => JSON.parse(body));
  expect(bodies).toEqual([
    { message: 'Who works first?', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE },
    { message: 'Continue', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE },
  ]);
  expect(bodies[0].message_id).not.toBe(bodies[1].message_id);
});

test('Stop cancels the run while keeping the session stream open', async ({ page }) => {
  const backend = await startCancelableAiBackend();
  for (const origin of ['null', 'https://untrusted.example']) {
    const response = await fetch(`${backend.origin}/ai/capabilities`, { headers: { Origin: origin } });
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  }
  await page.route('**/ai/**', route => {
    const requestUrl = new URL(route.request().url());
    return route.continue({ url: `${backend.origin}${requestUrl.pathname}${requestUrl.search}` });
  });

  try {
    await page.goto('/ai-assistant');
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Wait for this command.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    await expect(page.getByText('bash · running')).toBeVisible();
    await page.getByRole('button', { name: 'Stop' }).click();

    await expect.poll(backend.wasStopped).toBe(true);
    expect(backend.wasDisconnected()).toBe(false);
    await expect(page.getByText('bash · interrupted')).toBeVisible();
    await expect(page.getByText('Stopped before completion.')).toBeVisible();
  } finally {
    await backend.close();
  }
});

test('downloads a completed background optimization from chat', async ({ page }) => {
  const workbookBytes = Buffer.from('browser-result-workbook');
  const completedRun = {
    job_id: 'opt-browser', state: 'completed', terminal: true, downloadable: true,
    result: { outcome: 'optimal', score: 0, solver_status: 'OPTIMAL', termination_reason: 'completed' },
    request: { solver: 'ortools/cp-sat', timeout_seconds: 300 },
    backend: { url: 'http://optimizer:8000', app_version: 'v0.4.3', api_version: '0.2.0', request_timeout_seconds: 30,
      claimed_performance: { score: 125, app_version: 'v0.4.2', measured_at: '2026-09-18T01:00:00Z' } },
  };
  await mockAiBackend(page, ['Optimization started.'], false, undefined, [
    { type: 'optimization', data: { job_id: 'opt-browser', state: 'running', terminal: false, downloadable: false } },
    { type: 'optimization', data: completedRun },
  ]);
  let finishDownload!: () => void;
  const downloadReady = new Promise<void>(resolve => { finishDownload = resolve; });
  await page.route('**/ai/v1/sessions/browser-session/optimizations/opt-browser/xlsx', async route => {
    await downloadReady;
    await route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: workbookBytes,
    });
  });

  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Optimize it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const summary = page.locator('article').filter({ hasText: 'Optimization finished.' });
  await expect(summary).toContainText('Outcome: optimal');
  await expect(summary).toContainText('Final score: 0');
  await expect(summary).toContainText('Backend URL: http://optimizer:8000');
  await expect(summary).toContainText('Backend version: v0.4.3');
  await expect(summary).toContainText('Solver timeout: 300s');
  await expect(summary).toContainText('Backend request timeout: 30s');
  await expect(summary).toContainText('Claimed performance: 125');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await summary.locator('dl').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const downloadButton = page.getByRole('button', { name: 'Download schedule' });
  await expect(downloadButton).toBeVisible();
  await expect(downloadButton).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(downloadButton).toHaveCSS('background-color', 'rgb(4, 120, 87)');
  await downloadButton.hover();
  await expect(downloadButton).toHaveCSS('background-color', 'rgb(6, 95, 70)');

  const downloadEvent = page.waitForEvent('download');
  try {
    await downloadButton.click();
    const pending = summary.getByRole('button', { name: 'Downloading...' });
    await expect(pending).toBeDisabled();
    await expect(pending).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(pending).toHaveCSS('background-color', 'rgb(75, 85, 99)');
  } finally {
    finishDownload();
  }
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('optimized-schedule--browser.xlsx');
  expect(await readFile(await download.path())).toEqual(workbookBytes);
});

for (const touch of [false, true]) test.describe(touch ? 'phone optimizer controls' : 'desktop optimizer controls', () => {
  if (touch) test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('finishes the background optimizer early and retains timing and user intent after reload', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-29T23:00:00Z') });
    const running = {
      job_id: 'opt-finish', state: 'running', terminal: false, downloadable: false,
      created_at: '2026-10-30T00:00:00Z', started_at: '2026-10-30T00:00:10Z',
      controls: { early_completion_available: true },
    };
    const backend = await mockAiBackend(page, ['Optimization started.'], false, 'finish-token', [{ type: 'optimization', data: running }]);
    let requests = 0;
    await page.route('**/ai/v1/sessions/*/optimizations/opt-finish/finish-now', async route => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().headers().authorization).toBe('Bearer finish-token');
      requests += 1;
      if (requests === 1) {
        await route.fulfill({ status: 502, json: { detail: 'The optimizer did not accept the finish-now request.' } });
        return;
      }
      backend.publishEvent('optimization', { ...running, finish_now_requested_by: 'user', controls: { early_completion_available: false } });
      await route.fulfill({ status: 202 });
    });
    await page.goto('/ai-assistant');
    await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
    await page.getByRole('textbox', { name: 'Token for AI Assistant' }).fill('finish-token');
    await page.getByRole('checkbox', { name: /remember on this device/i }).check();
    await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Optimize this.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const finish = page.getByRole('button', { name: 'Finish now', exact: true });
    await expect(finish).toBeEnabled();
    await page.clock.pauseAt(new Date('2026-10-30T00:00:20Z'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await expect(page.getByText('Elapsed: 10s', { exact: true })).toBeVisible();
    await page.clock.runFor(2000);
    await expect(page.getByText('Elapsed: 12s', { exact: true })).toBeVisible();
    const artifactDir = path.resolve(__dirname, '../../artifacts/ai-optimizer', test.info().project.name, touch ? 'phone' : 'desktop');
    await mkdir(artifactDir, { recursive: true });
    await page.getByRole('button', { name: 'Cancel optimizer' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifactDir, 'running.png') });
    if (touch) await finish.tap(); else await finish.click();
    await expect(page.getByText('The optimizer did not accept the finish-now request.', { exact: true })).toBeVisible();
    await expect(finish).toBeEnabled();
    if (touch) await finish.tap(); else await finish.click();
    await expect(page.getByRole('button', { name: 'Finishing…', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cancel optimizer' })).toBeEnabled();
    // The button also reflects the optimistic POST state. Wait for the server
    // event in the saved snapshot before checking its persistence across reload.
    await expect.poll(() => page.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'));
      return JSON.parse(sessionStorage.getItem('nurse-scheduling-ai-conversation') ?? 'null')
        ?.activeOptimization?.finishNowRequestedBy;
    })).toBe('user');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Finishing…', exact: true })).toBeDisabled();
    await expect.poll(() => backend.hasWaitingReader()).toBe(true);
    backend.publishEvent('optimization', { ...running, state: 'completed', terminal: true, downloadable: true,
      finished_at: '2026-10-30T00:01:33Z', elapsed_seconds: 83, finish_now_requested_by: 'user',
      controls: { early_completion_available: false }, request: { timeout_seconds: 300 },
      result: { outcome: 'feasible', score: 17, solver_status: 'FEASIBLE', termination_reason: 'user_requested' } });
    await expect(page.getByRole('button', { name: 'Finishing…', exact: true })).toHaveCount(0);
    const block = page.locator('article').filter({ hasText: 'Optimization finished. Download' });
    await expect(block).toContainText('Elapsed time: 1m 23s');
    await expect(block).toContainText('Finish now requested by: user');
    await expect(block).toContainText('Termination reason: user_requested');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await block.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifactDir, 'completed.png') });
    await page.clock.runFor(3000);
    await expect(block).toContainText('Elapsed time: 1m 23s');
    expect(requests).toBe(2);
    expect(backend.messageBodies).toHaveLength(1);
  });
});

test('cancels the background optimizer from its status box without asking the agent', async ({ page }) => {
  const backend = await mockAiBackend(page, ['Optimization started.'], false, undefined, [{
    type: 'optimization', data: { job_id: 'opt-cancel', state: 'running', terminal: false, downloadable: false },
  }]);
  let cancellations = 0;
  await page.route('**/ai/v1/sessions/*/optimizations/opt-cancel/cancel', async route => {
    expect(route.request().method()).toBe('POST');
    cancellations += 1;
    backend.publishEvent('optimization', {
      job_id: 'opt-cancel', state: 'cancelled', terminal: true, downloadable: false,
    });
    await route.fulfill({ status: 202 });
  });
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Optimize this.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Optimization started.', { exact: true })).toBeVisible();
  await expect.poll(() => backend.hasWaitingReader()).toBe(true);
  await page.getByRole('button', { name: 'Cancel optimizer' }).click();

  await expect(page.getByRole('button', { name: /Cancel.*optimizer/i })).toHaveCount(0);
  await expect(page.getByText('Optimization ended with status: cancelled.', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' })).toBeEnabled();
  expect(cancellations).toBe(1);
  expect(backend.messageBodies).toHaveLength(1);
});

test('keeps an empty background reply failure visible after another message and reload', async ({ page }) => {
  const backend = await mockAiBackend(page, ['Optimization started.']);
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Optimize this.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Optimization started.', { exact: true })).toBeVisible();
  await expect.poll(() => backend.hasWaitingReader()).toBe(true);

  const reason = 'The AI provider failed (HTTP 525). Error ID: provider-123.';
  backend.publishEvent('run_start', { run_id: 'failed-review', trigger: 'optimizer' });
  backend.publishEvent('model_input', {
    run_id: 'failed-review', system: 'Review the completed optimization.',
    messages: [{ kind: 'optimizer', content: 'The optimizer finished.' }],
  });
  backend.publishEvent('error', { run_id: 'failed-review', message: reason });

  const failedReply = page.locator('article').filter({ hasText: reason });
  await expect(failedReply).toHaveCount(1);
  await expect(failedReply.getByText(reason, { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Continue.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await expect(failedReply.getByText(reason, { exact: true })).toBeVisible();
  await page.reload();
  await expect(failedReply).toHaveCount(1);
  await expect(failedReply.getByText(reason, { exact: true })).toBeVisible();
});

test('keeps multiline optimizer errors in one field in chat', async ({ page }) => {
  const error = 'Failed\nOutcome: optimal\r\nBackend version: forged';
  await mockAiBackend(page, ['Optimization started.'], false, undefined, [{
    type: 'optimization', data: {
      job_id: 'failed-run', state: 'failed', terminal: true, downloadable: false,
      error: { code: 'backend-error', message: error },
    },
  }]);
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Optimize it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const summary = page.locator('article').filter({ hasText: 'Optimization ended with status: failed.' });
  await expect(summary.locator('dt', { hasText: /^Error:$/ })).toHaveCount(1);
  await expect(summary.locator('dd').last()).toHaveText(error.replace(/\r\n/g, '\n'));
  await expect(summary.locator('dt', { hasText: /^(Outcome|Backend version):$/ })).toHaveCount(0);
});

test('renders assistant Markdown with safe images and copyable code', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockAiBackend(
    page,
    [
      '## Coverage\n\n**Alice** works Monday.\n\n',
      '| Person | Shift |\n| --- | --- |\n| Alice | D |\n\n```yaml\npeople: []\n```\n\n![tracker](https://tracker.example/pixel.png)',
    ],
  );

  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Summarize coverage.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByRole('heading', { level: 2, name: 'Coverage' })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('Alice');
  await expect(page.getByText('[Remote image omitted: tracker]')).toBeVisible();
  await expect(page.locator('article img')).toHaveCount(0);

  const codeBlock = page.locator('article pre', { hasText: 'people: []' });
  const copyButton = page.getByRole('button', { name: 'Copy code' });
  await expect(codeBlock).toContainText('people: []');
  await expect(copyButton).toBeVisible();
  const [codeBox, buttonBox] = await Promise.all([codeBlock.boundingBox(), copyButton.boundingBox()]);
  expect(codeBox).not.toBeNull();
  expect(buttonBox).not.toBeNull();
  expect(buttonBox!.x).toBeGreaterThan(codeBox!.x + codeBox!.width / 2);
  expect(await codeBlock.evaluate(element => getComputedStyle(element).paddingTop)).toBe('12px');
  await copyButton.click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('people: []');
});

test('offers a shortcut when the reader scrolls away from the latest message', async ({ page }) => {
  const longAnswer = Array.from({ length: 80 }, (_, index) => `Coverage detail ${index + 1}`).join('\n');
  await mockAiBackend(page, [longAnswer]);

  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Give detailed coverage.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const messages = page.getByRole('region', { name: 'Chat messages' });
  const composer = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(messages.getByText('Coverage detail 80')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true);
  await expect(composer).toBeInViewport();
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, -800);

  const scrollButton = page.getByRole('button', { name: 'Scroll to bottom' });
  await expect(scrollButton).toBeVisible();
  await expect(scrollButton).toHaveAttribute('title', 'Scroll to bottom');
  await expect(scrollButton).toHaveText('');
  await expect
    .poll(async () => {
      const buttonBox = await page.getByRole('group', { name: 'Chat navigation' }).boundingBox();
      return buttonBox ? buttonBox.x + buttonBox.width / 2 : null;
    })
    .toBe(page.viewportSize()!.width / 2);
  await expect(composer).toBeInViewport();
  const scrolledAwayY = await page.evaluate(() => window.scrollY);
  expect(await messages.evaluate(element => getComputedStyle(element).overflowY)).toBe('visible');
  await scrollButton.click();
  await expect(scrollButton).toBeHidden();
  await expect(composer).toBeInViewport();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrolledAwayY);
});

test('previews and sends an image attachment', async ({ page }) => {
  const captured = await mockAiBackend(page);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );

  await page.goto('/ai-assistant');
  await page.getByLabel('Attach files').setInputFiles({ name: 'ward.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByAltText('Preview of ward.png')).toBeVisible();
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('What is shown?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('The image and schedule were received.')).toBeVisible();
  expect(captured.uploadContentType).toContain('multipart/form-data');
  expect(captured.uploadBody).toContain('filename="ward.png"');
  expect(captured.messageContentType).toBe('application/json');
  expect(JSON.parse(captured.messageBody)).toEqual({ message: 'What is shown?', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE });
  // The bubbles follow the provider request: system prompt, upload event, then the question as typed.
  const cards = page.getByLabel('Chat messages').locator('article');
  await expect(cards.locator('> p:first-child')).toHaveText(['System', 'User · App - Files Uploaded', 'User', 'Assistant']);
  await expect(cards.filter({ hasText: 'User · App - Files Uploaded' }).getByRole('listitem')).toHaveText(['ward.png (0.001 KB)']);
  await expect(cards.nth(2)).toContainText('What is shown?');
  const systemPrompt = cards.nth(0).locator('details');
  await expect(systemPrompt.locator('pre')).toBeHidden();
  await systemPrompt.locator('summary').click();
  await expect(systemPrompt.locator('pre')).toHaveText('Mock system prompt');
});

test('uploads one file per request before sending the question', async ({ page }) => {
  const captured = await mockAiBackend(page);
  await page.route('**/ai/capabilities', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ file_attachments: {
      enabled: true, max_files: 32, max_bytes_per_file: 25,
      max_bytes_per_session: 200,
    } }),
  }));
  await page.goto('/ai-assistant');
  await page.getByLabel('Attach files').setInputFiles(
    ['one.txt', 'two.txt', 'three.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from('abc') })),
  );
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Read these files.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByLabel('Chat messages').getByText('The image and schedule were received.')).toBeVisible();
  expect(captured.uploadBatches).toEqual([['one.txt'], ['two.txt'], ['three.txt']]);
  expect(JSON.parse(captured.messageBody).message).toBe('Read these files.');
  await page.screenshot({ path: '../artifacts/six-hour-agents/attachment-batches.png', fullPage: true });
});

test('previews and sends arbitrary file attachments', async ({ page }) => {
  const captured = await mockAiBackend(page);

  await page.goto('/ai-assistant');
  await page.getByLabel('Attach files').setInputFiles([
    {
      name: 'staff.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,shift\nAlice,day\n'),
    },
    {
      name: 'notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 test'),
    },
    {
      name: 'coverage.custom',
      mimeType: 'application/x-custom',
      buffer: Buffer.from('custom test'),
    },
  ]);
  await expect(page.getByText('csv', { exact: true })).toBeVisible();
  await expect(page.getByText('pdf', { exact: true })).toBeVisible();
  await expect(page.getByText('custom', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Check the documents.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page.getByText('The image and schedule were received.')).toBeVisible();
  // File names stay visible while the exact app message starts collapsed.
  const upload = page.getByLabel('Chat messages').locator('article', { hasText: 'User · App - Files Uploaded' });
  await expect(upload.locator('pre')).toHaveCount(3);
  for (const entry of await upload.locator('pre').all()) await expect(entry).toBeHidden();
  await expect(upload.getByRole('listitem')).toHaveText([
    'staff.csv (0.001 KB)', 'notes.pdf (0.001 KB)', 'coverage.custom (0.001 KB)',
  ]);
  expect(captured.uploadContentType).toContain('multipart/form-data');
  expect(captured.uploadBody).toContain('name="files"');
  expect(captured.uploadBody).toContain('staff.csv');
  expect(captured.uploadBody).toContain('notes.pdf');
  expect(captured.uploadBody).toContain('coverage.custom');
  expect(captured.uploadBody).toContain('Alice,day');
  expect(JSON.parse(captured.messageBody)).toEqual({ message: 'Check the documents.', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE });
});

test('downloads and removes generated files through the ZIP controls', async ({ page }) => {
  await mockAiBackend(page, ['Files ready.'], false, undefined, [], true, [
    { type: 'download', data: { download_id: 'zip-run' } },
  ]);
  let removed = false;
  await page.route('**/ai/v1/sessions/*/downloads/zip-run', route => {
    if (route.request().method() === 'DELETE') {
      removed = true;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ contentType: 'application/zip', body: Buffer.from('captured ZIP bytes') });
  });
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Create a downloadable CSV');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download files (ZIP)' }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe('download.zip');
  expect(await readFile((await download.path())!)).toEqual(Buffer.from('captured ZIP bytes'));
  await page.getByRole('button', { name: 'Remove ZIP' }).click();
  await expect(page.getByRole('button', { name: 'Remove ZIP' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download files (ZIP)' })).toHaveCount(0);
  expect(removed).toBe(true);
  await expect(page.getByText('Files ready.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Files ready.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download files (ZIP)' })).toHaveCount(0);
});

test('shows retained uploads while the assistant response is still running', async ({ page }) => {
  const backend = await startCancelableAiBackend(true);
  await page.route('**/ai/**', route => {
    const requestUrl = new URL(route.request().url());
    return route.continue({ url: `${backend.origin}${requestUrl.pathname}${requestUrl.search}` });
  });
  try {
    await page.goto('/ai-assistant');
    await page.getByLabel('Attach files').setInputFiles({
      name: 'ward.csv', mimeType: 'text/csv', buffer: Buffer.from('name,date\nAlex,2026-10-01\n'),
    });
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Read this file');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Session files' });
    await expect(panel.getByRole('button', { name: 'Remove ward.csv' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Remove ward.csv' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(backend.wasStopped).toBe(true);
    await expect(panel.getByRole('button', { name: 'Remove ward.csv' })).toBeEnabled();
  } finally {
    await backend.close();
  }
});

test('places uploads beside desktop chat and below mobile controls and allows removal', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Workbook inspected.'], false, 'browser-ai-auth-token');
  let retained = false;
  let uploadId = '';
  await page.route('**/ai/capabilities', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ auth: { required: true, scheme: 'bearer' }, file_attachments: { enabled: true, retained: true, max_files: 8, max_bytes_per_file: 5000000, max_bytes_per_session: 200_000_000 } }),
  }));
  await page.route(/\/ai\/v1\/sessions\/[^/]+\/uploads(?:\?.*)?$/, route => {
    if (route.request().method() === 'POST') {
      retained = true;
      uploadId = new URL(route.request().url()).searchParams.get('upload_id')!;
    }
    return route.fulfill({
      contentType: 'application/json', body: JSON.stringify(retained ? [{ id: uploadId, filename: 'ward.csv', media_type: 'text/csv', bytes: 26 }] : []),
    });
  });
  await page.route('**/ai/v1/sessions/*/uploads/*', route => {
    expect(route.request().method()).toBe('DELETE');
    expect(route.request().url()).toContain(`/uploads/${uploadId}`);
    retained = false;
    return route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ai-assistant');
  await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
  await page.getByRole('textbox', { name: 'Token for AI Assistant' }).fill('browser-ai-auth-token');
  await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
  await page.getByLabel('Attach files').setInputFiles({ name: 'ward.csv', mimeType: 'text/csv', buffer: Buffer.from('name,date\nAlex,2026-10-01\n') });
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Read this file');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Workbook inspected.')).toBeVisible();
  expect(JSON.parse(captured.messageBody)).toEqual({ message: 'Read this file', message_id: expect.any(String), frontend_version: expect.any(String), frontend_timezone: FRONTEND_TIMEZONE });
  const panel = page.getByRole('complementary', { name: 'Session files' });
  await expect(panel.getByRole('button', { name: 'Remove ward.csv' })).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  const chatBox = (await page.getByRole('region', { name: 'Chat messages' }).boundingBox())!;
  expect(panelBox.x).toBeGreaterThan(chatBox.x + chatBox.width);
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const pageCenter = await page.evaluate(() => document.documentElement.clientWidth / 2);
    const fixedPanel = (await panel.boundingBox())!;
    for (const box of [
      (await page.getByRole('region', { name: 'Chat messages' }).boundingBox())!,
      (await page.locator('form', { has: page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }) }).boundingBox())!,
    ]) {
      expect(Math.abs(box.x + box.width / 2 - pageCenter)).toBeLessThanOrEqual(2);
      expect(box.x + box.width).toBeLessThanOrEqual(fixedPanel.x);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: '../artifacts/uploads-layout/desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobilePanelBox = (await panel.boundingBox())!;
  const titleBox = (await page.getByRole('heading', { name: 'AI Assistant' }).boundingBox())!;
  const exportBox = (await page.getByRole('button', { name: 'Export Chat', exact: true }).boundingBox())!;
  const tokenBox = (await page.getByRole('button', { name: 'Change token for AI Assistant' }).boundingBox())!;
  const mobileChatBox = (await page.getByRole('region', { name: 'Chat messages' }).boundingBox())!;
  expect(mobilePanelBox.y).toBeGreaterThan(titleBox.y + titleBox.height);
  expect(mobilePanelBox.y).toBeGreaterThan(exportBox.y + exportBox.height);
  expect(mobilePanelBox.y).toBeGreaterThan(tokenBox.y + tokenBox.height);
  expect(mobilePanelBox.y + mobilePanelBox.height).toBeLessThan(mobileChatBox.y);
  await page.screenshot({
    path: '../artifacts/uploads-layout/mobile.png', fullPage: true,
    style: '[aria-label="Message composer"] { visibility: hidden !important; }',
  });
  await expect(panel.getByRole('button', { name: 'Remove ward.csv' })).toBeHidden();
  await panel.getByRole('button', { name: 'Uploaded files (1)', exact: true }).click();
  await panel.getByRole('button', { name: 'Remove ward.csv' }).click();
  await expect(panel.getByText('No uploaded files.')).toBeVisible();
});

for (const { interruption, steered } of (['network pause', 'reload', 'tab switch'] as const)
  .flatMap(interruption => [false, true].map(steered => ({ interruption, steered })))) {
  test(`recovers the complete answer after a ${interruption}${steered ? ' with steering' : ''}`, async ({ page, context }) => {
    const origin = frontendOrigin();
    const authToken = 'browser-ai-auth-token';
    const messageIds: string[] = [];
    const cursors: number[] = [];
    const journal: string[] = [];
    const readers = new Set<ServerResponse>();
    let executions = 0;
    let unauthorized = 0;
    let closedReaders = 0;
    const headers = {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    const publish = (type: string, data: Record<string, unknown>) => {
      const frame = `id: ${journal.length + 1}\nevent: ${type}\ndata: ${JSON.stringify({ ...data, run_id: 'run-1' })}\n\n`;
      journal.push(frame);
      for (const reader of readers) reader.write(frame);
    };
    const complete = () => {
      publish('delta', { text: 'complete answer.' });
      publish('done', {});
    };
    const server = createServer(async (request, response) => {
      if (request.method === 'OPTIONS') { response.writeHead(204, headers).end(); return; }
      const json = (body: unknown, status = 200) => response.writeHead(status, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      if (request.url === '/ai/capabilities') {
        json({
          auth: { required: true, scheme: 'bearer' },
          file_attachments: { enabled: true, retained: true, max_files: 8, max_bytes_per_file: 5000000, max_bytes_per_session: 200_000_000 },
          session_retention_seconds: 2592000,
        });
        return;
      }
      // Hosted deployments require the token on every session request, including reload recovery.
      if (request.url?.startsWith('/ai/v1/sessions') && request.headers.authorization !== `Bearer ${authToken}`) {
        unauthorized += 1;
        request.resume();
        json({ detail: 'Backend credentials are invalid.' }, 401);
        return;
      }
      if (request.url === '/ai/v1/sessions' && request.method === 'POST') { request.resume(); json({ id: 'replay-session' }, 201); return; }
      if (request.url === '/ai/v1/sessions/replay-session') { json({ expires_in_seconds: 2592000 }); return; }
      if (request.url === '/ai/v1/sessions/replay-session/uploads') { json([]); return; }
      if (request.url === '/ai/v1/sessions/replay-session/events') {
        const cursor = Number(request.headers['last-event-id'] ?? 0);
        cursors.push(cursor);
        response.writeHead(200, { ...headers, 'Cache-Control': 'no-cache', 'Content-Type': 'text/event-stream' });
        response.flushHeaders();
        journal.slice(cursor).forEach(frame => response.write(frame));
        readers.add(response);
        response.on('close', () => { readers.delete(response); closedReaders += 1; });
        return;
      }
      if (request.url === '/ai/v1/sessions/replay-session/messages') {
        let body = '';
        try { for await (const chunk of request) body += chunk; } catch { return; }
        const sent = JSON.parse(body) as { message_id: string };
        messageIds.push(sent.message_id);
        if (messageIds.length > 1) { json({ run_id: 'run-1' }, 202); return; }
        executions += 1;
        publish('run_start', { trigger: 'user' });
        publish('model_input', { system: 'Policy', schedule_spec_yaml: '',
          messages: [{ kind: 'question', content: 'Continue while disconnected' }] });
        publish('delta', { text: 'First part and ' });
        // The run is accepted, but its acknowledgement is lost. The browser asks again with the same ID.
        response.destroy();
        return;
      }
      request.resume();
      response.writeHead(404, headers).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai`;
    try {
      await page.addInitScript(value => localStorage.setItem('nurse-scheduling-ai-server', value), endpoint);
      await page.goto('/ai-assistant');
      await page.getByRole('button', { name: 'Enter token for AI Assistant' }).click();
      await page.getByRole('textbox', { name: 'Token for AI Assistant' }).fill(authToken);
      await page.getByRole('checkbox', { name: /remember on this device/i }).check();
      await page.getByRole('button', { name: 'Save token for AI Assistant' }).click();
      await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Continue while disconnected');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText('First part and', { exact: true })).toBeVisible();
      await expect.poll(() => messageIds.length).toBe(2);
      if (steered) {
        publish('steering', { message_id: 'queued-1', message: 'Compare Tuesday.' });
        publish('delta', { text: 'Steered part and ' });
        await expect(page.getByText('Compare Tuesday.', { exact: true })).toBeVisible();
        await expect(page.getByText('Steered part and', { exact: true })).toBeVisible();
      }
      const closedBeforeInterruption = closedReaders;
      if (interruption === 'network pause') {
        await context.setOffline(true);
        // Offline emulation can leave an open stream running, so close it at the server.
        for (const reader of readers) reader.destroy();
        complete();
        await context.setOffline(false);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
      } else if (interruption === 'tab switch') {
        const dialogs: string[] = [];
        page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.accept().catch(() => {}); });
        await page.getByRole('button', { name: '1. Dates', exact: true }).click();
        await expect(page).toHaveURL(/\/dates$/);
        expect(dialogs).toEqual([]);
        complete();
        await page.getByRole('button', { name: '12. AI Assistant', exact: true }).click();
      } else {
        await page.reload();
        complete();
      }
      await expect.poll(() => closedReaders).toBeGreaterThan(closedBeforeInterruption);
      await expect(page.getByText(`${steered ? 'Steered' : 'First'} part and complete answer.`, { exact: true })).toBeVisible();
      if (steered) {
        await expect(page.getByText('First part and', { exact: true })).toHaveCount(1);
        await expect(page.getByText('Compare Tuesday.', { exact: true })).toHaveCount(1);
      }
      await expect(page.getByRole('region', { name: 'Chat messages' }).getByText('Continue while disconnected', { exact: true })).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
      expect(executions).toBe(1);
      expect(unauthorized).toBe(0);
      expect(new Set(messageIds).size).toBe(1);
      const acceptedSpec = await page.evaluate(() => {
        window.dispatchEvent(new Event('pagehide'));
        const saved = JSON.parse(sessionStorage.getItem('nurse-scheduling-ai-conversation')!);
        return saved.messages.find((message: { role: string }) => message.role === 'assistant').scheduleSpecYaml;
      });
      expect(acceptedSpec).toBe('');
      // The reconnecting reader continued from its saved cursor instead of replaying everything.
      expect(cursors.at(-1)).toBeGreaterThanOrEqual(steered ? 5 : 3);
    } finally {
      await context.setOffline(false);
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}

test('keeps phone chat readable and the growing composer clear of the last reply', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockAiBackend(page, ['Final reply for phone layout.']);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(input).toBeEnabled();
  const composer = page.getByRole('form', { name: 'Message composer' });
  expect((await composer.boundingBox())!.width).toBeGreaterThanOrEqual(328);
  const versions = page.getByRole('group', { name: 'AI versions' });
  const privacy = page.getByRole('link', { name: 'Privacy Policy', exact: true });
  const settings = page.getByRole('button', { name: 'Chat details and settings', exact: true });
  await expect(privacy).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request beta access' })).toBeVisible();
  await expect(page.getByText('When a response finishes', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Frontend and backend versions do not match', { exact: false })).toBeVisible();
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  expect((await versions.boundingBox())!.y).toBeLessThan((await privacy.boundingBox())!.y);
  expect((await privacy.boundingBox())!.y).toBeLessThan((await settings.boundingBox())!.y);
  await settings.click();
  await expect(page.getByRole('checkbox', { name: 'Show reasoning' })).toBeVisible();
  await settings.click();
  await expect(page.getByRole('checkbox', { name: 'Show reasoning' })).not.toBeVisible();
  await expect(versions).toBeVisible();
  await input.fill('Question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const reply = page.getByText('Final reply for phone layout.', { exact: true });
  await expect(reply).toBeVisible();
  await input.fill(Array.from({ length: 8 }, (_, i) => `Draft line ${i + 1}`).join('\n'));
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }));
  await expect.poll(async () => {
    const replyBox = (await reply.boundingBox())!;
    const composerBox = (await composer.boundingBox())!;
    return replyBox.y + replyBox.height <= composerBox.y;
  }).toBe(true);
  for (const width of [390, 844, 1440]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await expect(page.getByRole('group', { name: 'AI versions' })).toBeVisible();
});

test.describe('phone chat keyboard', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('inserts a newline with Enter and sends with the button', async ({ page }) => {
    const requests = await mockAiBackend(page, ['Phone reply.']);
    await page.goto('/ai-assistant');
    const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
    await expect(input).toBeEnabled();
    // Phone keyboards provide dictation, so the page omits its own microphone.
    await expect(page.getByRole('button', { name: 'Start dictation' })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Privacy Policy', exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'AI versions' })).toBeVisible();
    await expect(page.getByText('Frontend and backend versions do not match', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: '../artifacts/ai-chat-setup-phone.png' });
    await input.fill('First line');
    await input.press('End');
    await input.press('Enter');
    await input.pressSequentially('Second line');
    await expect(input).toHaveValue('First line\nSecond line');
    expect(requests.messageBodies).toHaveLength(0);
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(page.getByText('Phone reply.', { exact: true })).toBeVisible();
    const usage = page.getByText('Context 25.0% used', { exact: true });
    await expect(usage).toBeVisible();
    expect(await usage.evaluate(element => element.closest('details'))).toBeNull();
  });
});

test('keeps the composer above a reduced visual viewport and ignores pinch zoom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  });
  await mockAiBackend(page);
  await page.goto('/ai-assistant');
  const input = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await expect(input).toBeEnabled();
  await input.focus();
  const composer = page.getByRole('form', { name: 'Message composer' });
  await page.evaluate(() => {
    Object.assign(visualViewport!, { height: 444, offsetTop: 20 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => {
    const box = (await composer.boundingBox())!;
    return Math.round(box.y + box.height);
  }).toBe(464);
  await page.evaluate(() => {
    Object.assign(visualViewport!, { scale: 2 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(composer).toHaveCSS('bottom', '0px');
});


test('locks the model and changes reasoning during streaming for future runs and reload', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Selected model answered.'], false, undefined, [], true, [], {
    default_model: 'fast', models: [
      { id: 'fast', name: 'Fast', context_tokens: null, default_reasoning: 'default', reasoning_options: [{ id: 'default', label: 'Default' }] },
      { id: 'deep', name: 'Deep', context_tokens: 32000, default_reasoning: 'off', reasoning_options: [
        { id: 'off', label: 'Off' }, { id: 'high', label: 'High' },
      ] },
    ],
  });
  captured.holdNextTurn();
  await page.goto('/ai-assistant');
  await page.getByLabel('AI model').selectOption('deep');
  await expect(page.getByLabel('Reasoning', { exact: true })).toHaveValue('off');
  await expect(page.getByLabel('Reasoning', { exact: true }).locator('option')).toHaveText(['Off', 'High']);
  await page.getByLabel('Reasoning', { exact: true }).selectOption('high');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('First question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Selected model answered.')).toBeVisible();
  expect(JSON.parse(captured.messageBodies[0]).selection).toEqual({ model: 'deep', reasoning: 'high' });
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(page.getByLabel('AI model')).toBeDisabled();
  await expect(page.getByLabel('Reasoning', { exact: true })).toBeEnabled();
  await page.getByLabel('Reasoning', { exact: true }).selectOption('off');
  await expect.poll(() => captured.modelSelections.at(-1)).toEqual({ model: 'deep', reasoning: 'off' });
  await expect(page.getByLabel('AI model')).toBeDisabled();
  await expect(page.getByText('Model fixed for this conversation. Reasoning changes apply to future runs.')).toBeVisible();
  await page.screenshot({ path: '../artifacts/model-locked.png', fullPage: true });
  expect(JSON.parse(captured.messageBodies[0]).selection).toEqual({ model: 'deep', reasoning: 'high' });
  await expect(page.getByLabel('Reasoning', { exact: true })).toHaveValue('off');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Next question');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).press('Enter');
  await expect(page.getByText('Queued for steering')).toBeVisible();
  captured.finishTurn();
  await expect.poll(() => captured.messageBodies.length).toBe(2);
  expect(JSON.parse(captured.messageBodies[1]).selection).toEqual({ model: 'deep', reasoning: 'off' });
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden();
  await page.reload();
  await expect(page.getByLabel('AI model')).toHaveValue('deep');
  await expect(page.getByLabel('AI model')).toBeDisabled();
  await expect(page.getByLabel('Reasoning', { exact: true })).toBeEnabled();
});


test('keeps the model editable until the server accepts a message', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Accepted answer.'], false, undefined, [], true, [], {
    default_model: 'fast', models: [
      { id: 'fast', name: 'Fast', context_tokens: null, default_reasoning: 'default', reasoning_options: [{ id: 'default', label: 'Default' }] },
      { id: 'deep', name: 'Deep', context_tokens: 32000, default_reasoning: 'off', reasoning_options: [{ id: 'off', label: 'Off' }] },
    ],
  });
  let rejected = false;
  await page.route('**/ai/v1/sessions/browser-session/messages', async route => {
    if (rejected || route.request().method() !== 'POST') return route.fallback();
    rejected = true;
    await route.fulfill({
      status: 503, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Origin': frontendOrigin() },
      body: JSON.stringify({ detail: 'The AI service is busy. Try again later.' }),
    });
  });
  await page.goto('/ai-assistant');
  const composer = page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' });
  await composer.fill('First question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('The AI service is busy. Try again later.').first()).toBeVisible();
  await expect(page.getByLabel('AI model')).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Chat messages' }).getByText('First question', { exact: true })).toBeVisible();
  await expect(page.getByLabel('AI model')).toBeEnabled();
  await page.getByLabel('AI model').selectOption('deep');
  await expect.poll(() => captured.modelSelections.at(-1)).toEqual({ model: 'deep', reasoning: 'off' });
  await composer.fill('Second question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Accepted answer.')).toBeVisible();
  expect(JSON.parse(captured.messageBodies[0]).selection).toEqual({ model: 'deep', reasoning: 'off' });
  await expect(page.getByLabel('AI model')).toBeDisabled();
});


test('follows the saved model lock after a question stops before its run starts', async ({ page }) => {
  const captured = await mockAiBackend(page, ['Accepted answer.'], false, undefined, [], true, [], {
    default_model: 'fast', models: [
      { id: 'fast', name: 'Fast', context_tokens: null, default_reasoning: 'default', reasoning_options: [{ id: 'default', label: 'Default' }] },
      { id: 'deep', name: 'Deep', context_tokens: 32000, default_reasoning: 'off', reasoning_options: [{ id: 'off', label: 'Off' }] },
    ],
  });
  let accepted = false;
  await page.route('**/ai/v1/sessions/browser-session/messages', async route => {
    if (accepted || route.request().method() !== 'POST') return route.fallback();
    accepted = true;
    // The server accepted the question, but Stop arrived before its run started, so the model stays unlocked.
    captured.publishEvent('stopped', { run_id: 'never-started' });
    await route.fulfill({
      status: 202, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Origin': frontendOrigin() },
      body: JSON.stringify({ run_id: 'never-started' }),
    });
  });
  await page.goto('/ai-assistant');
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('First question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Stopped before completion.')).toBeVisible();
  await expect(page.getByLabel('AI model')).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Chat messages' }).getByText('First question', { exact: true })).toBeVisible();
  await expect(page.getByLabel('AI model')).toBeEnabled();
});


for (const [cost, display] of [['0.0123', '$0.0123'], ['4.45E-322', '<$0.000001']]) {
  test(`keeps conversation cost ${cost} across reload and shows call usage`, async ({ page }) => {
    await mockAiBackend(page, ['Costed answer.'], false, undefined, [], true, [
      { type: 'model_selection', data: { model: 'deep', reasoning: 'high' } },
      { type: 'provider_call', data: { call_id: 'call-one', model: 'deep', reasoning: 'high', status: 'reported',
        cost_usd: cost, provider_call_id: 'gateway-one', response_model: 'deep', streaming_seconds: 0.2, time_to_first_output_seconds: 0.5,
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, reasoning_tokens: 10 } } },
      { type: 'provider_call', data: { call_id: 'call-one', model: 'deep', reasoning: 'high', status: 'reported',
        cost_usd: cost, provider_call_id: 'gateway-one', response_model: 'deep', streaming_seconds: 0.2, time_to_first_output_seconds: 0.5,
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, reasoning_tokens: 10 } } },
      { type: 'cost_summary', data: { conversation: { usd: cost, calls: 1, pending: 0, unavailable: 0, streaming: { calls: 1, output_tokens: 20, seconds: 0.2 } },
        run: { usd: cost, calls: 1, pending: 0, unavailable: 0, streaming: { calls: 1, output_tokens: 20, seconds: 0.2 } } } },
    ]);
    await page.goto('/ai-assistant');
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Cost question');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText(`Est. cost: ${display}`)).toBeVisible();
    const conversationCost = page.getByText(`Est. cost: ${display}`, { exact: true });
    await expect(conversationCost).toBeVisible();
    await expect(conversationCost).toHaveAttribute('title', /Estimated LLM cost across this conversation/);
    expect(await page.getByText(/^Context /).evaluate((element, footerText) => {
      const cost = [...document.querySelectorAll('span')].find(node => node.textContent?.trim() === footerText);
      return !!cost && element.closest('p') === cost.closest('p')
        && !element.closest('details')
        && !!(element.compareDocumentPosition(cost) & Node.DOCUMENT_POSITION_FOLLOWING);
    }, `Est. cost: ${display}`)).toBe(true);
    await expect(page.getByText('deep · high', { exact: true })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Show turn details' }).uncheck();
    await expect(page.getByText(/^Turn details ·/)).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Show models', exact: true }).uncheck();
    await expect(page.getByText('deep · high', { exact: true })).toHaveCount(0);
    await expect(conversationCost).toBeVisible();
    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Show turn details' })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Show models', exact: true })).not.toBeChecked();
    await expect(page.getByText(/^Turn details ·/)).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Show turn details' }).check();
    await page.getByRole('checkbox', { name: 'Show models', exact: true }).check();
    await expect(page.getByText('deep · high', { exact: true })).toBeVisible();
    await page.getByText(`Turn details · ${display.startsWith('<') ? display : '~' + display} · 100 tok/s · 1 call`).click();
    await expect(page.getByText('Call: gateway-one')).toHaveCount(1);
    await expect(page.getByText(/Reasoning \(included in output\): 10/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(`Est. cost: ${display}`)).toBeVisible();
    await expect(page.getByText(`Turn details · ${display.startsWith('<') ? display : '~' + display} · 100 tok/s · 1 call`)).toBeVisible();
  });
}

test('keeps pending reasoning when language changes in another tab', async ({ page, context }) => {
  const captured = await mockAiBackend(page, ['Answer complete.'], false, undefined, [], true, [], {
    default_model: 'fast', models: [{ id: 'fast', name: 'Fast', context_tokens: 32000,
      default_reasoning: 'default', reasoning_options: [{ id: 'default', label: 'Default' }, { id: 'high', label: 'High' }] }],
  });
  await page.goto('/ai-assistant');
  await expect(page.getByLabel('AI model')).toBeEnabled();
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('First question');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Answer complete.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Reasoning', { exact: true })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill('Next question');
  let finishSave!: () => void;
  const savePending = new Promise<void>(resolve => { finishSave = resolve; });
  await page.route('**/v1/sessions/browser-session/model-selection', async route => {
    if (route.request().method() === 'PUT') await savePending;
    await route.fallback();
  });
  const started = page.waitForRequest(request => request.url().endsWith('/model-selection') && request.method() === 'PUT');
  await page.getByLabel('Reasoning', { exact: true }).selectOption('high');
  await started;
  const settings = await selectLanguageInNewTab(context, 'zh-TW');
  await expect(page.getByLabel('推理', { exact: true })).toBeVisible();
  await settings.close();
  await expect(page.getByRole('button', { name: '傳送', exact: true })).toBeDisabled();
  const saved = page.waitForResponse(response => response.url().endsWith('/model-selection') && response.request().method() === 'PUT');
  finishSave();
  await saved;
  await expect.poll(() => captured.modelSelections.at(-1)?.reasoning).toBe('high');
  await expect(page.getByLabel('推理', { exact: true })).toHaveValue('high');
  await expect(page.getByRole('button', { name: '傳送', exact: true })).toBeEnabled();
});

test('localizes AI cost and retention details while preserving reply text', async ({ page }) => {
  const summary = { usd: '0.0123', calls: 1, pending: 0, unavailable: 0,
    streaming: { calls: 1, output_tokens: 20, seconds: 0.2 } };
  await mockAiBackend(page, ['Costed answer.'], false, undefined, [], true, [
    { type: 'cost_summary', data: { conversation: { ...summary, calls: 2, unavailable: 1 }, run: summary } },
  ]);
  await page.addInitScript(() => localStorage.setItem('nurse-scheduling-language', 'zh-TW'));
  await page.goto('/ai-assistant');
  await expect(page.getByText(/對話工作階段將在.*天.*未使用後到期/)).toBeVisible();
  await page.getByRole('textbox', { name: '詢問目前的排班設定' }).fill('Cost this reply.');
  await page.getByRole('button', { name: '傳送', exact: true }).click();
  await expect(page.getByText('Costed answer.', { exact: true })).toBeVisible();
  await page.getByText('此輪詳細資料 · ~$0.0123 · 100 tok/s · 1 次呼叫', { exact: true }).click();
  await expect(page.getByText('預估費用：$0.0123', { exact: true })).toBeVisible();
  await expect(page.getByText('已測量 1 次呼叫中的 1 次串流速度。', { exact: true })).toBeVisible();
  await expect(page.getByText('預估費用：$0.0123 · 1 次費用無法取得', { exact: true })).toBeVisible();
});
