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

// This code is mostly AI generated.

import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, Page, Route, test } from '@playwright/test';
import { createMockXlsxBuffer } from '../e2e/helpers';

const README_IMAGES = path.join(__dirname, '../../docs/content/assets/images/readme');
const APP_VERSION = process.env.APP_VERSION_OVERRIDE ?? '';
const EXAMPLE_NAME = 'large-ward-with-87-people-2025-11.yaml';
const EXAMPLE_YAML = readFileSync(path.join(__dirname, '../public/examples', EXAMPLE_NAME), 'utf8')
  .replace(/^appVersion: .*$/m, `appVersion: ${APP_VERSION}`);

const UPDATED_EXAMPLE_YAML = EXAMPLE_YAML.replace(
  "    person: [P12]\n    date: ['27', '28', '29', '30']\n    shiftType: [OFF]\n    weight: 11000000000",
  "    person: [P12]\n    date: ['15', '27', '28', '29', '30']\n    shiftType: [OFF]\n    weight: 11000000000",
);

const SITE_ORIGIN = 'https://nursescheduling.org';
const EXPORT_DIR = path.join(__dirname, '../out');
const BACKEND_URL = /^(http:\/\/localhost:8000|https:\/\/api(-secondary)?\.nursescheduling\.org)\//;
const FIXED_TIME = new Date('2026-08-05T07:32:19Z');
const JOB_ID = 'job_87ward20251101cp_sat_90s_run01';
const WORKBOOK_NAME = 'large-ward-with-87-people-2025-11.xlsx';
const SESSION_ID = 'readme-demo-session';
const RUN_ID = 'readme-demo-run-1';

const CAPTURE_CSS = `
  * { font-family: "Liberation Sans", Arial, Helvetica, sans-serif !important; transition: none !important; }
  code, kbd, pre, samp, .font-mono, .font-mono * { font-family: "Liberation Mono", "Courier New", monospace !important; }
`;

const CORS_HEADERS = {
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Last-Event-ID',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Origin': SITE_ORIGIN,
  'Access-Control-Expose-Headers': 'Content-Disposition',
};

// Sampled incumbent progress from a real 90-second CP-SAT solve of large-ward-with-87-people-2025-11.yaml.
const REAL_WARD_PROGRESS = [
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -88786765242161, elapsedSeconds: 3.611, solutionIndex: 1, alertCount: 1004 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -83776565162252, elapsedSeconds: 4.994, solutionIndex: 2, alertCount: 994 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -80775565160352, elapsedSeconds: 9.038, solutionIndex: 4, alertCount: 990 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -72752775984714, elapsedSeconds: 11.03, solutionIndex: 5, alertCount: 973 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -70737675940821, elapsedSeconds: 15.123, solutionIndex: 7, alertCount: 958 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: -47740174341534, elapsedSeconds: 19.428, solutionIndex: 9, alertCount: 771 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 884206394297, elapsedSeconds: 22.889, solutionIndex: 11, alertCount: 1285 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 998517336384, elapsedSeconds: 26.263, solutionIndex: 13, alertCount: 1268 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 1039417341385, elapsedSeconds: 28.156, solutionIndex: 14, alertCount: 1229 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 1902116721723, elapsedSeconds: 34.387, solutionIndex: 17, alertCount: 907 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 1937816720327, elapsedSeconds: 36.642, solutionIndex: 18, alertCount: 892 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 1944516724877, elapsedSeconds: 42.551, solutionIndex: 21, alertCount: 879 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 1953616724874, elapsedSeconds: 48.844, solutionIndex: 24, alertCount: 875 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2164038762729, elapsedSeconds: 50.849, solutionIndex: 25, alertCount: 820 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2176527756948, elapsedSeconds: 55.949, solutionIndex: 28, alertCount: 814 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2490771729814, elapsedSeconds: 58.82, solutionIndex: 30, alertCount: 726 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2507960731422, elapsedSeconds: 67.089, solutionIndex: 36, alertCount: 718 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2532760738518, elapsedSeconds: 71.329, solutionIndex: 39, alertCount: 714 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2606482720098, elapsedSeconds: 77.306, solutionIndex: 43, alertCount: 691 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 2611582721101, elapsedSeconds: 84.27, solutionIndex: 47, alertCount: 688 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 3923725797040, elapsedSeconds: 86.235, solutionIndex: 48, alertCount: 188 },
  { source: 'ortools/cp-sat:solution-callback', currentBestScore: 3923725798040, elapsedSeconds: 88.105, solutionIndex: 49, alertCount: 188 },
];

const AI_QUESTION = 'Check our night-shift staffing requirements and add a strong OFF request for P12 on November 15.';

const AI_REPLY = [
  '### Night-shift staffing requirements',
  '',
  '| Shift | Required | Preferred | Qualified group | Dates |',
  '| --- | --- | --- | --- | --- |',
  '| `N+` | 3 | None | `Senior Nurses` | `ALL` |',
  '| `N` | 12 | 13 | `All Nurses w/o Students` | `ALL` |',
  '',
  '### Updated Schedule Spec',
  '',
  '- Added date `15` (Sat, Nov 15) to **P12**\'s strong `OFF` request (`weight: 11,000,000,000`), matching this ward\'s strong-request priority.',
  '- Validated the updated Schedule Spec and applied it to your browser. Use **Undo** in the tab bar to revert.',
].join('\n');

const AI_EVENTS: Array<[string, Record<string, unknown>]> = [
  ['run_start', { run_id: RUN_ID, trigger: 'user' }],
  ['model_input', {
    run_id: RUN_ID,
    system: 'You help inspect and update the current Schedule Spec.',
    messages: [{ kind: 'question', content: AI_QUESTION }],
    schedule_spec_yaml: EXAMPLE_YAML,
  }],
  ['tool_start', {
    run_id: RUN_ID,
    tool_call_id: 'call-read',
    name: 'read',
    arguments: JSON.stringify({ path: 'schedule_spec.yaml' }),
  }],
  ['tool', {
    run_id: RUN_ID,
    tool_call_id: 'call-read',
    name: 'read',
    arguments: JSON.stringify({ path: 'schedule_spec.yaml' }),
    result: 'Read 87 people, 30 dates, 11 shift types, and 184 preferences.',
    ok: true,
  }],
  ['tool_start', {
    run_id: RUN_ID,
    tool_call_id: 'call-edit',
    name: 'edit',
    arguments: JSON.stringify({
      path: 'schedule_spec.yaml',
      oldText: "date: ['27', '28', '29', '30']",
      newText: "date: ['15', '27', '28', '29', '30']",
    }),
  }],
  ['tool', {
    run_id: RUN_ID,
    tool_call_id: 'call-edit',
    name: 'edit',
    arguments: JSON.stringify({
      path: 'schedule_spec.yaml',
      oldText: "date: ['27', '28', '29', '30']",
      newText: "date: ['15', '27', '28', '29', '30']",
    }),
    result: 'Updated schedule_spec.yaml.',
    ok: true,
    schedule_spec_check: { ok: true, text: 'Schedule Spec is valid.' },
  }],
  ['delta', { run_id: RUN_ID, text: AI_REPLY }],
  ['schedule_spec_applied', {
    run_id: RUN_ID,
    schedule_spec_yaml: UPDATED_EXAMPLE_YAML,
    diff: "-    date: ['27', '28', '29', '30']\n+    date: ['15', '27', '28', '29', '30']",
    replaced_queued_schedule_spec: false,
  }],
  ['response_end', { run_id: RUN_ID, stop_reason: 'stop' }],
  ['context_usage', {
    run_id: RUN_ID,
    used_chars: 18420,
    max_chars: 200000,
    used_tokens: 6140,
    max_tokens: 200000,
    estimated: false,
  }],
  ['done', { run_id: RUN_ID }],
];

function exportedFile(pathname: string): string | null {
  const relative = decodeURIComponent(pathname).replace(/\/$/, '/index');
  for (const candidate of [relative, `${relative}.html`]) {
    const file = path.join(EXPORT_DIR, candidate);
    if (file.startsWith(EXPORT_DIR) && existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

function fulfillJson(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function wardJob(completed: boolean) {
  const latest = REAL_WARD_PROGRESS.at(-1)!;
  return {
    id: JOB_ID,
    state: completed ? 'completed' : 'queued',
    terminal: completed,
    queue_position: completed ? null : 1,
    result: completed
      ? { outcome: 'feasible', score: latest.currentBestScore, solver_status: 'FEASIBLE', termination_reason: 'timeout' }
      : null,
    error: null,
    controls: { cancellable: !completed, early_completion_available: !completed },
    links: {
      self: `/optimize/${JOB_ID}`,
      events: `/optimize/${JOB_ID}/events`,
      cancellation: `/optimize/${JOB_ID}/cancel`,
      early_completion: `/optimize/${JOB_ID}/finish-now`,
      schedule: completed ? `/optimize/${JOB_ID}/xlsx` : null,
    },
  };
}

async function mockBackend(route: Route, pathname: string, aiMessageSent: { value: boolean }) {
  const method = route.request().method();
  if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS_HEADERS });
  if (pathname === '/info') {
    return fulfillJson(route, {
      status: 'ready',
      service_name: 'nurse-scheduling-api',
      api_version: '0.2.0',
      app_version: APP_VERSION,
      auth: { required: false, scheme: 'bearer' },
      jobs: { running: 0, queued: 0, cancelling: 0 },
      workers: { online: 1 },
    });
  }
  if (pathname === '/optimize/options') {
    return fulfillJson(route, {
      schema_version: 'alpha',
      solver: {
        default: 'ortools/cp-sat',
        choices: [{
          value: 'ortools/cp-sat',
          label: 'OR-Tools | CP-SAT',
          compute: 'cpu',
          timeout: { default: 300, minimum: 1, maximum: 3600 },
          controls: { cancel_running: true, finish_now: true },
        }],
      },
      prettify: { default: true },
    });
  }
  if (pathname === '/schedule_spec/optimize' && method === 'POST') return fulfillJson(route, wardJob(false));
  if (pathname === `/optimize/${JOB_ID}`) return fulfillJson(route, wardJob(true));
  if (pathname === `/optimize/${JOB_ID}/events`) {
    const body = [
      ...REAL_WARD_PROGRESS.map(point => `event: job.progressed\ndata: ${JSON.stringify(point)}\n\n`),
      `event: job.state_changed\ndata: ${JSON.stringify({ state: 'completed', terminal: true })}\n\n`,
    ].join('');
    return route.fulfill({ status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'text/event-stream' }, body });
  }
  if (pathname === `/optimize/${JOB_ID}/xlsx`) {
    return route.fulfill({
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Disposition': `attachment; filename="${WORKBOOK_NAME}"`,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: await createMockXlsxBuffer(),
    });
  }
  if (pathname === '/ai/capabilities') {
    return fulfillJson(route, {
      app_version: APP_VERSION,
      auth: { required: false, scheme: 'bearer' },
      saved_chat_export: true,
      session_retention_seconds: 2_592_000,
      file_attachments: { enabled: true, retained: false, max_files: 8, max_bytes_per_file: 5_000_000, max_bytes_per_session: 200_000_000 },
    });
  }
  if (pathname === '/ai/v1/sessions' && method === 'POST') {
    return fulfillJson(route, { id: SESSION_ID, expires_in_seconds: 2_592_000 }, 201);
  }
  if (pathname === `/ai/v1/sessions/${SESSION_ID}/messages` && method === 'POST') {
    aiMessageSent.value = true;
    return fulfillJson(route, { run_id: RUN_ID }, 202);
  }
  if (pathname === `/ai/v1/sessions/${SESSION_ID}/events`) {
    const lastId = Number(route.request().headers()['last-event-id'] ?? 0);
    const events = aiMessageSent.value
      ? AI_EVENTS.map(([type, data], index) => ({ id: index + 1, type, data })).filter(item => item.id > lastId)
      : [];
    const body = events.map(item => `id: ${item.id}\nevent: ${item.type}\ndata: ${JSON.stringify(item.data)}\n\n`).join('');
    return route.fulfill({ status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'text/event-stream' }, body });
  }
  if (pathname.startsWith(`/ai/v1/sessions/${SESSION_ID}`)) {
    return fulfillJson(route, { expires_in_seconds: 2_592_000 });
  }
  return route.fulfill({ status: 404, headers: CORS_HEADERS });
}

async function upload(page: Page, text: string, name: string) {
  await page.goto('/save-and-load');
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/yaml', buffer: Buffer.from(text) });
  await expect(page.getByRole('status', { name: 'YAML import summary' })).toBeVisible();
}

async function pinServerLatency(page: Page) {
  await page.waitForFunction(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/^ · \d+ ms$/.test(node.textContent ?? '')) {
        node.textContent = ' · 24 ms';
        count += 1;
      }
    }
    return count === 2;
  });
}

test.describe('README screenshots', () => {
  test.beforeAll(() => {
    mkdirSync(README_IMAGES, { recursive: true });
  });

  test('optimize and export with incumbent progress', async ({ page }) => {
    const aiMessageSent = { value: false };
    await page.setViewportSize({ width: 1440, height: 1132 });
    await page.clock.setFixedTime(FIXED_TIME);
    await page.addInitScript(css => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      });
    }, CAPTURE_CSS);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === SITE_ORIGIN) {
        const file = exportedFile(url.pathname);
        return file ? route.fulfill({ path: file }) : route.fulfill({ status: 404, path: path.join(EXPORT_DIR, '404.html') });
      }
      if (url.hostname === 'api.github.com') {
        return fulfillJson(route, url.pathname.endsWith('/tags') ? [{ name: APP_VERSION }] : []);
      }
      if (BACKEND_URL.test(url.href)) return mockBackend(route, url.pathname, aiMessageSent);
      return route.abort();
    });

    await upload(page, EXAMPLE_YAML, EXAMPLE_NAME);
    await page.goto('/optimize-and-export');
    const optimize = page.getByRole('button', { name: 'Optimize and Download', exact: true });
    await expect(optimize).toBeEnabled();
    await pinServerLatency(page);
    await page.locator('label', { hasText: 'Solver Timeout' })
      .locator('xpath=following-sibling::*[1]/descendant-or-self::input').first().fill('90');
    await optimize.click();
    await expect(page.getByText('Schedule optimized and downloaded successfully!')).toBeVisible();
    await expect(page.getByTestId('optimization-progress-chart')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(README_IMAGES, 'optimize-and-export.png'),
      animations: 'disabled',
      caret: 'hide',
    });
  });

  test('AI Assistant conversation', async ({ page }) => {
    const aiMessageSent = { value: false };
    await page.setViewportSize({ width: 1280, height: 1010 });
    await page.clock.setFixedTime(FIXED_TIME);
    await page.addInitScript(css => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      });
    }, CAPTURE_CSS);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === SITE_ORIGIN) {
        const file = exportedFile(url.pathname);
        return file ? route.fulfill({ path: file }) : route.fulfill({ status: 404, path: path.join(EXPORT_DIR, '404.html') });
      }
      if (url.hostname === 'api.github.com') {
        return fulfillJson(route, url.pathname.endsWith('/tags') ? [{ name: APP_VERSION }] : []);
      }
      if (BACKEND_URL.test(url.href)) return mockBackend(route, url.pathname, aiMessageSent);
      return route.abort();
    });

    await upload(page, EXAMPLE_YAML, EXAMPLE_NAME);
    await page.goto('/ai-assistant');
    await expect(page.getByText(/^online$/i)).toBeVisible();
    await page.getByRole('textbox', { name: 'Ask about the current Schedule Spec' }).fill(AI_QUESTION);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Night-shift staffing requirements')).toBeVisible();
    await expect(page.getByText('Schedule Spec check passed')).toBeVisible();
    // Scroll the page so the user question, full assistant response, and applied-change notice sit cleanly in frame.
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      const userArticle = Array.from(document.querySelectorAll('article')).find(el =>
        el.textContent?.includes('Check our night-shift staffing requirements'));
      if (userArticle) {
        const top = userArticle.getBoundingClientRect().top + window.scrollY - 84;
        window.scrollTo(0, Math.max(0, top));
      }
    });
    await page.screenshot({
      path: path.join(README_IMAGES, 'ai-assistant.png'),
      animations: 'disabled',
      caret: 'hide',
    });
  });
});
