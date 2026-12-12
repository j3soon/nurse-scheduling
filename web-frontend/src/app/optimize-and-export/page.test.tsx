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

import { fireEvent, render as renderWithoutProviders, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act, useEffect, type ReactElement } from 'react';
import OptimizeAndExportPage from '@/app/optimize-and-export/page';
import { I18nProvider } from '@/i18n/I18nProvider';
import { LOCALE_STORAGE_KEY } from '@/i18n/messages';
import { UnsavedEditingStateProvider, useUnsavedEditingState } from '@/utils/unsavedEditingState';
import {
  BACKEND_API_CANDIDATES,
  buildAuthHeaders,
  createBackendApiCandidates,
  isOfficialBackendEndpoint,
  isOptimizationOptionsResponse,
  normalizeEndpoint,
  parseAuthRequirement,
  selectPreferredServer,
  type ServerInfoResponse,
} from '@/app/optimize-and-export/serverSelection';

const mockUseScheduleSpec = vi.hoisted(() => vi.fn());
const mockGenerateYamlFromState = vi.hoisted(() => vi.fn());
const mockRestorePeopleIdsInXlsx = vi.hoisted(() => vi.fn());
const mockCurrentAppVersion = vi.hoisted(() => ({ value: 'frontend-test' }));
const mockSendFeedback = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useScheduleSpec', () => ({
  useScheduleSpec: mockUseScheduleSpec,
}));

vi.mock('@/utils/yamlGenerator', () => ({
  generateYamlFromState: mockGenerateYamlFromState,
}));

vi.mock('@/utils/restorePeopleIdsInXlsx', () => ({
  restorePeopleIdsInXlsx: mockRestorePeopleIdsInXlsx,
}));

vi.mock('@/utils/version', async importOriginal => ({
  ...await importOriginal<typeof import('@/utils/version')>(),
  get CURRENT_APP_VERSION() {
    return mockCurrentAppVersion.value;
  },
  compareVersionsDescending: vi.fn(() => 0),
  parseVersionParts: (version: string) => ({
    dirty: version.endsWith('-dirty'),
  }),
}));

vi.mock('@sentry/nextjs', () => ({
  sendFeedback: mockSendFeedback,
}));

const LOCAL_API_URL = 'http://localhost:8000';
const PRODUCTION_API_URL = 'https://api.nursescheduling.org';
const SECONDARY_API_URL = 'https://api-secondary.nursescheduling.org';

let unsavedEditingState: ReturnType<typeof useUnsavedEditingState> | null = null;

function UnsavedEditingStateProbe() {
  const state = useUnsavedEditingState();
  useEffect(() => {
    unsavedEditingState = state;
  }, [state]);
  return null;
}

// The app layout provides the page-leaving warning state.
const render = (ui: ReactElement) => renderWithoutProviders(
  <UnsavedEditingStateProvider>
    <UnsavedEditingStateProbe />
    {ui}
  </UnsavedEditingStateProvider>
);

class MockEventSource {
  static instances: MockEventSource[] = [];

  listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  url: string;
  close = vi.fn();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, {
      data: typeof data === 'string' ? data : JSON.stringify(data),
    });
    this.listeners.get(type)?.forEach(listener => listener(event));
  }
}

const createScheduleSpec = (overrides = {}) => {
  const state = {
    descriptionData: 'baseline',
    dateData: {
      range: { startDate: new Date('2026-09-01'), endDate: new Date('2026-09-01') },
      items: [{ id: '01', description: '' }],
      groups: [],
    },
    peopleData: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
    shiftTypeData: { items: [{ id: 'D', description: '' }], groups: [] },
    ...overrides,
  };
  return {
    ...state,
    savedState: {
      apiVersion: 'alpha',
      description: state.descriptionData,
      dates: state.dateData,
      people: state.peopleData,
      shiftTypes: state.shiftTypeData,
      preferences: [],
    },
  };
};

const healthyResponse = (overrides: Partial<ServerInfoResponse> = {}) => ({
  ok: true,
  json: vi.fn().mockResolvedValue({
    status: 'ready',
    service_name: 'nurse-scheduling-api',
    api_version: '0.2.0',
    app_version: 'frontend-test',
    jobs: { running: 0, queued: 0, cancelling: 0 },
    workers: { online: 1 },
    ...overrides,
  }),
});

const optimizationOptionsResponse = (overrides: {
  defaultSolver?: string;
  solverChoices?: Array<{
    value: string;
    label: string;
    compute: 'cpu' | 'gpu';
    timeout: { default: number; minimum: number; maximum: number };
    controls: { cancel_running: boolean; finish_now: boolean };
  }>;
  prettifyDefault?: boolean;
} = {}) => ({
  ok: true,
  json: vi.fn().mockResolvedValue({
    schema_version: 'alpha',
    solver: {
      default: overrides.defaultSolver ?? 'ortools/cp-sat',
      choices: overrides.solverChoices ?? [{
        value: 'ortools/cp-sat',
        label: 'OR-Tools | CP-SAT',
        compute: 'cpu',
        timeout: { default: 300, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: true },
      }],
    },
    prettify: { default: overrides.prettifyDefault ?? true },
  }),
});

const queueInitialLocalSelection = (fetchMock: ReturnType<typeof vi.fn>) => {
  fetchMock.mockResolvedValueOnce(healthyResponse()).mockResolvedValueOnce(optimizationOptionsResponse());
  return fetchMock;
};

const respondWithHealthyBackend = (
  url: string,
  healthOverrides: Partial<ServerInfoResponse> = {},
) => Promise.resolve(
  url.endsWith('/optimize/options')
    ? optimizationOptionsResponse()
    : healthyResponse(healthOverrides)
);

const optimizeJobResponse = ({
  id,
  state = 'queued',
  queuePosition = null,
  outcome = null,
  score = null,
  solverStatus = null,
  error = null,
  earlyCompletionAvailable = state === 'running',
}: {
  id: string;
  state?: 'queued' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  queuePosition?: number | null;
  outcome?: 'optimal' | 'feasible' | 'infeasible' | null;
  score?: number | null;
  solverStatus?: string | null;
  error?: string | null;
  earlyCompletionAvailable?: boolean;
}) => {
  const terminal = ['completed', 'cancelled', 'failed'].includes(state);
  const scheduleReady = state === 'completed' && outcome !== null && outcome !== 'infeasible';
  return {
    id,
    state,
    terminal,
    queue_position: queuePosition,
    result: outcome && solverStatus ? {
      outcome,
      score,
      solver_status: solverStatus,
      termination_reason: null,
    } : null,
    error: error ? { code: state === 'cancelled' ? 'cancelled' : 'optimization_failed', message: error } : null,
    controls: {
      cancellable: !terminal && state !== 'cancelling',
      early_completion_available: earlyCompletionAvailable && !terminal,
    },
    links: {
      self: `/optimize/${id}`,
      events: `/optimize/${id}/events`,
      cancellation: `/optimize/${id}/cancel`,
      early_completion: `/optimize/${id}/finish-now`,
      schedule: scheduleReady ? `/optimize/${id}/xlsx` : null,
    },
  };
};

async function editBackendEndpoint(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
  await user.dblClick(await screen.findByTitle(from));
  const endpointInput = screen.getByDisplayValue(from);
  expect(endpointInput).toHaveAttribute('type', 'text');
  await user.clear(endpointInput);
  await user.type(endpointInput, to);
  await user.tab();
}

describe('backend authentication discovery', () => {
  it('treats a backend without an auth descriptor as open', () => {
    expect(parseAuthRequirement(undefined)).toBeNull();
    expect(parseAuthRequirement(null)).toBeNull();
    expect(parseAuthRequirement('bearer')).toBeNull();
    expect(parseAuthRequirement([])).toBeNull();
    expect(parseAuthRequirement({ scheme: 'bearer' })).toBeNull();
  });

  it('reads the advertised requirement and scheme', () => {
    expect(parseAuthRequirement({ required: true, scheme: 'Bearer' })).toEqual({
      required: true,
      scheme: 'bearer',
    });
    expect(parseAuthRequirement({ required: false, scheme: 'bearer' })).toEqual({
      required: false,
      scheme: 'bearer',
    });
    expect(parseAuthRequirement({ required: true })).toEqual({ required: true, scheme: 'bearer' });
  });

  it('sends an Authorization header only when a token is set', () => {
    expect(buildAuthHeaders('secret')).toEqual({ Authorization: 'Bearer secret' });
    expect(buildAuthHeaders(null)).toEqual({});
  });
});

describe('backend endpoint normalization', () => {
  it('recognizes both hosted production endpoints as official', () => {
    expect(isOfficialBackendEndpoint('https://api.nursescheduling.org')).toBe(true);
    expect(isOfficialBackendEndpoint('https://api-secondary.nursescheduling.org/')).toBe(true);
    expect(isOfficialBackendEndpoint('https://backend.example.test')).toBe(false);
  });

  it.each([
    ['api.nursescheduling.org', 'https://api.nursescheduling.org'],
    ['api.nursescheduling.org/', 'https://api.nursescheduling.org'],
    ['api.nursescheduling.org///', 'https://api.nursescheduling.org'],
    ['  api.nursescheduling.org  ', 'https://api.nursescheduling.org'],
    ['//api.nursescheduling.org', 'https://api.nursescheduling.org'],
    ['backend.example.test:8443', 'https://backend.example.test:8443'],
  ])('defaults a bare host to https: %s', (input, expected) => {
    expect(normalizeEndpoint(input)).toBe(expected);
  });

  it.each([
    ['localhost:8000', 'http://localhost:8000'],
    ['localhost', 'http://localhost'],
    ['127.0.0.1:8000', 'http://127.0.0.1:8000'],
    ['LOCALHOST:8000', 'http://LOCALHOST:8000'],
  ])('defaults a loopback host to http: %s', (input, expected) => {
    expect(normalizeEndpoint(input)).toBe(expected);
  });

  it.each([
    ['http://localhost:8000', 'http://localhost:8000'],
    ['https://api.nursescheduling.org', 'https://api.nursescheduling.org'],
    ['http://api.nursescheduling.org', 'http://api.nursescheduling.org'],
    ['HTTPS://api.nursescheduling.org', 'HTTPS://api.nursescheduling.org'],
    ['https://api.nursescheduling.org/', 'https://api.nursescheduling.org'],
  ])('keeps an explicit scheme as typed: %s', (input, expected) => {
    expect(normalizeEndpoint(input)).toBe(expected);
  });

  it.each([
    ['/optimizer', '/optimizer'],
    ['/optimizer/', '/optimizer'],
  ])('keeps a same-origin backend path: %s', (input, expected) => {
    expect(normalizeEndpoint(input)).toBe(expected);
  });

  it('leaves an empty value empty', () => {
    expect(normalizeEndpoint('')).toBe('');
    expect(normalizeEndpoint('   ')).toBe('');
  });
});

describe('optimize backend server selection', () => {
  it('excludes localhost from the default backend candidates', () => {
    expect(createBackendApiCandidates(false)).toEqual([
      PRODUCTION_API_URL,
      SECONDARY_API_URL,
    ]);
  });

  it('does not imply localhost access when hosted backends are disabled', () => {
    expect(createBackendApiCandidates(true)).toEqual([]);
  });

  it('lists a configured backend first', () => {
    expect(createBackendApiCandidates(true, 'http://feature.localhost:20001/')).toEqual([
      'http://feature.localhost:20001',
    ]);
    expect(createBackendApiCandidates(false, '/optimizer')).toEqual([
      '/optimizer',
      PRODUCTION_API_URL,
      SECONDARY_API_URL,
    ]);
    expect(createBackendApiCandidates(false, `${SECONDARY_API_URL}/`)).toEqual([
      SECONDARY_API_URL,
      PRODUCTION_API_URL,
    ]);
    expect(createBackendApiCandidates(true, '/')).toEqual(['/']);
  });

  it('validates optimization option metadata', () => {
    const valid = {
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
    };
    expect(isOptimizationOptionsResponse(valid)).toBe(true);

    const choice = valid.solver.choices[0];
    const invalid = [
      { ...valid, solver: { ...valid.solver, default: 'missing' } },
      { ...valid, solver: { ...valid.solver, choices: [choice, choice] } },
      {
        ...valid,
        solver: { ...valid.solver, choices: [{ ...choice, timeout: { default: 0, minimum: 1, maximum: 10 } }] },
      },
      {
        ...valid,
        solver: { ...valid.solver, choices: [{ ...choice, controls: { ...choice.controls, finish_now: 'yes' } }] },
      },
    ];
    invalid.forEach(candidate => expect(isOptimizationOptionsResponse(candidate)).toBe(false));
  });

  it('uses healthy backend list order without comparing app versions', () => {
    const selected = selectPreferredServer([
      {
        endpoint: PRODUCTION_API_URL,
        index: 1,
        health: {
          status: 'ready',
          service_name: 'nurse-scheduling-api',
          api_version: '0.2.0',
          app_version: 'newer-backend',
        },
      },
      {
        endpoint: LOCAL_API_URL,
        index: 0,
        health: {
          status: 'ready',
          service_name: 'nurse-scheduling-api',
          api_version: '0.2.0',
          app_version: 'older-backend',
        },
      },
    ]);

    expect(selected?.endpoint).toBe(LOCAL_API_URL);
  });
});

describe('OptimizeAndExportPage error handling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    MockEventSource.instances = [];
    mockGenerateYamlFromState.mockReturnValue('apiVersion: alpha\ndescription: baseline\n');
    mockRestorePeopleIdsInXlsx.mockClear();
    mockRestorePeopleIdsInXlsx.mockImplementation(async blob => blob);
    mockSendFeedback.mockReset();
    mockSendFeedback.mockResolvedValue(undefined);
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec());
    mockCurrentAppVersion.value = 'frontend-test';
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('EventSource', undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    window.localStorage.removeItem('nurse-scheduling-optimize-server-options');
  });

  it('surfaces raw non-JSON error bodies from the backend', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: vi.fn().mockResolvedValue('service unavailable'),
      });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(screen.findByText('Server error (503): service unavailable')).resolves.toBeInTheDocument();
  });

  it('falls back to the raw JSON text when the backend error body has no detail field', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        text: vi.fn().mockResolvedValue(JSON.stringify({ error: 'validation failed' })),
      });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(screen.findByText('Server error (422): {"error":"validation failed"}')).resolves.toBeInTheDocument();
  });

  it('surfaces messages from the backend application error envelope', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: vi.fn().mockResolvedValue(JSON.stringify({
          error: { code: 'job_capacity_exceeded', message: 'Too many jobs are queued or running' },
        })),
      });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(screen.findByText('Server error (429): Too many jobs are queued or running')).resolves.toBeInTheDocument();
  });

  it('keeps showing the raw response text when JSON parsing itself fails', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: vi.fn().mockResolvedValue('{bad json'),
      });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(screen.findByText('Server error (500): {bad json')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/check that your frontend and backend versions match/i)).not.toBeInTheDocument();
  });

  it('does not show generic version compatibility guidance', () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise(() => undefined));

    render(<OptimizeAndExportPage />);

    expect(screen.queryByText(/this project is in active development/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/check that your frontend and backend versions match/i)).not.toBeInTheDocument();
  });

  it('shows backend readiness and version status from the info endpoint', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => respondWithHealthyBackend(
      url,
      {
        app_version: 'v-test',
        jobs: { running: 2, queued: 4, cancelling: 1 },
        workers: { online: 5 },
      },
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual([
      'Server',
      'Activity',
      'Status',
      'Actions',
    ]);
    expect(screen.getByText(/API version: 0\.2\.0 · Frontend version: frontend-test · Backend version: v-test/)).toBeInTheDocument();
    expect(screen.getByText(/Last checked: .* · \d+ ms/)).toBeInTheDocument();
    expect(screen.getAllByText('3 active · 4 queued')).toHaveLength(2);
    expect(screen.getAllByText('5 workers')).toHaveLength(2);
  });

  it('shows unavailable activity for an older healthy backend response', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => respondWithHealthyBackend(
      url,
      { jobs: undefined, workers: undefined },
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getAllByText('Activity unavailable')).toHaveLength(2);
  });

  it('marks a tagged release backend without the options route incompatible before submission', async () => {
    // A v0.2.0 backend passes the /info checks but serves neither current route.
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => Promise.resolve(
      url.endsWith('/optimize/options') ? { ok: false, status: 404 } : healthyResponse()
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Incompatible')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Incompatible`)).toHaveAttribute(
      'title',
      'Incompatible. Backend predates the current optimizer API. Update the backend.'
    );
    expect(screen.getByRole('button', { name: /optimize and download/i })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/schedule_spec/optimize'))).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => url === `${LOCAL_API_URL}/optimize`)).toBe(false);
  });

  it('preserves existing options when an options refresh temporarily fails', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    let optionsUnavailable = false;
    fetchMock.mockImplementation((url: string) => Promise.resolve(
      url.endsWith('/optimize/options')
        ? optionsUnavailable
          ? { ok: false, status: 503 }
          : optimizationOptionsResponse()
        : healthyResponse()
    ));

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    optionsUnavailable = true;
    await user.click(screen.getByRole('button', { name: /check backend/i }));

    await waitFor(() => expect(screen.getByLabelText(`${LOCAL_API_URL} status: Online`)).toHaveAttribute(
      'title',
      'Online. Optimization options are temporarily unavailable.'
    ));
    expect(screen.queryByText(/optimization options are temporarily unavailable/i)).not.toBeInTheDocument();
    expect(screen.getByText('Server: Online')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /solver/i })).toHaveValue('ortools/cp-sat');
    expect(screen.getByRole('button', { name: /optimize and download/i })).toBeEnabled();
  });

  it('keeps invalid optimization options unavailable', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => Promise.resolve(
      url.endsWith('/optimize/options')
        ? { ok: true, json: vi.fn().mockResolvedValue({ schema_version: 'invalid' }) }
        : healthyResponse()
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Options unavailable')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Options unavailable`)).toHaveAttribute(
      'title',
      'Options unavailable. Backend returned invalid optimization options.'
    );
    expect(screen.queryByText(/backend returned invalid optimization options/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Server: Incompatible')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /optimize and download/i })).toBeDisabled();
  });

  it('uses backend-defined solver, timeout, and prettify options', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/info')) {
        return Promise.resolve(healthyResponse());
      }
      if (url.endsWith('/optimize/options')) {
        return Promise.resolve(optimizationOptionsResponse({
        defaultSolver: 'pulp/cuopt',
        solverChoices: [
          {
            value: 'ortools/cp-sat',
            label: 'OR-Tools | CP-SAT',
            compute: 'cpu',
            timeout: { default: 120, minimum: 10, maximum: 900 },
            controls: { cancel_running: true, finish_now: true },
          },
          {
            value: 'pulp/cuopt',
            label: 'PuLP | cuOpt',
            compute: 'gpu',
            timeout: { default: 120, minimum: 10, maximum: 900 },
            controls: { cancel_running: true, finish_now: false },
          },
        ],
        prettifyDefault: false,
        }));
      }
      return Promise.resolve({
        ok: false,
        status: 503,
        text: vi.fn().mockResolvedValue('temporary failure'),
      });
    });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    const solverSelect = screen.getByRole('combobox', { name: /solver/i });
    const timeoutInput = screen.getByRole('spinbutton', { name: /solver timeout/i });
    expect(solverSelect).toHaveValue('pulp/cuopt');
    expect(Array.from((solverSelect as HTMLSelectElement).options).map(option => option.text)).toEqual([
      'OR-Tools | CP-SAT (CPU)',
      'PuLP | cuOpt (GPU)',
    ]);
    expect(timeoutInput).toHaveValue(120);
    expect(timeoutInput).toHaveAttribute('min', '10');
    expect(timeoutInput).toHaveAttribute('max', '900');
    expect(screen.getByRole('checkbox', { name: /prettify xlsx/i })).not.toBeChecked();
    expect(screen.getByText(/running controls:\s*cancel/i)).toBeInTheDocument();

    await user.clear(timeoutInput);
    await user.type(timeoutInput, '901');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    expect(screen.getByText('Solver timeout must be an integer between 10 and 900 seconds.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await user.clear(timeoutInput);
    await user.type(timeoutInput, '200');
    await user.selectOptions(solverSelect, 'ortools/cp-sat');
    expect(screen.getByText(/running controls:\s*cancel, finish now/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await screen.findByText('Server error (503): temporary failure');

    const createCall = fetchMock.mock.calls.find(
      ([url, options]) => url === `${LOCAL_API_URL}/schedule_spec/optimize` && options?.method === 'POST'
    );
    const formData = createCall?.[1].body as FormData;
    expect(formData.get('solver')).toBe('ortools/cp-sat');
    expect(formData.get('timeout')).toBe('200');
    expect(formData.get('prettify')).toBe('false');
  });

  it('uses defaults from the preferred backend regardless of response order', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    const primaryEndpoint = 'https://primary-backend.example.test';
    const secondaryEndpoint = 'https://secondary-backend.example.test';
    const solverChoices = [
      {
        value: 'ortools/cp-sat',
        label: 'OR-Tools | CP-SAT',
        compute: 'cpu' as const,
        timeout: { default: 222, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: true },
      },
      {
        value: 'pulp/cuopt',
        label: 'PuLP | cuOpt',
        compute: 'gpu' as const,
        timeout: { default: 111, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: false },
      },
    ];
    let resolvePrimaryHealth: (response: ReturnType<typeof healthyResponse>) => void = () => undefined;
    let resolvePrimaryOptions: (response: ReturnType<typeof optimizationOptionsResponse>) => void = () => undefined;
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [{ endpoint: primaryEndpoint }, { endpoint: secondaryEndpoint }],
      selectedServerEndpoint: 'auto',
    }));
    fetchMock.mockImplementation((url: string) => {
      if (url === `${primaryEndpoint}/info` || url === `${primaryEndpoint}/optimize/options`) {
        return new Promise(resolve => {
          if (url.endsWith('/optimize/options')) {
            resolvePrimaryOptions = resolve;
          } else {
            resolvePrimaryHealth = resolve;
          }
        });
      }
      return Promise.resolve(
        url.endsWith('/optimize/options')
          ? optimizationOptionsResponse({
              defaultSolver: 'pulp/cuopt',
              solverChoices,
              prettifyDefault: false,
            })
          : healthyResponse()
      );
    });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    expect(screen.getByRole('combobox', { name: /solver/i })).toHaveValue('pulp/cuopt');

    act(() => {
      resolvePrimaryHealth(healthyResponse());
      resolvePrimaryOptions(optimizationOptionsResponse({
        defaultSolver: 'ortools/cp-sat',
        solverChoices,
        prettifyDefault: true,
      }));
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /solver/i })).toHaveValue('ortools/cp-sat');
      expect(screen.getByRole('spinbutton', { name: /solver timeout/i })).toHaveValue(222);
      expect(screen.getByRole('checkbox', { name: /prettify xlsx/i })).toBeChecked();
    });
  });

  it('keeps feedback metadata tied to the submitted settings when the preferred backend changes', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    const primaryEndpoint = 'https://primary-backend.example.test';
    const secondaryEndpoint = 'https://secondary-backend.example.test';
    const solverChoices = [
      {
        value: 'ortools/cp-sat',
        label: 'OR-Tools | CP-SAT',
        compute: 'cpu' as const,
        timeout: { default: 222, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: true },
      },
      {
        value: 'pulp/cuopt',
        label: 'PuLP | cuOpt',
        compute: 'gpu' as const,
        timeout: { default: 111, minimum: 1, maximum: 3600 },
        controls: { cancel_running: true, finish_now: false },
      },
    ];
    let resolvePrimaryHealth: (response: ReturnType<typeof healthyResponse>) => void = () => undefined;
    let resolvePrimaryOptions: (response: ReturnType<typeof optimizationOptionsResponse>) => void = () => undefined;
    let resolveCreateJob: (response: { ok: boolean; json: ReturnType<typeof vi.fn> }) => void = () => undefined;
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [{ endpoint: primaryEndpoint }, { endpoint: secondaryEndpoint }],
      selectedServerEndpoint: 'auto',
    }));
    fetchMock.mockImplementation((url: string, options?: RequestInit) => {
      if (url === `${primaryEndpoint}/info` || url === `${primaryEndpoint}/optimize/options`) {
        return new Promise(resolve => {
          if (url.endsWith('/optimize/options')) {
            resolvePrimaryOptions = resolve;
          } else {
            resolvePrimaryHealth = resolve;
          }
        });
      }
      if (url === `${secondaryEndpoint}/info`) {
        return Promise.resolve(healthyResponse());
      }
      if (url === `${secondaryEndpoint}/optimize/options`) {
        return Promise.resolve(optimizationOptionsResponse({
          defaultSolver: 'pulp/cuopt',
          solverChoices,
        }));
      }
      if (url === `${secondaryEndpoint}/schedule_spec/optimize` && options?.method === 'POST') {
        return new Promise(resolve => {
          resolveCreateJob = resolve;
        });
      }
      if (url === `${secondaryEndpoint}/optimize/opt_settings/xlsx`) {
        return Promise.resolve({
          ok: true,
          blob: vi.fn().mockResolvedValue(new Blob(['xlsx'])),
          headers: new Headers(),
        });
      }
      if (url === `${secondaryEndpoint}/optimize/opt_settings` && options?.method === 'DELETE') {
        return Promise.resolve({ ok: true });
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    expect(screen.getByRole('combobox', { name: /solver/i })).toHaveValue('pulp/cuopt');
    expect(screen.getByRole('spinbutton', { name: /solver timeout/i })).toHaveValue(111);

    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `${secondaryEndpoint}/schedule_spec/optimize`,
      expect.objectContaining({ method: 'POST' })
    ));

    act(() => {
      resolvePrimaryHealth(healthyResponse());
      resolvePrimaryOptions(optimizationOptionsResponse({
        defaultSolver: 'ortools/cp-sat',
        solverChoices,
      }));
    });
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /solver/i })).toHaveValue('ortools/cp-sat');
      expect(screen.getByRole('spinbutton', { name: /solver timeout/i })).toHaveValue(222);
    });

    act(() => {
      resolveCreateJob({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_settings', state: 'completed', outcome: 'optimal', score: 1, solverStatus: 'OPTIMAL',
        })),
      });
    });
    await screen.findByText('Schedule optimized and downloaded successfully!');
    await user.click(screen.getByRole('button', { name: 'Yes, this optimization result was useful' }));

    await waitFor(() => expect(mockSendFeedback).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        captureContext: expect.objectContaining({
          tags: expect.objectContaining({ optimization_solver: 'pulp/cuopt' }),
          contexts: expect.objectContaining({
            optimization_result: expect.objectContaining({ timeout_seconds: 111 }),
          }),
        }),
      })
    ));
  });

  it('silently refreshes activity while preserving the previous online snapshot', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    let resolveRefresh: (response: ReturnType<typeof healthyResponse>) => void = () => undefined;
    let healthRequestCount = 0;
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/optimize/options')) {
        return Promise.resolve(optimizationOptionsResponse());
      }
      if (healthRequestCount === 0) {
        healthRequestCount += 1;
        return Promise.resolve(healthyResponse({
          jobs: { running: 1, queued: 2, cancelling: 0 },
          workers: { online: 3 },
        }));
      }
      return new Promise(resolve => {
        resolveRefresh = resolve;
      });
    });
    const setIntervalSpy = vi.spyOn(window, 'setInterval');

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getAllByText('1 active · 2 queued')).toHaveLength(2);
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 15000);
    const timeoutInput = screen.getByRole('spinbutton', { name: /solver timeout/i });
    await user.clear(timeoutInput);

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByText('Server: Online')).toBeInTheDocument();
    expect(screen.getAllByText('1 active · 2 queued')).toHaveLength(2);

    act(() => {
      resolveRefresh(healthyResponse({
        jobs: { running: 2, queued: 1, cancelling: 1 },
        workers: { online: 4 },
      }));
    });
    await waitFor(() => {
      expect(screen.getAllByText('3 active · 1 queued')).toHaveLength(2);
      expect(screen.getAllByText('4 workers')).toHaveLength(2);
      expect(timeoutInput).toHaveValue(null);
    });
  });

  it('allows an empty solver timeout while editing and clears its run error only after a value change', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    const timeoutInput = screen.getByRole('spinbutton');
    await user.clear(timeoutInput);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    expect(screen.getByText('Solver timeout must be an integer between 1 and 3600 seconds.')).toBeInTheDocument();
    expect(timeoutInput).toHaveClass('border-red-300');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await user.type(timeoutInput, 'abc');

    expect(screen.getByText('Solver timeout must be an integer between 1 and 3600 seconds.')).toBeInTheDocument();
    expect(timeoutInput).toHaveClass('border-red-300');

    await user.type(timeoutInput, '45');

    expect(screen.queryByText('Solver timeout must be an integer between 1 and 3600 seconds.')).not.toBeInTheDocument();
    expect(timeoutInput).not.toHaveClass('border-red-300');
  });

  it('keeps the previous backend version visible while a health check is pending and clears it when offline', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    const versionDetails = /API version: 0\.2\.0 · Frontend version: frontend-test · Backend version: frontend-test/;
    expect(screen.getByText(versionDetails)).toBeInTheDocument();

    let resolveHealthCheck: (response: { ok: boolean }) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => {
      resolveHealthCheck = resolve;
    }));
    await user.click(screen.getByRole('button', { name: /check backend/i }));

    expect(screen.getByText('Server: Checking')).toBeInTheDocument();
    expect(screen.getByText(versionDetails)).toBeInTheDocument();

    act(() => {
      resolveHealthCheck({ ok: false });
    });

    await expect(screen.findByText('Server: Offline')).resolves.toBeInTheDocument();
    expect(screen.queryByText(versionDetails)).not.toBeInTheDocument();
  });

  it('ignores an older failed health check after a newer check succeeds', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();

    let resolveOlderHealthCheck: (response: { ok: boolean }) => void = () => undefined;
    fetchMock
      .mockImplementationOnce(() => new Promise(resolve => {
        resolveOlderHealthCheck = resolve;
      }))
      .mockResolvedValueOnce(optimizationOptionsResponse())
      .mockResolvedValueOnce(healthyResponse())
      .mockResolvedValueOnce(optimizationOptionsResponse());

    await user.click(screen.getByRole('button', { name: /check backend/i }));
    expect(screen.getByText('Server: Checking')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /check backend/i }));
    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();

    act(() => {
      resolveOlderHealthCheck({ ok: false });
    });

    await waitFor(() => {
      expect(screen.getByText('Server: Online')).toBeInTheDocument();
      expect(screen.queryByText('Server: Offline')).not.toBeInTheDocument();
    });
  });

  it('does not fall back to the production backend during tests', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('local backend unavailable'));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
    await expect(screen.findByText('Server: Offline')).resolves.toBeInTheDocument();

    expect(fetch).toHaveBeenCalledWith(`${LOCAL_API_URL}/info`, expect.objectContaining({ method: 'GET' }));
    expect(fetch).not.toHaveBeenCalledWith(`${PRODUCTION_API_URL}/info`, expect.anything());
  });

  it('shows the local backend version mismatch without probing production during tests', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(healthyResponse({ app_version: 'backend-test' }))
      .mockResolvedValueOnce(optimizationOptionsResponse());

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getByText(/frontend and backend versions do not match/i)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(`${PRODUCTION_API_URL}/info`, expect.anything());
  });

  it('offers default backend candidates while allowing custom endpoint input', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
    const candidateValues = Array.from(document.querySelectorAll('#backend-api-candidates option'))
      .map(option => option.getAttribute('value'));
    expect(candidateValues).toEqual([LOCAL_API_URL]);

    await editBackendEndpoint(user, LOCAL_API_URL, 'https://backend.example.test');

    expect(screen.getByTitle('https://backend.example.test')).toBeInTheDocument();
  });

  it('removes the former default localhost endpoint when migrating legacy settings', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [
        { endpoint: LOCAL_API_URL },
        { endpoint: PRODUCTION_API_URL },
      ],
      selectedServerEndpoint: LOCAL_API_URL,
    }));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(PRODUCTION_API_URL)).resolves.toBeInTheDocument();
    expect(screen.queryByTitle(LOCAL_API_URL)).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(`${LOCAL_API_URL}/info`, expect.anything());
    expect(JSON.parse(window.localStorage.getItem('nurse-scheduling-optimize-server-options') ?? '{}')).toEqual({
      appVersion: 'frontend-test',
      servers: [{ endpoint: PRODUCTION_API_URL }],
      selectedServerEndpoint: 'auto',
    });
  });

  it('restores the default backends when legacy settings held only localhost', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [{ endpoint: LOCAL_API_URL }],
      selectedServerEndpoint: LOCAL_API_URL,
    }));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(BACKEND_API_CANDIDATES[0])).resolves.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('nurse-scheduling-optimize-server-options') ?? '{}')).toEqual({
      appVersion: 'frontend-test',
      servers: BACKEND_API_CANDIDATES.map(endpoint => ({ endpoint })),
      // The restored defaults still contain localhost here, so the stored selection resolves.
      selectedServerEndpoint: LOCAL_API_URL,
    });
  });

  it('adds localhost at the front of the backend list after an explicit click', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      appVersion: 'older-frontend',
      servers: [{ endpoint: PRODUCTION_API_URL }],
      selectedServerEndpoint: 'auto',
    }));

    render(<OptimizeAndExportPage />);

    const addLocalhostButton = screen.getByRole('button', { name: 'Add localhost' });
    expect(addLocalhostButton).toBeEnabled();
    await user.click(addLocalhostButton);

    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
    expect(addLocalhostButton).toBeDisabled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `${LOCAL_API_URL}/info`,
      expect.objectContaining({ method: 'GET' })
    ));
    expect(JSON.parse(window.localStorage.getItem('nurse-scheduling-optimize-server-options') ?? '{}')).toEqual({
      appVersion: 'frontend-test',
      servers: [
        { endpoint: LOCAL_API_URL },
        { endpoint: PRODUCTION_API_URL },
      ],
      selectedServerEndpoint: 'auto',
    });
  });

  it('loads app-versioned backend settings without rewriting them', async () => {
    const versionedSettings = JSON.stringify({
      appVersion: 'newer-frontend',
      servers: [{ endpoint: 'future-backend.example.test' }],
      selectedServerEndpoint: 'future-backend.example.test',
      futureField: true,
    });
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', versionedSettings);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle('https://future-backend.example.test')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText('Select https://future-backend.example.test')).toBeChecked();
    expect(screen.queryByTitle(LOCAL_API_URL)).not.toBeInTheDocument();
    expect(window.localStorage.getItem('nurse-scheduling-optimize-server-options')).toBe(versionedSettings);
  });

  it.each([
    { name: 'the former default list', endpoints: [PRODUCTION_API_URL, SECONDARY_API_URL], selection: 'auto', migrates: true },
    { name: 'an explicit selection', endpoints: [PRODUCTION_API_URL, SECONDARY_API_URL], selection: SECONDARY_API_URL, migrates: false },
    { name: 'a reordered list', endpoints: [SECONDARY_API_URL, PRODUCTION_API_URL], selection: 'auto', migrates: false },
    { name: 'a remembered token', endpoints: [PRODUCTION_API_URL, SECONDARY_API_URL], selection: 'auto', token: 'remembered-optimizer-token', migrates: false },
  ])('handles $name when the build configures a default backend', async ({ endpoints, selection, token, migrates }) => {
    vi.stubEnv('NEXT_PUBLIC_OPTIMIZE_API_URL', LOCAL_API_URL);
    try {
      vi.mocked(fetch).mockImplementation(url => respondWithHealthyBackend(String(url)));
      const saved = JSON.stringify({
        appVersion: 'older-frontend',
        servers: endpoints.map((endpoint, index) => index === 0 && token ? { endpoint, token } : { endpoint }),
        selectedServerEndpoint: selection,
      });
      const storageKey = 'nurse-scheduling-optimize-server-options';
      window.localStorage.setItem(storageKey, saved);

      render(<OptimizeAndExportPage />);
      await screen.findByText('Server: Online');
      if (migrates) {
        expect(screen.getByTitle(LOCAL_API_URL)).toBeInTheDocument();
        expect(fetch).toHaveBeenCalledWith(`${LOCAL_API_URL}/info`, expect.objectContaining({ method: 'GET' }));
        expect(fetch).not.toHaveBeenCalledWith(`${PRODUCTION_API_URL}/info`, expect.anything());
      } else {
        expect(screen.queryByTitle(LOCAL_API_URL)).not.toBeInTheDocument();
        expect(screen.getByTitle(endpoints[0])).toBeInTheDocument();
        if (selection !== 'auto') {
          expect(screen.getByLabelText(`Select ${selection}`)).toBeChecked();
        }
      }
      expect(window.localStorage.getItem(storageKey)).toBe(saved);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('hydrates stored backend options before the initial health check', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(
      url,
      { app_version: 'stored-backend' },
    ));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [{ endpoint: 'https://stored-backend.example.test' }],
      selectedServerEndpoint: 'https://stored-backend.example.test',
    }));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle('https://stored-backend.example.test')).resolves.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'https://stored-backend.example.test/info',
      expect.objectContaining({ method: 'GET' })
    ));
    expect(fetchMock).not.toHaveBeenCalledWith(`${LOCAL_API_URL}/info`, expect.anything());
  });

  it('requests server information and options from a same-origin root endpoint', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(url => respondWithHealthyBackend(String(url)));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      appVersion: 'frontend-test',
      servers: [{ endpoint: '/' }],
      selectedServerEndpoint: '/',
    }));

    render(<OptimizeAndExportPage />);

    expect(await screen.findByText('Server: Online')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/info', expect.objectContaining({ method: 'GET' }));
    expect(fetchMock).toHaveBeenCalledWith('/optimize/options', expect.objectContaining({ method: 'GET' }));
  });

  it('highlights custom server settings and disables Reset after restoring defaults', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [{ endpoint: 'https://stored-backend.example.test' }],
      selectedServerEndpoint: 'https://stored-backend.example.test',
    }));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle('https://stored-backend.example.test')).resolves.toBeInTheDocument();
    expect(screen.getByText(/unofficially hosted.*privacy and data retention practices may vary/i)).toBeInTheDocument();
    const customResetButton = screen.getByRole('button', {
      name: /reset server settings to defaults.*custom server settings active/i,
    });
    expect(customResetButton).toBeEnabled();
    expect(customResetButton).toHaveAttribute('title', 'Custom server settings active');
    expect(customResetButton.querySelector('[aria-hidden="true"]')).toHaveClass('bg-amber-500');

    await user.dblClick(screen.getByTitle('https://stored-backend.example.test'));
    expect(screen.getByDisplayValue('https://stored-backend.example.test')).toHaveFocus();
    fireEvent.click(customResetButton);

    const defaultBackend = await screen.findByTitle(LOCAL_API_URL);
    expect(defaultBackend.closest('tr')).toHaveAttribute('draggable', 'true');
    const defaultResetButton = screen.getByRole('button', { name: 'Reset server settings to defaults' });
    expect(defaultResetButton).toBeDisabled();
    expect(defaultResetButton).not.toHaveAttribute('title');
    expect(defaultResetButton.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(window.localStorage.getItem('nurse-scheduling-optimize-server-options')).toBeNull();
  });

  it('selects a backend when clicking anywhere on its row', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [
        { endpoint: 'https://first-backend.example.test' },
        { endpoint: 'https://second-backend.example.test' },
      ],
      selectedServerEndpoint: 'https://first-backend.example.test',
    }));

    render(<OptimizeAndExportPage />);

    const secondBackend = await screen.findByTitle('https://second-backend.example.test');
    await user.click(secondBackend.closest('tr') as HTMLTableRowElement);

    expect(screen.getByLabelText('Select https://second-backend.example.test')).toBeChecked();
    expect(screen.getByText('Server: Online').nextElementSibling).toHaveTextContent('https://second-backend.example.test');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://second-backend.example.test/info',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('disables backend dragging while editing and allows the blur click to select another row', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(url));
    window.localStorage.setItem('nurse-scheduling-optimize-server-options', JSON.stringify({
      servers: [
        { endpoint: 'https://first-backend.example.test' },
        { endpoint: 'https://second-backend.example.test' },
      ],
      selectedServerEndpoint: 'https://first-backend.example.test',
    }));

    render(<OptimizeAndExportPage />);

    await user.dblClick(await screen.findByTitle('https://first-backend.example.test'));
    const endpointInput = screen.getByDisplayValue('https://first-backend.example.test');
    const secondRow = (await screen.findByTitle('https://second-backend.example.test')).closest('tr') as HTMLTableRowElement;

    expect(endpointInput).toHaveFocus();
    expect(secondRow.getAttribute('draggable')).toBe('false');

    await user.click(secondRow);

    expect(screen.getByLabelText('Select https://first-backend.example.test')).not.toBeChecked();
    expect(screen.getByLabelText('Select https://second-backend.example.test')).toBeChecked();
  });

  it('cancels an empty add-backend edit on blur without validation noise', async () => {
    const user = userEvent.setup();
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);

    await user.dblClick(await screen.findByText('Double-click to add URL'));
    const addInput = screen.getByPlaceholderText('https://backend.example.test');
    expect(addInput).toHaveFocus();

    await user.tab();

    expect(screen.getByText('Double-click to add URL')).toBeInTheDocument();
    expect(screen.queryByText('Backend URL is required.')).not.toBeInTheDocument();
  });

  it('probes an https URL when only a domain name is entered', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock);
    fetchMock.mockImplementation((url: string) => respondWithHealthyBackend(String(url)));

    render(<OptimizeAndExportPage />);
    await editBackendEndpoint(user, LOCAL_API_URL, 'api.nursescheduling.org');

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/info',
      expect.objectContaining({ method: 'GET' })
    ));
    // The corrected URL is what gets stored and shown, not the bare host that was typed.
    await expect(screen.findByTitle('https://api.nursescheduling.org')).resolves.toBeInTheDocument();
    expect(
      JSON.parse(window.localStorage.getItem('nurse-scheduling-optimize-server-options') ?? '{}').servers
    ).toEqual([{ endpoint: 'https://api.nursescheduling.org' }]);
  });

  it('checks a user-entered endpoint and marks it offline after the health timeout', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock);

    render(<OptimizeAndExportPage />);

    fetchMock.mockImplementationOnce((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    await editBackendEndpoint(user, LOCAL_API_URL, 'https://backend.example.test');

    expect(screen.getByText('Server: Checking')).toBeInTheDocument();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      'https://backend.example.test/info',
      expect.objectContaining({ method: 'GET' })
    ));

    await expect(screen.findByText('Server: Offline', {}, { timeout: 4000 })).resolves.toBeInTheDocument();
  });

  it('keeps endpoint input available but disables manual health checks while initial backend selection is pending', () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === `${LOCAL_API_URL}/info`) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }

      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<OptimizeAndExportPage />);

    expect(screen.getByText('Server: Checking')).toBeInTheDocument();
    expect(screen.getByText('Checking API endpoints...')).toBeInTheDocument();
    expect(screen.getByTitle(LOCAL_API_URL)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /check backend/i })).toBeEnabled();
  });

  it('does not overwrite a user-entered endpoint when background discovery finishes', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    let resolveDiscovery: (response: ReturnType<typeof healthyResponse>) => void = () => undefined;

    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/optimize/options')) {
        return Promise.resolve(optimizationOptionsResponse());
      }
      if (url === `${LOCAL_API_URL}/info`) {
        return new Promise(resolve => {
          resolveDiscovery = resolve;
        });
      }
      if (url === 'https://backend.example.test/info') {
        return Promise.resolve(healthyResponse({ app_version: 'custom-backend' }));
      }

      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<OptimizeAndExportPage />);

    await editBackendEndpoint(user, LOCAL_API_URL, 'https://backend.example.test');

    act(() => {
      resolveDiscovery(healthyResponse());
    });

    await waitFor(() => {
      expect(screen.queryByText('Checking API endpoints...')).not.toBeInTheDocument();
    });
    expect(screen.getByTitle('https://backend.example.test')).toBeInTheDocument();
  });

  it('ignores manual health check results for an endpoint that is no longer current', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    let resolveManualCheck: (response: ReturnType<typeof healthyResponse>) => void = () => undefined;

    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/optimize/options')) {
        return Promise.resolve(optimizationOptionsResponse());
      }
      if (url === `${LOCAL_API_URL}/info`) {
        return Promise.resolve(healthyResponse());
      }
      if (url === 'https://backend.example.test/info') {
        return new Promise(resolve => {
          resolveManualCheck = resolve;
        });
      }
      if (url === 'https://next-backend.example.test/info') {
        return new Promise(() => undefined);
      }
      if (url.startsWith('https://') && url.endsWith('/info')) {
        return new Promise(() => undefined);
      }

      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    await editBackendEndpoint(user, LOCAL_API_URL, 'https://backend.example.test');
    await editBackendEndpoint(user, 'https://backend.example.test', 'https://next-backend.example.test');

    act(() => {
      resolveManualCheck(healthyResponse({ app_version: 'custom-backend' }));
    });

    await waitFor(() => {
      expect(screen.getByTitle('https://next-backend.example.test')).toBeInTheDocument();
    });
    expect(screen.getByText('Server: Checking')).toBeInTheDocument();
  });

  it('warns when frontend and backend versions differ', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => (
      respondWithHealthyBackend(url, { app_version: 'backend-test' })
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText(/frontend and backend versions do not match/i)).resolves.toBeInTheDocument();
  });

  it('does not warn when frontend and backend versions match', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => (
      respondWithHealthyBackend(url)
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/frontend and backend versions do not match/i)).not.toBeInTheDocument();
  });

  it('shows a selected backend claimed performance score', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => (
      respondWithHealthyBackend(url, {
        claimed_performance: {
          score: 41.524445,
          app_version: 'frontend-test',
          measured_at: '2026-08-28T19:12:54.974377+00:00',
        },
      })
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Claimed performance: 41.52')).resolves.toBeInTheDocument();
  });

  it('warns when frontend and backend versions match but are dirty', async () => {
    mockCurrentAppVersion.value = 'frontend-test-dirty';
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => (
      respondWithHealthyBackend(url, { app_version: 'frontend-test-dirty' })
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText(/frontend and backend versions do not match/i)).resolves.toBeInTheDocument();
  });

  it('reports a failed info probe through the Status icon only', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation(() => Promise.resolve({ ok: false, status: 503 }));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Offline')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Offline`)).toHaveAttribute(
      'title',
      'Offline. Backend info request failed with status 503.'
    );
    expect(screen.queryByText(/backend info request failed/i)).not.toBeInTheDocument();
  });

  it('reports an unreachable backend through the Status icon only', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation(() => Promise.reject(new Error('connection refused')));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Offline')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Offline`)).toHaveAttribute(
      'title',
      'Offline. Backend is not responding.'
    );
    expect(screen.queryByText(/is not responding/i)).not.toBeInTheDocument();
  });

  it('reports an incompatible backend through the Status icon only', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => Promise.resolve(
      String(url).endsWith('/optimize/options')
        ? optimizationOptionsResponse()
        : healthyResponse({ api_version: '0.1.0' })
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Incompatible')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Incompatible`)).toHaveAttribute(
      'title',
      'Incompatible. Unsupported API version "0.1.0". Expected "0.2.0".'
    );
    expect(screen.queryByText(/unsupported api version/i)).not.toBeInTheDocument();
  });

  it('shows a backend check failure message', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network failed'));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Offline')).resolves.toBeInTheDocument();
    expect(screen.getAllByText('Not responding')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /optimize and download/i })).toBeDisabled();
    expect(screen.getByText(/backend unavailable/i)).toBeInTheDocument();
  });

  it.each([
    ['an unexpected service', { service_name: 'different-service' }, /service: different-service \(expected nurse-scheduling-api\)/i],
    ['an unsupported API version', { api_version: '2' }, /API version: 2 \(expected 0\.2\.0\)/i],
    ['a backend that is not ready', { status: 'starting' }, /status: starting \(expected ready\)/i],
    ['missing app version metadata', { app_version: undefined }, /backend version: missing/i],
  ])('warns about %s and allows explicit selection', async (_label, overrides, warning) => {
    const user = userEvent.setup();
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => (
      respondWithHealthyBackend(url, overrides)
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Incompatible')).resolves.toBeInTheDocument();
    expect(screen.queryByText('Not responding')).not.toBeInTheDocument();
    expect(screen.getByText(/auto found no compatible backend/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Optimize and Download' })).toBeDisabled();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await user.click(screen.getByLabelText(`Select ${LOCAL_API_URL}`));

    expect(screen.getAllByText(warning).length).toBeGreaterThan(0);
    expect(screen.getByText('Incompatible backend. The request may fail.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Optimize Anyway and Download' })).toBeEnabled();
  });

  it('sends to an explicitly selected incompatible backend', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(healthyResponse({ api_version: 'alpha' }))
      .mockResolvedValueOnce(optimizationOptionsResponse())
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        text: vi.fn().mockResolvedValue('request rejected by old API'),
      });

    render(<OptimizeAndExportPage />);

    await screen.findByText('Server: Incompatible');
    await user.click(screen.getByLabelText(`Select ${LOCAL_API_URL}`));
    await user.click(screen.getByRole('button', { name: 'Optimize Anyway and Download' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `${LOCAL_API_URL}/schedule_spec/optimize`,
      expect.objectContaining({ method: 'POST' })
    ));
    await expect(screen.findByText('Server error (422): request rejected by old API')).resolves.toBeInTheDocument();
  });

  it.each(['success', 'no schedule', 'backend error'])('translates %s after changing language during and after a run', async outcome => {
    const user = userEvent.setup();
    let finishJob: (response: unknown) => void = () => {};
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => optimizeJobResponse({ id: 'locale-test' }) })
      .mockImplementationOnce(() => new Promise(resolve => { finishJob = resolve; }))
      .mockResolvedValueOnce({
        ok: true, blob: async () => new Blob(['xlsx']), headers: new Headers(),
      })
      .mockResolvedValueOnce({ ok: true });
    render(<I18nProvider><OptimizeAndExportPage /></I18nProvider>);
    await user.click(screen.getByRole('button', { name: 'Optimize and Download' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      LOCAL_API_URL + '/optimize/locale-test', expect.objectContaining({ method: 'GET' }),
    ));
    const requestCount = vi.mocked(fetch).mock.calls.length;
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-TW');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    expect(vi.mocked(fetch).mock.calls.length).toBe(requestCount);

    await act(async () => { finishJob({
      ok: true,
      json: async () => optimizeJobResponse({
        id: 'locale-test', state: 'completed',
        outcome: outcome === 'success' ? 'optimal' : 'infeasible',
        solverStatus: 'DONE',
        error: outcome === 'backend error' ? 'Backend supplied detail' : null,
      }),
    }); });
    const chinese = outcome === 'success' ? '班表已成功完成最佳化並下載！'
      : outcome === 'no schedule' ? '沒有可下載的班表。工作結果：infeasible' : 'Backend supplied detail';
    expect(await screen.findByText(chinese)).toBeInTheDocument();

    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    const english = outcome === 'success' ? 'Schedule optimized and downloaded successfully!'
      : outcome === 'no schedule' ? 'No downloadable schedule is available. Job outcome: infeasible' : 'Backend supplied detail';
    expect(screen.getByText(english)).toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/schedule_spec/optimize'))).toHaveLength(1);
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it('keeps a successful download when best-effort job cleanup fails', async () => {
    const user = userEvent.setup();
    const appendChildSpy = vi.spyOn(document.body, 'appendChild');
    const removeChildSpy = vi.spyOn(document.body, 'removeChild');

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({
          id: 'opt_test',
          state: 'queued',
          terminal: false,
          queue_position: 1,
          result: null,
          error: null,
          controls: { cancellable: true, early_completion_available: false },
          links: {
            self: '/optimize/opt_test',
            events: '/optimize/opt_test/events',
            cancellation: '/optimize/opt_test/cancel',
            early_completion: '/optimize/opt_test/finish-now',
            schedule: null,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({
          id: 'opt_test',
          state: 'completed',
          terminal: true,
          queue_position: null,
          result: {
            outcome: 'optimal',
            score: 42000,
            solver_status: 'OPTIMAL',
            termination_reason: 'optimality_proven',
          },
          error: null,
          controls: { cancellable: false, early_completion_available: false },
          links: {
            self: '/optimize/opt_test',
            events: '/optimize/opt_test/events',
            cancellation: '/optimize/opt_test/cancel',
            early_completion: '/optimize/opt_test/finish-now',
            schedule: '/optimize/opt_test/xlsx',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(['xlsx'])),
        headers: new Headers({
          'Content-Disposition': 'attachment; filename=schedule.xlsx',
        }),
      })
      .mockRejectedValueOnce(new Error('cleanup failed'));

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(screen.findByText('Schedule optimized and downloaded successfully!')).resolves.toBeInTheDocument();
    expect(screen.getByText('Was this optimization result useful?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Star the project on GitHub' })).toBeInTheDocument();
    expect(screen.getByText('schedule.xlsx')).toBeInTheDocument();
    expect(screen.getByText('42,000')).toBeInTheDocument();
    expect(screen.getByText('OPTIMAL')).toBeInTheDocument();

    expect(fetch).toHaveBeenCalledWith('http://localhost:8000/schedule_spec/optimize', expect.objectContaining({ method: 'POST' }));
    const optimizeRequest = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
      ([url, init]) => url === 'http://localhost:8000/schedule_spec/optimize' && (init as RequestInit | undefined)?.method === 'POST'
    );
    const optimizeBody = optimizeRequest?.[1]?.body as FormData;
    expect(optimizeBody).toBeInstanceOf(FormData);
    expect(optimizeBody.get('schedule_spec_yaml')).toBeNull();
    expect(optimizeBody.get('schedule_spec_file')).toBeInstanceOf(File);
    expect((optimizeBody.get('schedule_spec_file') as File).name).toBe('schedule-spec.yaml');
    expect(optimizeBody.get('prettify')).toBe('true');
    expect(optimizeBody.get('timeout')).toBe('300');
    expect(optimizeBody.get('solver')).toBe('ortools/cp-sat');
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/optimize/opt_test',
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/optimize/opt_test/xlsx',
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/optimize/opt_test',
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(appendChildSpy).toHaveBeenCalled();
    expect(removeChildSpy).toHaveBeenCalled();

    const appendCallCount = appendChildSpy.mock.calls.length;
    const removeCallCount = removeChildSpy.mock.calls.length;
    await user.click(screen.getByRole('button', { name: /download again/i }));
    expect(appendChildSpy).toHaveBeenCalledTimes(appendCallCount + 1);
    expect(removeChildSpy).toHaveBeenCalledTimes(removeCallCount + 1);
  });

  it('anonymizes Schedule Spec by default and restores people IDs in the XLSX', async () => {
    const user = userEvent.setup();
    const xlsxBlob = new Blob(['xlsx']);
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec({
      descriptionData: 'sensitive schedule',
      peopleData: { items: [{ id: 'Alice', description: 'sensitive person', history: [] }], groups: [], history: [] },
    }));

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_anonymous', state: 'completed', outcome: 'optimal', score: 1, solverStatus: 'OPTIMAL',
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(xlsxBlob),
        headers: new Headers(),
      })
      .mockResolvedValueOnce({ ok: true });

    render(<OptimizeAndExportPage />);
    expect(screen.getByRole('checkbox', { name: /anonymize Schedule Spec/i })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await screen.findByText('Schedule optimized and downloaded successfully!');

    const submittedState = mockGenerateYamlFromState.mock.lastCall?.[0];
    expect(submittedState).toEqual(
      expect.objectContaining({
        people: expect.objectContaining({
          items: [{ id: 'P1', history: [] }],
        }),
      })
    );
    expect(submittedState).not.toHaveProperty('description');
    expect(submittedState.people.items[0]).not.toHaveProperty('description');
    expect(mockRestorePeopleIdsInXlsx).toHaveBeenCalledWith(xlsxBlob, new Map([['P1', 'Alice']]), 1);
  });

  it('sends and downloads original people IDs when anonymization is disabled', async () => {
    const user = userEvent.setup();
    const xlsxBlob = new Blob(['xlsx']);
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec({
      descriptionData: 'sensitive schedule',
      peopleData: { items: [{ id: 'Alice', description: 'sensitive person', history: [] }], groups: [], history: [] },
    }));

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_named', state: 'completed', outcome: 'optimal', score: 1, solverStatus: 'OPTIMAL',
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(xlsxBlob),
        headers: new Headers(),
      })
      .mockResolvedValueOnce({ ok: true });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('checkbox', { name: /anonymize Schedule Spec/i }));
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await screen.findByText('Schedule optimized and downloaded successfully!');

    expect(mockGenerateYamlFromState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        people: expect.objectContaining({
          items: [expect.objectContaining({ id: 'Alice' })],
        }),
      })
    );
    expect(mockRestorePeopleIdsInXlsx).not.toHaveBeenCalled();
  });

  it('shows all received SSE event types in the optimization event log', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;

    queueInitialLocalSelection(fetchMock)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_sse' })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_sse', state: 'completed', outcome: 'optimal', score: 42, solverStatus: 'OPTIMAL',
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(['xlsx'])),
        headers: new Headers({
          'Content-Disposition': 'attachment; filename=schedule.xlsx',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
      });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const eventSource = MockEventSource.instances[0];
    expect(eventSource.url).toBe('http://localhost:8000/optimize/opt_sse/events');
    act(() => {
      eventSource.emit('job.state_changed', { state: 'running' });
      eventSource.emit('job.phase_changed', {
        source: 'scheduler:phase',
        code: 'creating_shift_variables',
        message: 'Creating shift variables',
        elapsedSeconds: 0.12,
      });
      eventSource.emit('job.progressed', {
        source: 'ortools/cp-sat:solution-callback',
        currentBestScore: 12000,
        elapsedSeconds: 0.1,
        solutionIndex: 2,
        commentCount: 5,
      });
    });

    expect(screen.queryByRole('img', { name: /optimization progress chart/i })).not.toBeInTheDocument();

    act(() => {
      eventSource.emit('job.progressed', {
        source: 'ortools/cp-sat:solution-callback',
        currentBestScore: 10,
        elapsedSeconds: 0.2,
        solutionIndex: 3,
        commentCount: 3,
      });
      eventSource.emit('job.state_changed', { state: 'completed' });
      eventSource.emit('job.result_available', { outcome: 'optimal', score: 42 });
    });

    await expect(screen.findByText('Schedule optimized and downloaded successfully!')).resolves.toBeInTheDocument();
    expect(screen.getAllByText('job.state_changed')).toHaveLength(2);
    expect(screen.getByText('job.phase_changed')).toBeInTheDocument();
    expect(screen.getAllByText('Creating shift variables').length).toBeGreaterThan(0);
    expect(screen.getAllByText('job.progressed')).toHaveLength(2);
    expect(screen.getByText('job.result_available')).toBeInTheDocument();
    expect(screen.getAllByText(/Comments: 5/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Score: 12,000/).length).toBeGreaterThan(0);
    expect(screen.getByText(/"currentBestScore":12000/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /optimization progress chart/i })).toBeInTheDocument();
    expect(eventSource.close).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([url, init]) => (
      url === 'http://localhost:8000/optimize/opt_sse'
      && (init as RequestInit | undefined)?.method === 'GET'
    ))).toHaveLength(1);
  });

  it('warns before leaving the page only while an optimization runs', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_leave' })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_leave', state: 'completed', outcome: 'optimal', score: 42, solverStatus: 'OPTIMAL',
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(['xlsx'])),
        headers: new Headers({ 'Content-Disposition': 'attachment; filename=schedule.xlsx' }),
      })
      .mockResolvedValueOnce({ ok: true });
    const dispatchBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    render(<OptimizeAndExportPage />);
    expect(unsavedEditingState?.hasTabSwitchWarningActive()).toBe(false);
    expect(dispatchBeforeUnload()).toBe(false);

    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    expect(unsavedEditingState?.tabSwitchWarningMessage()).toBe(
      'The optimization keeps running and downloads the schedule when it finishes, but this page stops showing its progress. Leave this page?'
    );
    expect(dispatchBeforeUnload()).toBe(true);

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'completed' });
      MockEventSource.instances[0].emit('job.result_available', { outcome: 'optimal', score: 42 });
    });
    await expect(screen.findByText('Schedule optimized and downloaded successfully!')).resolves.toBeInTheDocument();

    await waitFor(() => {
      expect(unsavedEditingState?.hasTabSwitchWarningActive()).toBe(false);
      expect(dispatchBeforeUnload()).toBe(false);
    });
  });

  it('shows queued position updates received through SSE', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_queued', queuePosition: 3 })),
      });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    expect(screen.getByText('Queued, position 3')).toBeInTheDocument();
    expect(screen.getByText('Waiting in optimization queue at position 3.')).toBeInTheDocument();

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'queued', queue_position: 2 });
    });

    expect(screen.getByText('Queued, position 2')).toBeInTheDocument();
    expect(screen.getByText('Waiting in optimization queue at position 2.')).toBeInTheDocument();

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'running', queue_position: null });
    });

    expect(screen.getByText('running')).toBeInTheDocument();
    expect(screen.getByText('Waiting for first feasible solution...')).toBeInTheDocument();
  });

  it('does not send client heartbeats for durable jobs', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_heartbeat', queuePosition: 1 })),
      })
      .mockResolvedValue({ ok: true });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    expect(setIntervalSpy.mock.calls.some(([, delay]) => delay === 10_000)).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/heartbeat'))).toBe(false);
  });

  it('disables endpoint editing while an optimization job is active', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    queueInitialLocalSelection(fetchMock)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_active', queuePosition: 1 })),
      })
      .mockResolvedValue({ ok: true });

    render(<OptimizeAndExportPage />);
    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    expect(MockEventSource.instances[0].url).toBe(`${LOCAL_API_URL}/optimize/opt_active/events`);

    await user.dblClick(screen.getByTitle(LOCAL_API_URL));
    expect(screen.queryByDisplayValue(LOCAL_API_URL)).not.toBeInTheDocument();

  });

  it('falls back to polling when the SSE stream disconnects', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);
    const appendChildSpy = vi.spyOn(document.body, 'appendChild');
    const removeChildSpy = vi.spyOn(document.body, 'removeChild');

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_sse_drop' })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_sse_drop', state: 'completed', outcome: 'optimal', score: 77, solverStatus: 'OPTIMAL',
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(['xlsx'])),
        headers: new Headers({
          'Content-Disposition': 'attachment; filename=recovered.xlsx',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
      });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    act(() => {
      MockEventSource.instances[0].listeners.get('error')?.forEach(listener => {
        listener(new Event('error') as MessageEvent);
      });
    });

    expect(screen.getByText('Optimization event stream disconnected; falling back to polling')).toBeInTheDocument();
    expect(MockEventSource.instances[0].close).toHaveBeenCalled();

    await expect(screen.findByText('Schedule optimized and downloaded successfully!')).resolves.toBeInTheDocument();
    expect(screen.getByText('recovered.xlsx')).toBeInTheDocument();
    expect(appendChildSpy).toHaveBeenCalled();
    expect(removeChildSpy).toHaveBeenCalled();
    expect(MockEventSource.instances[0].close).toHaveBeenCalled();
  });

  it('can request current results or cancel an active SSE job', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_control' })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_control', state: 'running', earlyCompletionAvailable: false,
        })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_control', state: 'cancelling' })),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({
          id: 'opt_control', state: 'cancelled', error: 'Optimization cancelled.',
        })),
      });

    render(<I18nProvider><OptimizeAndExportPage /></I18nProvider>);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', {
        state: 'running',
        controls: { cancellable: true, early_completion_available: true },
      });
    });

    await user.click(screen.getByRole('button', { name: /get results now/i }));
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/optimize/opt_control/finish-now',
      expect.objectContaining({ method: 'POST' })
    );

    await user.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/optimize/opt_control/cancel',
      expect.objectContaining({ method: 'POST' })
    );

    expect(await screen.findByRole('button', { name: 'Cancelling...' })).toBeDisabled();
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-TW');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    expect(screen.getByRole('button', { name: '取消中…' })).toBeDisabled();
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    localStorage.removeItem(LOCALE_STORAGE_KEY);

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'cancelled' });
    });

    await expect(screen.findByText('Optimization cancelled.')).resolves.toBeInTheDocument();
  });

  it('keeps the optimization event log pinned to bottom when new events arrive at bottom', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_scroll' })),
      });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const eventLog = screen.getByTestId('optimization-events-log');
    Object.defineProperty(eventLog, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(eventLog, 'scrollHeight', { configurable: true, value: 100 });
    eventLog.scrollTop = 0;

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'running' });
    });

    expect(eventLog.scrollTop).toBe(100);
  });

  it('does not move the optimization event log when new events arrive while scrolled up', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('EventSource', MockEventSource);

    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(optimizeJobResponse({ id: 'opt_scroll' })),
      });

    render(<OptimizeAndExportPage />);
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const eventLog = screen.getByTestId('optimization-events-log');
    Object.defineProperty(eventLog, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(eventLog, 'scrollHeight', { configurable: true, value: 300 });
    eventLog.scrollTop = 50;

    act(() => {
      MockEventSource.instances[0].emit('job.state_changed', { state: 'running' });
    });

    expect(eventLog.scrollTop).toBe(50);
  });

  it('forbids sending and instructs users to set dates when date data is empty', async () => {
    const user = userEvent.setup();
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec({
      dateData: { range: { startDate: undefined, endDate: undefined }, items: [], groups: [] },
    }));

    render(<OptimizeAndExportPage />);

    expect(screen.getByText(/Please set up your dates first by visiting the/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dates' })).toHaveAttribute('href', '/dates');

    const optimizeButton = screen.getByRole('button', { name: /optimize and download/i });
    expect(optimizeButton).toBeDisabled();
    await user.click(optimizeButton);

    expect(fetch).not.toHaveBeenCalledWith('http://localhost:8000/schedule_spec/optimize', expect.anything());
  });

  it('forbids sending and instructs users to set people when people data is empty', async () => {
    const user = userEvent.setup();
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec({
      peopleData: { items: [], groups: [], history: [] },
    }));

    render(<OptimizeAndExportPage />);

    expect(screen.getByText(/Please set up your people first by visiting the/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'People' })).toHaveAttribute('href', '/people');

    const optimizeButton = screen.getByRole('button', { name: /optimize and download/i });
    expect(optimizeButton).toBeDisabled();
    await user.click(optimizeButton);

    expect(fetch).not.toHaveBeenCalledWith('http://localhost:8000/schedule_spec/optimize', expect.anything());
  });

  it('forbids sending and instructs users to set shift types when shift type data is empty', async () => {
    const user = userEvent.setup();
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec({
      shiftTypeData: { items: [], groups: [] },
    }));

    render(<OptimizeAndExportPage />);

    expect(screen.getByText(/Please set up your shift types first by visiting the/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shift Types' })).toHaveAttribute('href', '/shift-types');

    const optimizeButton = screen.getByRole('button', { name: /optimize and download/i });
    expect(optimizeButton).toBeDisabled();
    await user.click(optimizeButton);

    expect(fetch).not.toHaveBeenCalledWith('http://localhost:8000/schedule_spec/optimize', expect.anything());
  });
});

describe('OptimizeAndExportPage backend authentication', () => {
  const AUTH_STORAGE_KEY = 'nurse-scheduling-optimize-server-options';
  const BACKEND_TOKEN = 'shared-backend-token';
  const protectedInfoResponse = () => healthyResponse({ auth: { required: true, scheme: 'bearer' } });
  const unauthorizedResponse = () => ({
    ok: false,
    status: 401,
    text: vi.fn().mockResolvedValue(JSON.stringify({ detail: 'Backend credentials are required.' })),
  });

  const readStoredServers = () => JSON.parse(
    window.localStorage.getItem(AUTH_STORAGE_KEY) ?? '{"servers":[]}'
  ).servers as Array<{ endpoint: string; token?: string }>;

  const respondByUrl = (fetchMock: ReturnType<typeof vi.fn>) => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/info')) {
        return Promise.resolve(protectedInfoResponse());
      }
      if (requestUrl.endsWith('/optimize/options')) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        return Promise.resolve(
          headers.Authorization === `Bearer ${BACKEND_TOKEN}`
            ? optimizationOptionsResponse()
            : unauthorizedResponse()
        );
      }
      return Promise.resolve({ ok: true, json: vi.fn().mockResolvedValue({}) });
    });
    return fetchMock;
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    MockEventSource.instances = [];
    mockGenerateYamlFromState.mockReturnValue('apiVersion: alpha\ndescription: baseline\n');
    mockRestorePeopleIdsInXlsx.mockClear();
    mockRestorePeopleIdsInXlsx.mockImplementation(async blob => blob);
    mockUseScheduleSpec.mockReturnValue(createScheduleSpec());
    mockCurrentAppVersion.value = 'frontend-test';
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('EventSource', undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  });

  it('keeps working unchanged against backends that do not advertise authentication', async () => {
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /enter token for/i })).not.toBeInTheDocument();
    const optionsCall = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
      ([url]) => String(url).endsWith('/optimize/options')
    );
    expect(optionsCall).toBeDefined();
    expect((optionsCall?.[1] as RequestInit | undefined)?.headers ?? {}).not.toHaveProperty('Authorization');
  });

  it('reports that credentials are required and prompts for a token', async () => {
    respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Credentials required')).resolves.toBeInTheDocument();
    // The token row and the Status icon carry this state, so the description line stays short.
    expect(screen.getByText('Token required')).toBeInTheDocument();
    expect(screen.queryByText(/Last checked:.*credential/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Credentials required`)).toHaveAttribute(
      'title',
      'Credentials required. Select Enter token to continue.'
    );
    expect(screen.getByRole('button', { name: `Enter token for ${LOCAL_API_URL}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /optimize and download/i })).toBeDisabled();
  });

  it('authorizes the backend with an entered token and remembers it when asked', async () => {
    const user = userEvent.setup();
    respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Credentials required');

    await user.click(screen.getByRole('button', { name: `Enter token for ${LOCAL_API_URL}` }));
    await user.type(screen.getByLabelText(`Token for ${LOCAL_API_URL}`), BACKEND_TOKEN);
    await user.click(screen.getByRole('checkbox', { name: /remember on this device/i }));
    await user.click(screen.getByRole('button', { name: `Save token for ${LOCAL_API_URL}` }));

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getByText('Token saved on this device')).toBeInTheDocument();
    expect(readStoredServers()).toEqual([{ endpoint: LOCAL_API_URL, token: BACKEND_TOKEN }]);
  });

  it('uses a token for the session only when it is not remembered', async () => {
    const user = userEvent.setup();
    respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Credentials required');

    await user.click(screen.getByRole('button', { name: `Enter token for ${LOCAL_API_URL}` }));
    await user.type(screen.getByLabelText(`Token for ${LOCAL_API_URL}`), BACKEND_TOKEN);
    await user.click(screen.getByRole('button', { name: `Save token for ${LOCAL_API_URL}` }));

    await expect(screen.findByText('Server: Online')).resolves.toBeInTheDocument();
    expect(screen.getByText('Token set for this session')).toBeInTheDocument();
    expect(readStoredServers()).toEqual([{ endpoint: LOCAL_API_URL }]);
  });

  it.each([false, true])('keeps the entered backend token when another tab changes language: %s', async changesLocale => {
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    const user = userEvent.setup();
    const fetchMock = respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);
    render(<I18nProvider><OptimizeAndExportPage /></I18nProvider>);
    await screen.findByText('Server: Credentials required');
    await user.click(screen.getByRole('button', { name: `Enter token for ${LOCAL_API_URL}` }));
    await user.type(screen.getByLabelText(`Token for ${LOCAL_API_URL}`), BACKEND_TOKEN);
    await user.click(screen.getByRole('button', { name: `Save token for ${LOCAL_API_URL}` }));
    await screen.findByText('Server: Online');
    if (changesLocale) {
      await act(async () => {
        localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-TW');
        window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'zh-TW' }));
      });
    }
    const optionsCall = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/optimize/options')).at(-1);
    expect((optionsCall?.[1] as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${BACKEND_TOKEN}` });
    expect(screen.getByRole('button', { name: changesLocale ? '最佳化並下載' : 'Optimize and Download', exact: true })).toBeEnabled();
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it('sends a remembered token with optimization requests', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [{ endpoint: LOCAL_API_URL, token: BACKEND_TOKEN }],
      selectedServerEndpoint: 'auto',
    }));
    const fetchMock = respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/schedule_spec/optimize'))).toBe(true));
    const createCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/schedule_spec/optimize'));
    expect((createCall?.[1] as RequestInit).headers).toMatchObject({
      Authorization: `Bearer ${BACKEND_TOKEN}`,
    });
  });

  it('reports a rejected token and forgets it on request', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [{ endpoint: LOCAL_API_URL, token: 'stale-token' }],
      selectedServerEndpoint: 'auto',
    }));
    respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Credentials required')).resolves.toBeInTheDocument();
    // A rejected token is distinguished only by the Status icon and its hover text.
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Credentials rejected`)).toHaveAttribute(
      'title',
      'Credentials rejected. Select Change to enter the current token.'
    );
    expect(screen.queryByText(/Last checked:.*rejected/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: `Forget token for ${LOCAL_API_URL}` }));

    await waitFor(() => expect(readStoredServers()).toEqual([{ endpoint: LOCAL_API_URL }]));
    expect(screen.getByRole('button', { name: `Enter token for ${LOCAL_API_URL}` })).toBeInTheDocument();
  });

  it('surfaces a credentials failure that happens during a run', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [{ endpoint: LOCAL_API_URL, token: BACKEND_TOKEN }],
      selectedServerEndpoint: 'auto',
    }));
    // The token is rotated on the backend after the page has already gone online, so
    // discovery keeps succeeding while the run itself is refused.
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/info')) {
        return Promise.resolve(protectedInfoResponse());
      }
      if (requestUrl.endsWith('/optimize/options')) {
        return Promise.resolve(optimizationOptionsResponse());
      }
      return Promise.resolve(unauthorizedResponse());
    });

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');
    await user.click(screen.getByRole('button', { name: /optimize and download/i }));

    await expect(
      screen.findByText('Backend credentials are missing or invalid. Enter the backend token and try again.')
    ).resolves.toBeInTheDocument();
  });

  it('keeps each backend token scoped to its own endpoint', async () => {
    const SECOND_API_URL = 'http://localhost:8100';
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [
        { endpoint: LOCAL_API_URL, token: BACKEND_TOKEN },
        { endpoint: SECOND_API_URL, token: 'second-backend-token' },
      ],
      selectedServerEndpoint: 'auto',
    }));
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    respondByUrl(fetchMock);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    await waitFor(() => {
      const optionsCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/optimize/options'));
      expect(optionsCalls.length).toBeGreaterThanOrEqual(2);
    });
    const tokenFor = (endpoint: string) => {
      const call = fetchMock.mock.calls.find(([url]) => String(url) === `${endpoint}/optimize/options`);
      return ((call?.[1] as RequestInit | undefined)?.headers as Record<string, string> | undefined)?.Authorization;
    };

    expect(tokenFor(LOCAL_API_URL)).toBe(`Bearer ${BACKEND_TOKEN}`);
    expect(tokenFor(SECOND_API_URL)).toBe('Bearer second-backend-token');
  });

  it('drops a stored token when the backend URL is retyped', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [{ endpoint: LOCAL_API_URL, token: BACKEND_TOKEN }],
      selectedServerEndpoint: 'auto',
    }));
    respondByUrl(fetch as unknown as ReturnType<typeof vi.fn>);

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Online');

    await user.dblClick(screen.getByTitle(LOCAL_API_URL));
    const endpointInput = screen.getByDisplayValue(LOCAL_API_URL);
    await user.clear(endpointInput);
    await user.type(endpointInput, 'http://localhost:9000{Enter}');

    await waitFor(() => expect(readStoredServers()).toEqual([{ endpoint: 'http://localhost:9000' }]));
  });

  it('marks a backend that requires an unsupported authentication scheme as incompatible', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => Promise.resolve(
      String(url).endsWith('/info')
        ? healthyResponse({ auth: { required: true, scheme: 'basic' } })
        : unauthorizedResponse()
    ));

    render(<OptimizeAndExportPage />);

    await expect(screen.findByText('Server: Incompatible')).resolves.toBeInTheDocument();
    expect(screen.getByLabelText(`${LOCAL_API_URL} status: Incompatible`)).toHaveAttribute(
      'title',
      expect.stringContaining('Unsupported authentication scheme "basic"')
    );
  });

  it('blocks a selected backend that requires Basic authentication even when its options are public', async () => {
    const user = userEvent.setup();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(healthyResponse({ auth: { required: true, scheme: 'basic' } }))
      .mockResolvedValueOnce(optimizationOptionsResponse());

    render(<OptimizeAndExportPage />);
    await screen.findByText('Server: Incompatible');
    await user.click(screen.getByLabelText(`Select ${LOCAL_API_URL}`));

    expect(screen.queryByRole('button', { name: 'Optimize Anyway and Download' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Optimize and Download' })).toBeDisabled();
    expect(screen.getByText('This backend requires basic authentication. The app supports bearer tokens.')).toBeVisible();
  });

  it('opens with default backends when device storage is blocked', async () => {
    queueInitialLocalSelection(fetch as unknown as ReturnType<typeof vi.fn>);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle(LOCAL_API_URL)).resolves.toBeInTheDocument();
  });

  it('keeps migrated legacy backends when device storage cannot save them', async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      servers: [{ endpoint: 'http://localhost:9001' }],
      selectedServerEndpoint: 'http://localhost:9001',
    }));
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string) => respondWithHealthyBackend(String(url))
    );
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle('http://localhost:9001')).resolves.toBeInTheDocument();
  });

  it('keeps valid stored backends next to invalid entries', async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
      appVersion: 'frontend-test',
      servers: [null, 'bad-entry', { endpoint: 'http://localhost:9000' }],
      selectedServerEndpoint: 'http://localhost:9000',
    }));
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string) => respondWithHealthyBackend(String(url))
    );

    render(<OptimizeAndExportPage />);

    await expect(screen.findByTitle('http://localhost:9000')).resolves.toBeInTheDocument();
  });
});
