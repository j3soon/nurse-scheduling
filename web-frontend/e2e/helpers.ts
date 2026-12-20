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

import { BrowserContext, expect, Page, Route } from '@playwright/test';
import ExcelJS from 'exceljs';

const STORAGE_KEY = 'nurse-scheduling-spec';
const OPTIMIZE_SERVER_STORAGE_KEY = 'nurse-scheduling-optimize-server-options';
const WORKER_NAMESPACE_KEY = '__PLAYWRIGHT_WORKER_NAMESPACE__';

type StoredState = {
  apiVersion: string;
  description: string;
  dates: {
    range: {
      startDate?: string;
      endDate?: string;
    };
    items?: Array<{ id: string; description: string }>;
    groups: Array<{ id: string; members: string[]; description: string }>;
  };
  people: {
    items: Array<{ id: string; description: string; history: string[] }>;
    groups: Array<{ id: string; members: string[]; description: string }>;
    history: string[];
  };
  shiftTypes: {
    items: Array<{ id: string; description: string }>;
    groups: Array<{ id: string; members: string[]; description: string }>;
  };
  preferences: Array<Record<string, unknown>>;
  export?: {
    columns?: Array<Record<string, unknown>>;
    formatting?: Array<Record<string, unknown>>;
    extraColumns?: Array<Record<string, unknown>>;
    rows?: Array<Record<string, unknown>>;
    extraRows?: Array<Record<string, unknown>>;
    shiftDisplay?: Array<Record<string, unknown>>;
  };
};

export async function seedScheduleSpecState(page: Page, state: StoredState) {
  const persisted = JSON.stringify({
    state,
    history: [state],
    currentHistoryIndex: 0,
  });

  await page.goto('/');
  await page.evaluate(
    ({ key, value, workerNamespaceKey }) => {
      // Mirror the app's worker-local storage key so seeded state lands in the
      // same bucket that the hook reads during the test run.
      const workerNamespace = (window as unknown as { [key: string]: string | undefined })[workerNamespaceKey];
      const storageKey = workerNamespace ? `${key}__${workerNamespace}` : key;
      window.localStorage.setItem(storageKey, value);
      window.localStorage.setItem(key, value);
    },
    { key: STORAGE_KEY, value: persisted, workerNamespaceKey: WORKER_NAMESPACE_KEY }
  );
}

export async function seedMinimalScheduleSpecState(page: Page) {
  await seedScheduleSpecState(page, {
    apiVersion: 'test',
    description: 'minimal E2E schedule',
    dates: { range: {}, groups: [] },
    people: {
      items: [{ id: 'Person 1', description: '', history: [] }],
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
}

export async function disableModalDialogs(page: Page) {
  page.on('dialog', async (dialog) => {
    await dialog.accept();
  });
}

export async function seedLocalOptimizeBackend(page: Page) {
  const storedOptions = JSON.stringify({
    appVersion: 'e2e',
    servers: [{ endpoint: 'http://localhost:8000' }],
    selectedServerEndpoint: 'auto',
  });

  await page.addInitScript(
    ({ key, value }) => {
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(key, value);
      }
    },
    { key: OPTIMIZE_SERVER_STORAGE_KEY, value: storedOptions }
  );
}

type MockOptimizeAndExportOptions = {
  status?: number;
  errorDetail?: string;
  filename?: string;
  score?: number;
  solverStatus?: string;
  xlsxReady?: boolean;
  body?: Buffer;
  disableEventSource?: boolean;
  requiredAuthToken?: string;
  seedLocalBackend?: boolean;
  onSubmit?: (body: string) => void;
  defaultSolver?: string;
  solverChoices?: Array<{
    value: string;
    label: string;
    compute: 'cpu' | 'gpu';
    timeout: { default: number; minimum: number; maximum: number };
    controls: { cancel_running: boolean; finish_now: boolean };
  }>;
};

export async function createMockXlsxBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Schedule');

  worksheet.getCell('A1').value = 'Nurse Scheduling';
  worksheet.getCell('A2').value = 'Generated for browser tests';
  worksheet.getCell('A3').value = 'P1';
  worksheet.getCell('B3').value = 'D';

  const buffer = await workbook.xlsx.writeBuffer();
  if (buffer instanceof ArrayBuffer) {
    return Buffer.from(buffer);
  }
  return Buffer.from(buffer);
}

export async function mockOptimizeAndExport(
  page: Page,
  {
    status = 200,
    errorDetail = 'solver unavailable',
    filename,
    score = 99,
    solverStatus = 'OPTIMAL',
    xlsxReady = true,
    body,
    disableEventSource = true,
    requiredAuthToken,
    seedLocalBackend = true,
    onSubmit,
    defaultSolver = 'ortools/cp-sat',
    solverChoices = [
      {
        value: 'ortools/cp-sat',
        label: 'OR-Tools | CP-SAT',
        compute: 'cpu',
        timeout: { default: 300, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: true },
      },
    ],
  }: MockOptimizeAndExportOptions = {},
) {
  const jobId = 'e2e-job';
  const xlsxBody = body ?? (await createMockXlsxBuffer());
  const isAuthorized = (route: Route) => (
    requiredAuthToken === undefined
    || route.request().headers().authorization === `Bearer ${requiredAuthToken}`
  );
  const corsHeaders = {
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Origin': '*',
  };
  const fulfillPreflight = (route: Route) => route.fulfill({
    status: 204,
    headers: corsHeaders,
  });
  const rejectUnauthorized = (route: Route) => route.fulfill({
    status: 401,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'WWW-Authenticate': 'Bearer',
    },
    body: JSON.stringify({ detail: 'Backend credentials are required.' }),
  });

  if (seedLocalBackend) {
    await seedLocalOptimizeBackend(page);
  }

  if (disableEventSource) {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', {
        configurable: true,
        value: undefined,
      });
    });
  }

  await page.route('http://localhost:8000/info', async route => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }

    await route.fulfill({
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        status: 'ready',
        service_name: 'nurse-scheduling-api',
        api_version: '0.2.0',
        app_version: 'test',
        auth: requiredAuthToken === undefined
          ? { required: false, scheme: 'bearer' }
          : { required: true, scheme: 'bearer' },
        jobs: { running: 0, queued: 0, cancelling: 0 },
        workers: { online: 1 },
      }),
    });
  });

  await page.route('http://localhost:8000/optimize/options', async route => {
    if (route.request().method() === 'OPTIONS') {
      await fulfillPreflight(route);
      return;
    }
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (!isAuthorized(route)) {
      await rejectUnauthorized(route);
      return;
    }

    await route.fulfill({
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        schema_version: 'alpha',
        solver: {
          default: defaultSolver,
          choices: solverChoices,
        },
        prettify: { default: true },
      }),
    });
  });

  await page.route('http://localhost:8000/schedule_spec/optimize', async route => {
    const request = route.request();

    if (request.method() === 'OPTIONS') {
      await fulfillPreflight(route);
      return;
    }
    if (request.method() !== 'POST') {
      await route.fallback();
      return;
    }
    if (!isAuthorized(route)) {
      await rejectUnauthorized(route);
      return;
    }

    onSubmit?.((await request.postData()) ?? '');

    if (status >= 400) {
      await route.fulfill({
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ detail: errorDetail }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: jobId,
        state: 'queued',
        terminal: false,
        queue_position: 1,
        result: null,
        error: null,
        controls: { cancellable: true, early_completion_available: false },
        links: {
          self: `/optimize/${jobId}`,
          events: `/optimize/${jobId}/events`,
          cancellation: `/optimize/${jobId}/cancel`,
          early_completion: `/optimize/${jobId}/finish-now`,
          schedule: null,
        },
      }),
    });
  });

  await page.route(`http://localhost:8000/optimize/${jobId}`, async route => {
    const request = route.request();

    if (request.method() === 'OPTIONS') {
      await fulfillPreflight(route);
      return;
    }
    if (!isAuthorized(route)) {
      await rejectUnauthorized(route);
      return;
    }
    if (request.method() === 'DELETE') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }

    await route.fulfill({
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: jobId,
        state: 'completed',
        terminal: true,
        queue_position: null,
        result: {
          outcome: xlsxReady ? 'optimal' : 'infeasible',
          score: xlsxReady ? score : null,
          solver_status: solverStatus,
          termination_reason: null,
        },
        error: null,
        controls: { cancellable: false, early_completion_available: false },
        links: {
          self: `/optimize/${jobId}`,
          events: `/optimize/${jobId}/events`,
          cancellation: `/optimize/${jobId}/cancel`,
          early_completion: `/optimize/${jobId}/finish-now`,
          schedule: xlsxReady ? `/optimize/${jobId}/xlsx` : null,
        },
      }),
    });
  });

  await page.route(`http://localhost:8000/optimize/${jobId}/xlsx`, async route => {
    if (route.request().method() === 'OPTIONS') {
      await fulfillPreflight(route);
      return;
    }
    if (!isAuthorized(route)) {
      await rejectUnauthorized(route);
      return;
    }
    const headers: Record<string, string> = {
      ...corsHeaders,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };

    if (filename) {
      headers['Content-Disposition'] = `attachment; filename="${filename}"`;
    }

    await route.fulfill({
      status: 200,
      headers,
      body: xlsxBody,
    });
  });
}

export async function disableOptimizeAnonymization(page: Page) {
  // Backend readiness requires client initialization, unlike static checkbox markup.
  await expect(page.getByRole('button', { name: 'Optimize and Download', exact: true })).toBeEnabled();
  const checkbox = page.getByRole('checkbox', { name: /anonymize Schedule Spec/i });
  await checkbox.uncheck();
  await expect(checkbox).not.toBeChecked();
}

export async function waitForStoredCurrentSchedulingData(page: Page, expectedText: string) {
  await page.waitForFunction(
    ({ key, value, workerNamespaceKey }) => {
      const workerNamespace = (window as unknown as { [key: string]: string | undefined })[workerNamespaceKey];
      const storageKey = workerNamespace ? `${key}__${workerNamespace}` : key;
      const stored = window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(key);
      if (!stored) {
        return false;
      }

      try {
        const parsed = JSON.parse(stored) as { state?: unknown };
        return JSON.stringify(parsed.state ?? '').includes(value);
      } catch {
        return false;
      }
    },
    { key: STORAGE_KEY, value: expectedText, workerNamespaceKey: WORKER_NAMESPACE_KEY }
  );
}

export async function setDateRange(
  page: Page,
  startDate = '2026-05-01',
  endDate = '2026-05-01',
) {
  await page.goto('/dates');
  await page.getByRole('button', { name: 'Set Date Range' }).click();
  await page.locator('#startDate').fill(startDate);
  await page.locator('#endDate').fill(endDate);
  await page.getByRole('button', { name: /Apply|Update/ }).click();
}

// Open the home page in another tab and select an interface language there.
// Its static HTML already shows the select, so wait for the build label that
// appears after hydration. A selection made before hydration is lost.
export async function selectLanguageInNewTab(context: BrowserContext, locale: string) {
  const settings = await context.newPage();
  await settings.goto('/');
  await expect(settings.getByRole('button', { name: /^Build:/ })).not.toContainText('loading...');
  await settings.getByRole('combobox', { name: 'Language', exact: true }).selectOption(locale);
  return settings;
}
