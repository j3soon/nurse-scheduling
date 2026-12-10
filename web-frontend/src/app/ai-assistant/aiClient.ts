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

import type { SessionEvent, SessionStreamOptions } from './sessionEvents';
import { isCostSummary, isProviderCallCost } from './costs';
import { messageId as newMessageId } from './assistantEvents';
import {
  buildAuthHeaders,
  parseAuthRequirement,
  type AuthRequirement,
} from '@/utils/backendAuth';
import type { OptimizationProgressPoint } from '@/components/OptimizationProgressChart';
import { CURRENT_APP_VERSION } from '@/utils/version';

export interface ToolActivity {
  replayArguments?: string;
  toolCallId?: string;
  name: string;
  arguments: string;
  result: string;
  ok: boolean;
  // The trusted Schedule Spec check that `result` ends with, when the tool changed the working copy.
  scheduleSpecCheck?: ScheduleSpecCheck;
}

export interface ScheduleSpecCheck {
  ok: boolean;
  text: string;
}

// A run's validated Schedule Spec, which the backend adopted. The browser applies each run once.
export interface ScheduleSpecApplied {
  runId: string;
  scheduleSpecYaml: string;
  diff: string;
  // The backend dropped a browser Schedule Spec update that arrived during the run.
  replacedQueuedScheduleSpec: boolean;
}

export type ToolStartActivity = Pick<ToolActivity, 'toolCallId' | 'name' | 'arguments'>;

export interface OptimizationActivity {
  jobId: string;
  state: string;
  terminal: boolean;
  downloadable: boolean;
  scoreCurve?: OptimizationProgressPoint[];
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  elapsedSeconds?: number;
  finishNowRequestedBy?: 'user' | 'assistant';
  earlyCompletionAvailable?: boolean;
  result?: { outcome?: string; score?: number; solverStatus?: string; terminationReason?: string };
  error?: { code?: string; message?: string };
  request?: { solver?: string; timeoutSeconds?: number };
  backend?: {
    url?: string;
    appVersion?: string;
    apiVersion?: string;
    serviceName?: string;
    deploymentId?: string;
    instanceId?: string;
    requestTimeoutSeconds?: number;
    claimedPerformance?: { score: number; appVersion: string; measuredAt: string };
  };
}

export interface OptimizationProgressActivity {
  jobId: string;
  point: OptimizationProgressPoint;
}

export interface ContextUsage {
  usedChars: number;
  maxChars: number;
  // Current LLM context tokens. The limit is optional when model metadata is unavailable.
  usedTokens?: number;
  estimated?: boolean;
  maxTokens?: number;
}

export interface SessionReset {
  runIds: string[];
  activeRunId: string | null;
  terminalRunIds: string[];
  incomplete: boolean;
}

export interface AiCapabilities {
  model_selection?: boolean;
  app_version?: string;
  saved_chat_export?: boolean;
  auth: AuthRequirement | null;
  session_retention_seconds: number;
  file_attachments: {
    enabled: boolean;
    max_files: number;
    max_bytes_per_file: number;
    max_bytes_per_session: number;
    retained?: boolean;
  };
}

export interface ModelSelection {
  model: string;
  reasoning: string;
}

function parseModelSelection(body: unknown): ModelSelection {
  const selection = body as Partial<ModelSelection> | null;
  if (!selection || typeof selection.model !== 'string' || !selection.model
    || typeof selection.reasoning !== 'string' || !selection.reasoning) {
    throw new Error('The AI backend returned invalid model settings.');
  }
  return selection as ModelSelection;
}

// The session's saved model settings, and whether an accepted run fixed the model.
export interface SessionModelSelection {
  selection: ModelSelection;
  locked: boolean;
}

function parseSessionModelSelection(body: unknown): SessionModelSelection {
  const { locked, ...selection } = (body ?? {}) as { locked?: unknown };
  if (typeof locked !== 'boolean') throw new Error('The AI backend returned invalid model settings.');
  return { selection: parseModelSelection(selection), locked };
}

export async function getSessionModelSelection(
  sessionId: string, signal: AbortSignal, authToken: string | null, endpoint: string,
): Promise<SessionModelSelection> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/model-selection`, {
    signal, credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
  return parseSessionModelSelection(await response.json());
}

export async function updateSessionModelSelection(
  sessionId: string, selection: ModelSelection, authToken: string | null, endpoint: string,
): Promise<SessionModelSelection> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/model-selection`, {
    method: 'PUT', credentials: 'include',
    headers: authorizedHeaders(authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(selection),
  });
  if (!response.ok) throw await responseError(response);
  return parseSessionModelSelection(await response.json());
}

export interface AvailableModel {
  id: string;
  name: string;
  context_tokens?: number | null;
  default_reasoning: string;
  reasoning_options: { id: string; label: string }[];
}

function isAvailableModel(value: unknown): value is AvailableModel {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string'
    || (value.context_tokens != null && typeof value.context_tokens !== 'number')
    || typeof value.default_reasoning !== 'string' || !Array.isArray(value.reasoning_options)) return false;
  const options: unknown[] = value.reasoning_options;
  return options.every(option => isRecord(option) && typeof option.id === 'string' && typeof option.label === 'string')
    && options.some(option => isRecord(option) && option.id === value.default_reasoning);
}

export async function getModels(signal: AbortSignal, authToken: string | null, endpoint: string): Promise<{
  default_model: string; models: AvailableModel[];
}> {
  const response = await fetch(`${endpoint}/models`, {
    signal, credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
  const body: unknown = await response.json();
  if (!isRecord(body) || typeof body.default_model !== 'string' || !Array.isArray(body.models)
    || !body.models.every(isAvailableModel)) {
    throw new Error('The AI backend returned an invalid model list.');
  }
  return { default_model: body.default_model, models: body.models };
}

export interface UploadedFile {
  id: string;
  filename: string;
  media_type: string;
  bytes: number;
}

// The request messages added since the last assistant reply, in the order the model receives them.
export interface ModelInputMessage {
  kind: 'app' | 'question' | 'optimizer' | 'status';
  content: string;
  // Absolute history position of an app event, so a retried turn does not show it twice.
  index?: number;
  // Topic of an app event or status message, such as Proposal Rejected.
  title?: string;
}

export interface ModelInput {
  scheduleSpecYaml?: string;
  system: string;
  messages: ModelInputMessage[];
}

const MODEL_INPUT_KINDS = new Set(['app', 'question', 'optimizer', 'status']);

function isModelInputMessage(value: unknown): value is ModelInputMessage {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Partial<ModelInputMessage>;
  return typeof message.kind === 'string' && MODEL_INPUT_KINDS.has(message.kind)
    && typeof message.content === 'string'
    && (message.title === undefined || typeof message.title === 'string')
    && (message.kind === 'app' ? Number.isSafeInteger(message.index)
      : (message.kind === 'status' && message.index !== undefined ? Number.isSafeInteger(message.index) : message.index === undefined));
}

interface SessionResponse {
  id: string;
}

interface SessionStatusResponse {
  expires_in_seconds: number;
}

interface SsePayload {
  kind?: unknown;
  characters?: unknown;
  step?: unknown;
  summary?: unknown;
  keep_messages?: unknown;
  replay_arguments?: unknown;
  stop_reason?: unknown;
  context_note?: unknown;
  context_omitted?: unknown;
  reason?: unknown;
  tokens_before?: unknown;
  success?: unknown;
  aborted?: unknown;
  skipped?: unknown;
  estimated_tokens_after?: unknown;
  call_id?: unknown;
  status?: unknown;
  cost_usd?: unknown;
  usage?: unknown;
  provider_call_id?: unknown;
  response_model?: unknown;
  streaming_seconds?: unknown;
  time_to_first_output_seconds?: unknown;
  conversation?: unknown;
  run?: unknown;
  cost_summary?: unknown;
  model?: unknown;
  reasoning?: unknown;
  text?: unknown;
  message?: unknown;
  name?: unknown;
  diff?: unknown;
  download_id?: unknown;
  arguments?: unknown;
  result?: unknown;
  ok?: unknown;
  schedule_spec_yaml?: unknown;
  system?: unknown;
  messages?: unknown;
  used_tokens?: unknown;
  max_tokens?: unknown;
  estimated?: unknown;
  message_id?: unknown;
  tool_call_id?: unknown;
  run_id?: unknown;
  trigger?: unknown;
  job_id?: unknown;
  state?: unknown;
  terminal?: unknown;
  downloadable?: unknown;
  error?: unknown;
  request?: unknown;
  backend?: unknown;
  progress?: unknown;
  score_curve?: unknown;
  created_at?: unknown;
  started_at?: unknown;
  finished_at?: unknown;
  elapsed_seconds?: unknown;
  finish_now_requested_by?: unknown;
  controls?: unknown;
  used_chars?: unknown;
  max_chars?: unknown;
  dropped?: unknown;
  events?: unknown;
  incomplete?: unknown;
  active_run_id?: unknown;
  schedule_spec_check?: unknown;
  replaced_queued_schedule_spec?: unknown;
}

// Older backends omit the ID, so callers fall back to matching by tool name.
function toolCallIdentity(payload: SsePayload): Pick<ToolActivity, 'toolCallId'> {
  return typeof payload.tool_call_id === 'string' && payload.tool_call_id
    ? { toolCallId: payload.tool_call_id }
    : {};
}

export class AiHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AiHttpError';
  }
}

export class AiStaleRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiStaleRunError';
  }
}

export function isAuthenticationError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'status' in error
    && error.status === 401;
}

export const PRODUCTION_AI_API_URL = 'https://api.nursescheduling.org/ai';
export const LOCAL_AI_API_URL = 'http://localhost:8001';
export const DEFAULT_SESSION_RETENTION_SECONDS = 30 * 24 * 60 * 60;

export function getAiBaseUrl(): string {
  const configuredUrl = process.env.NEXT_PUBLIC_AI_API_URL?.trim().replace(/\/$/, '');
  if (configuredUrl) return configuredUrl;
  return PRODUCTION_AI_API_URL;
}

/** Return the AI token that a development server received for its default AI backend. */
export function getDevelopmentAiToken(): string | null {
  // Only `next dev` uses this preset. Production builds skip it.
  if (process.env.NODE_ENV !== 'development') return null;
  return process.env.NEXT_PUBLIC_DEV_AI_TOKEN?.trim() || null;
}

export const SAME_ORIGIN_AI_API_PATH = '/ai';

export function isOfficialAiEndpoint(endpoint: string): boolean {
  if (endpoint === SAME_ORIGIN_AI_API_PATH) return true;
  return normalizeAiEndpoint(endpoint) === PRODUCTION_AI_API_URL;
}

export function normalizeAiEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim();
  if (!trimmed) return '';
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `${/^(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(trimmed) ? 'http' : 'https'}://${trimmed.replace(/^\/+/, '')}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

async function responseError(response: Response): Promise<Error> {
  try {
    const body = await response.json() as { detail?: unknown };
    if (typeof body.detail === 'string') return new AiHttpError(body.detail, response.status);
  } catch {
    // Fall back to a stable error when the response is not JSON.
  }
  return new AiHttpError(`The AI backend returned HTTP ${response.status}.`, response.status);
}

function authorizedHeaders(
  token: string | null,
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  if (token === null && headers === undefined) return undefined;
  return { ...headers, ...buildAuthHeaders(token) };
}

export async function getCapabilities(signal?: AbortSignal, endpoint = getAiBaseUrl()): Promise<AiCapabilities> {
  const response = await fetch(`${endpoint}/capabilities`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) throw await responseError(response);

  const body = await response.json() as Partial<AiCapabilities>;
  const auth = parseAuthRequirement(body.auth);
  const sessionRetention = body.session_retention_seconds ?? DEFAULT_SESSION_RETENTION_SECONDS;
  const files = body.file_attachments;
  if (
    !Number.isInteger(sessionRetention)
    || sessionRetention <= 0
    || files?.enabled !== true
    || !Number.isInteger(files.max_files)
    || files.max_files <= 0
    || !Number.isInteger(files.max_bytes_per_file)
    || files.max_bytes_per_file <= 0
    || !Number.isSafeInteger(files.max_bytes_per_session)
    || files.max_bytes_per_session <= 0
    || (files.retained !== undefined && typeof files.retained !== 'boolean')
    || (body.saved_chat_export !== undefined && typeof body.saved_chat_export !== 'boolean')
  ) {
    throw new Error('The AI backend returned invalid capabilities.');
  }
  return {
    ...body,
    app_version: typeof body.app_version === 'string' && body.app_version.trim() ? body.app_version : undefined,
    auth,
    session_retention_seconds: sessionRetention,
  } as AiCapabilities;
}

export async function getBackendVersion(signal?: AbortSignal, endpoint = getAiBaseUrl()): Promise<string | undefined> {
  // Shared deployments mount AI at /ai and expose optimizer identity at its parent.
  const baseUrl = endpoint.replace(/\/+$/, '');
  if (!baseUrl.endsWith('/ai')) return undefined;
  try {
    const response = await fetch(`${baseUrl.slice(0, -3)}/info`, {
      credentials: 'omit',
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(5000)]),
    });
    if (!response.ok) return undefined;
    const body = await response.json() as { app_version?: unknown };
    return typeof body?.app_version === 'string' && body.app_version.trim() ? body.app_version.trim() : undefined;
  } catch {
    return undefined;
  }
}

// The AI server accepts only IANA timezone names. A browser reports an offset such
// as "+08:00", or "Etc/Unknown", when it cannot name the system timezone.
function frontendTimezoneField(): { frontend_timezone?: string } {
  const timezone: unknown = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof timezone === 'string' && /^[A-Za-z]/.test(timezone) && timezone !== 'Etc/Unknown'
    ? { frontend_timezone: timezone } : {};
}

export async function createSession(
  scheduleSpecYaml: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
  selection?: ModelSelection,
): Promise<string> {
  const response = await fetch(`${endpoint}/v1/sessions`, {
    method: 'POST',
    credentials: 'include',
    headers: authorizedHeaders(authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      schedule_spec_yaml: scheduleSpecYaml,
      selection,
      frontend_version: CURRENT_APP_VERSION,
      ai_endpoint: endpoint,
      ...frontendTimezoneField(),
    }),
  });
  if (!response.ok) throw await responseError(response);

  const body = await response.json() as Partial<SessionResponse>;
  if (typeof body.id !== 'string' || !body.id) {
    throw new Error('The AI backend returned an invalid session.');
  }
  return body.id;
}

export async function getSessionStatus(
  sessionId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<number> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}`, {
    credentials: 'include',
    headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);

  const body = await response.json() as Partial<SessionStatusResponse>;
  if (!Number.isInteger(body.expires_in_seconds) || (body.expires_in_seconds ?? 0) <= 0) {
    throw new Error('The AI backend returned an invalid session status.');
  }
  return body.expires_in_seconds as number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function textField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function isOptimizationScorePoint(value: unknown): value is OptimizationProgressPoint {
  return isRecord(value) && numberField(value.currentBestScore) !== undefined
    && typeof value.elapsedSeconds === 'number' && Number.isFinite(value.elapsedSeconds) && value.elapsedSeconds >= 0;
}

function optimizationDetails(payload: SsePayload): Partial<OptimizationActivity> {
  const result = record(payload.result);
  const error = record(payload.error);
  const request = record(payload.request);
  const backend = record(payload.backend);
  const claimed = record(backend.claimed_performance);
  const score = numberField(claimed.score);
  const curve = payload.score_curve;
  const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
  return {
    createdAt: timestamp(payload.created_at),
    startedAt: timestamp(payload.started_at),
    finishedAt: timestamp(payload.finished_at),
    elapsedSeconds: numberField(payload.elapsed_seconds),
    finishNowRequestedBy: payload.finish_now_requested_by === 'user' || payload.finish_now_requested_by === 'assistant'
      ? payload.finish_now_requested_by : undefined,
    earlyCompletionAvailable: record(payload.controls).early_completion_available === true,
    ...(Array.isArray(curve) && curve.every(isOptimizationScorePoint) ? { scoreCurve: curve } : {}),
    ...(payload.result ? { result: {
      outcome: textField(result.outcome),
      score: numberField(result.score),
      solverStatus: textField(result.solver_status),
      terminationReason: textField(result.termination_reason),
    } } : {}),
    ...(payload.error ? { error: { code: textField(error.code), message: textField(error.message) } } : {}),
    ...(payload.request ? { request: {
      solver: textField(request.solver), timeoutSeconds: numberField(request.timeout_seconds),
    } } : {}),
    ...(payload.backend ? { backend: {
      url: textField(backend.url),
      appVersion: textField(backend.app_version),
      apiVersion: textField(backend.api_version),
      serviceName: textField(backend.service_name),
      deploymentId: textField(backend.deployment_id),
      instanceId: textField(backend.instance_id),
      requestTimeoutSeconds: numberField(backend.request_timeout_seconds),
      ...(score !== undefined && score > 0 && typeof claimed.app_version === 'string'
        && typeof claimed.measured_at === 'string' && Number.isFinite(Date.parse(claimed.measured_at))
        ? { claimedPerformance: { score, appVersion: claimed.app_version, measuredAt: claimed.measured_at } } : {}),
    } } : {}),
  };
}

function consumeEvent(block: string, callbacks: SessionStreamOptions): void {
  const lines = block.split('\n');
  const eventId = Number(lines.find(line => line.startsWith('id:'))?.slice('id:'.length).trim());
  const eventType = lines.find(line => line.startsWith('event:'))?.slice('event:'.length).trim() ?? 'message';
  const rawData = lines
    .filter(line => line.startsWith('data:'))
    .map(line => line.slice('data:'.length).trimStart())
    .join('\n');
  if (!rawData) return;
  if (eventType !== 'session_reset' && Number.isSafeInteger(eventId) && eventId > 0
    && eventId <= (callbacks.lastEventId ?? 0)) return;

  let payload: SsePayload;
  try {
    const parsed: unknown = JSON.parse(rawData);
    if (!isRecord(parsed)) throw new Error();
    payload = parsed;
  } catch {
    throw new Error('The AI backend returned an invalid stream.');
  }

  let events: SessionEvent[];
  if (eventType === 'session_reset') {
    if (!Array.isArray(payload.events)) throw new Error('The AI backend returned an invalid recovery snapshot.');
    const recovery = payload.events.map((entry: unknown) => {
      if (!isRecord(entry) || typeof entry.type !== 'string' || !isRecord(entry.data)) {
        throw new Error('The AI backend returned an invalid recovery snapshot.');
      }
      return { type: entry.type, data: entry.data };
    });
    const recoveredEvents = recovery.flatMap(event => decodeEvent(event.type, event.data));
    const runIds = [...new Set(recovery.flatMap(event =>
      typeof event.data.run_id === 'string' ? [event.data.run_id] : []))];
    const reset = {
      runIds,
      terminalRunIds: recovery.flatMap(event =>
        ['done', 'stopped', 'stale', 'error'].includes(event.type) && typeof event.data.run_id === 'string'
          ? [event.data.run_id] : []),
      activeRunId: typeof payload.active_run_id === 'string' ? payload.active_run_id : null,
      incomplete: payload.incomplete === true,
    };
    events = [{ type: 'session_reset', reset }, ...recoveredEvents];
    if (payload.cost_summary !== undefined) {
      if (!isCostSummary(payload.cost_summary)) throw new Error('The AI backend returned invalid cost totals.');
      events.push({ type: 'cost_summary', conversation: payload.cost_summary });
    }
  } else {
    events = decodeEvent(eventType, payload);
  }

  // Validate the whole frame before acknowledging or applying it. Acknowledge
  // before handlers so a failing handler cannot repeat an event on every reconnect.
  if (Number.isSafeInteger(eventId) && eventId >= 0) {
    callbacks.lastEventId = eventId;
    callbacks.onEventId?.(eventId);
  }
  for (const event of events) callbacks.onEvent(event);
}

export function decodeEvent(eventType: string, payload: SsePayload): SessionEvent[] {
  const events: SessionEvent[] = [];
  const runId = typeof payload.run_id === 'string' ? payload.run_id : undefined;
  const emit = (event: SessionEvent) => events.push(runId === undefined ? event : { ...event, runId });
  if (runId) emit({ type: 'run_context', runId });

  if (eventType === 'generation_progress') {
    if (!['compaction', 'tool_calls'].includes(payload.kind as string)
      || !Number.isSafeInteger(payload.characters) || (payload.characters as number) < 0
      || !Number.isSafeInteger(payload.step) || (payload.step as number) < 1) {
      throw new Error('The AI backend returned invalid generation progress.');
    }
    emit({ type: 'generation_progress', kind: payload.kind as 'compaction' | 'tool_calls',
      characters: payload.characters as number, step: payload.step as number });
  } else if (eventType === 'compaction_start' || eventType === 'compaction_end') {
    if (!['threshold', 'overflow', 'manual'].includes(payload.reason as string)
      || !Number.isSafeInteger(payload.tokens_before) || (payload.tokens_before as number) < 0
      || (eventType === 'compaction_end' && (typeof payload.success !== 'boolean' || typeof payload.aborted !== 'boolean'
        || (payload.skipped !== undefined && (typeof payload.skipped !== 'boolean' || (payload.skipped && (payload.success || payload.aborted))))
        || (payload.estimated_tokens_after !== undefined && (!Number.isSafeInteger(payload.estimated_tokens_after) || (payload.estimated_tokens_after as number) < 0))
        || (payload.summary !== undefined && typeof payload.summary !== 'string')
        || (payload.characters !== undefined && (!Number.isSafeInteger(payload.characters) || (payload.characters as number) < 0))
        || (payload.step !== undefined && (!Number.isSafeInteger(payload.step) || (payload.step as number) < 1))
        || (payload.keep_messages !== undefined && (!Number.isSafeInteger(payload.keep_messages) || (payload.keep_messages as number) < 0))))) {
      throw new Error('The AI backend returned invalid compaction status.');
    }
    const common = { reason: payload.reason as 'threshold' | 'overflow' | 'manual', tokensBefore: payload.tokens_before as number };
    if (eventType === 'compaction_start') emit({ type: 'compaction_start', ...common });
    else emit({ type: 'compaction_end', ...common, success: payload.success as boolean, aborted: payload.aborted as boolean,
      ...(payload.skipped === undefined ? {} : { skipped: payload.skipped as boolean }),
      ...(payload.summary === undefined ? {} : { summary: payload.summary as string }),
      ...(payload.keep_messages === undefined ? {} : { keepMessages: payload.keep_messages as number }),
      ...(payload.characters === undefined ? {} : { characters: payload.characters as number }),
      ...(payload.step === undefined ? {} : { step: payload.step as number }),
      ...(payload.estimated_tokens_after === undefined ? {} : { estimatedTokensAfter: payload.estimated_tokens_after as number }) });
  } else if (eventType === 'provider_call') {
    const call = { callId: payload.call_id, model: payload.model, reasoning: payload.reasoning,
      status: payload.status, costUsd: payload.cost_usd, usage: payload.usage,
      providerCallId: payload.provider_call_id, responseModel: payload.response_model,
      ...(payload.streaming_seconds === undefined ? {} : { streamingSeconds: payload.streaming_seconds }),
      ...(payload.time_to_first_output_seconds === undefined ? {} : { timeToFirstOutputSeconds: payload.time_to_first_output_seconds }) };
    if (!isProviderCallCost(call)) throw new Error('The AI backend returned invalid provider cost details.');
    emit({ type: 'provider_call', call });
  } else if (eventType === 'cost_summary') {
    if (!isCostSummary(payload.conversation) || (payload.run !== undefined && !isCostSummary(payload.run))) {
      throw new Error('The AI backend returned invalid cost totals.');
    }
    emit({ type: 'cost_summary', conversation: payload.conversation, run: payload.run });
  } else if (eventType === 'model_selection') {
    if (typeof payload.model !== 'string' || typeof payload.reasoning !== 'string') {
      throw new Error('The AI backend returned invalid model settings.');
    }
    emit({ type: 'model_selection', selection: { model: payload.model, reasoning: payload.reasoning } });
  } else if (eventType === 'run_start' && typeof payload.run_id === 'string') {
    emit({
      type: 'run_start', runId: payload.run_id,
      trigger: typeof payload.trigger === 'string' ? payload.trigger : 'background work',
    });
  } else if (eventType === 'delta' && typeof payload.text === 'string') {
    emit({ type: 'delta', text: payload.text });
  } else if (eventType === 'reasoning' && typeof payload.text === 'string') {
    emit({ type: 'reasoning', text: payload.text });
  } else if (eventType === 'response_end') {
    if (!['stop', 'tool_use', 'length', 'error', 'aborted'].includes(payload.stop_reason as string)
      || (payload.context_note !== undefined && typeof payload.context_note !== 'string')
      || (payload.context_omitted !== undefined && payload.context_omitted !== true)) {
      throw new Error('The AI backend returned an invalid response boundary.');
    }
    emit({ type: 'response_end', stopReason: payload.stop_reason as 'stop' | 'tool_use' | 'length' | 'error' | 'aborted',
      contextNote: payload.context_note, contextOmitted: payload.context_omitted });
  } else if (eventType === 'truncated') {
    emit({ type: 'truncated' });
  } else if (eventType === 'tool_start' && typeof payload.name === 'string') {
    emit({
      type: 'tool_start',
      activity: {
        ...toolCallIdentity(payload),
        name: payload.name,
        arguments: typeof payload.arguments === 'string' ? payload.arguments : '',
      },
    });
  } else if (eventType === 'tool' && typeof payload.name === 'string') {
    if (payload.replay_arguments !== undefined && typeof payload.replay_arguments !== 'string') {
      throw new Error('The AI backend returned invalid tool replay arguments.');
    }
    emit({
      type: 'tool',
      activity: {
        ...toolCallIdentity(payload),
        name: payload.name,
        arguments: typeof payload.arguments === 'string' ? payload.arguments : '',
        result: typeof payload.result === 'string' ? payload.result : '',
        ...(typeof payload.replay_arguments === 'string' ? { replayArguments: payload.replay_arguments } : {}),
        ok: payload.ok !== false,
        ...(isRecord(payload.schedule_spec_check) && typeof payload.schedule_spec_check.ok === 'boolean'
          && typeof payload.schedule_spec_check.text === 'string'
          ? { scheduleSpecCheck: { ok: payload.schedule_spec_check.ok, text: payload.schedule_spec_check.text } } : {}),
      },
    });
  } else if (
    eventType === 'steering'
    && typeof payload.message_id === 'string'
    && typeof payload.message === 'string'
  ) {
    emit({ type: 'steering', messageId: payload.message_id, message: payload.message });
  } else if (eventType === 'schedule_spec_change') {
    if (typeof payload.schedule_spec_yaml !== 'string') {
      throw new Error('The AI backend returned an invalid Schedule Spec change.');
    }
    emit({ type: 'schedule_spec_change', scheduleSpecYaml: payload.schedule_spec_yaml });
  } else if (eventType === 'download' && typeof payload.download_id === 'string') {
    emit({ type: 'download', downloadId: payload.download_id });
  } else if (eventType === 'schedule_spec_applied') {
    if (!runId || typeof payload.schedule_spec_yaml !== 'string' || typeof payload.diff !== 'string'
      || typeof payload.replaced_queued_schedule_spec !== 'boolean') {
      throw new Error('The AI backend returned an invalid Schedule Spec change.');
    }
    emit({ type: 'schedule_spec_applied', applied: {
      runId, scheduleSpecYaml: payload.schedule_spec_yaml, diff: payload.diff,
      replacedQueuedScheduleSpec: payload.replaced_queued_schedule_spec,
    } });
  } else if (
    eventType === 'optimization'
    && typeof payload.job_id === 'string'
    && typeof payload.state === 'string'
    && typeof payload.terminal === 'boolean'
    && typeof payload.downloadable === 'boolean'
  ) {
    emit({
      type: 'optimization',
      activity: {
        jobId: payload.job_id,
        state: payload.state,
        terminal: payload.terminal,
        downloadable: payload.downloadable,
        ...optimizationDetails(payload),
      },
    });
  } else if (eventType === 'optimization_progress' && typeof payload.job_id === 'string') {
    const point = payload.progress;
    if (isOptimizationScorePoint(point)) {
      emit({
        type: 'optimization_progress',
        activity: {
          jobId: payload.job_id,
          point: {
            currentBestScore: point.currentBestScore,
            elapsedSeconds: point.elapsedSeconds,
            commentCount: typeof point.commentCount === 'number' ? point.commentCount : null,
            solutionIndex: typeof point.solutionIndex === 'number' ? point.solutionIndex : null,
            source: typeof point.source === 'string' ? point.source : undefined,
          },
        },
      });
    }
  } else if (eventType === 'model_input') {
    if (typeof payload.system !== 'string' || !Array.isArray(payload.messages)
      || !payload.messages.every(isModelInputMessage)
      || (payload.schedule_spec_yaml !== undefined && typeof payload.schedule_spec_yaml !== 'string')) {
      throw new Error('The AI backend returned an invalid model input.');
    }
    emit({ type: 'model_input', input: { system: payload.system, messages: payload.messages,
      ...(typeof payload.schedule_spec_yaml === 'string' ? { scheduleSpecYaml: payload.schedule_spec_yaml } : {}) } });
  } else if (eventType === 'done') {
    emit({ type: 'done' });
  } else if (eventType === 'stopped') {
    emit({ type: 'stopped' });
  } else if (eventType === 'stale') {
    const message = typeof payload.message === 'string' ? payload.message : 'The AI response became stale.';
    emit({ type: 'stale', message });
  } else if (eventType === 'context_usage') {
    if (Number.isSafeInteger(payload.used_chars) && (payload.used_chars as number) >= 0
      && Number.isSafeInteger(payload.max_chars) && (payload.max_chars as number) > 0) {
      const tokens: Pick<ContextUsage, 'usedTokens' | 'maxTokens' | 'estimated'> = {};
      if (Number.isSafeInteger(payload.used_tokens) && (payload.used_tokens as number) >= 0) {
        tokens.usedTokens = payload.used_tokens as number;
        if (typeof payload.estimated === 'boolean') tokens.estimated = payload.estimated;
        if (Number.isSafeInteger(payload.max_tokens) && (payload.max_tokens as number) > 0) {
          tokens.maxTokens = payload.max_tokens as number;
        }
      }
      emit({
        type: 'context_usage',
        usage: { usedChars: payload.used_chars as number, maxChars: payload.max_chars as number, ...tokens },
      });
    }
  } else if (eventType === 'history_trimmed') {
    const dropped = payload.dropped;
    if (typeof dropped === 'number' && Number.isInteger(dropped) && dropped > 0) {
      emit({ type: 'history_trimmed', dropped });
    }
  } else if (eventType === 'provider_retry' && typeof payload.message === 'string') {
    emit({ type: 'provider_retry', message: payload.message });
  } else if (eventType === 'warning' && typeof payload.message === 'string') {
    emit({ type: 'warning', message: payload.message });
  } else if (eventType === 'error') {
    const message = typeof payload.message === 'string' ? payload.message : 'The AI response failed.';
    emit({ type: 'error', message });
  }
  return events;
}

async function postMessage(
  sessionId: string,
  message: string,
  signal: AbortSignal,
  authToken: string | null,
  endpoint: string,
  accept: string,
  messageId?: string,
  selection?: ModelSelection,
): Promise<Response> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
    method: 'POST',
    credentials: 'include',
    headers: authorizedHeaders(authToken, { Accept: accept, 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message,
      message_id: messageId,
      selection,
      frontend_version: CURRENT_APP_VERSION,
      ...frontendTimezoneField(),
    }),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  return response;
}

class AiConnectionError extends Error {}

function waitForReconnect(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { window.clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

export interface SendMessageOptions {
  selection?: ModelSelection;
  // The client message ID. A repeated POST with it returns the accepted run instead of asking again.
  messageId: string;
  shouldStop?: () => boolean;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Post a question and return its run ID. Upload its files first with `uploadFile`, so the
 * backend records them as their own event.
 *
 * A lost response can hide an accepted message, so connection failures retry with the same
 * message ID. A Stop requested meanwhile is saved before the retry, so the server reports
 * the run's real outcome instead of running the question.
 */
export async function sendMessage(
  sessionId: string,
  message: string,
  signal: AbortSignal,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
  { messageId, shouldStop, onConnectionChange, selection }: SendMessageOptions = { messageId: newMessageId() },
): Promise<string> {
  return acceptRun(sessionId, signal, authToken, endpoint, { messageId, shouldStop, onConnectionChange },
    connection => postMessage(sessionId, message, connection, authToken, endpoint, 'application/json', messageId, selection));
}

async function acceptRun(
  sessionId: string, signal: AbortSignal, authToken: string | null, endpoint: string,
  { messageId, shouldStop, onConnectionChange }: Omit<SendMessageOptions, 'selection'>,
  post: (signal: AbortSignal) => Promise<Response>,
): Promise<string> {
  let retries = 0;
  let stopSaved = false;
  while (true) {
    signal.throwIfAborted();
    const connection = new AbortController();
    const abort = () => connection.abort();
    const resume = () => { if (document.visibilityState === 'visible') connection.abort(); };
    signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('online', abort);
    document.addEventListener('visibilitychange', resume);
    try {
      if (retries > 0 && !stopSaved && shouldStop?.()) {
        try {
          await stopSession(sessionId, authToken, endpoint, messageId, connection.signal);
        } catch (error) {
          if (error instanceof AiHttpError && error.status < 500) throw error;
          throw new AiConnectionError('The AI connection is being restored.');
        }
        stopSaved = true;
      }
      let body: { run_id?: unknown };
      try {
        const response = await post(connection.signal);
        body = await response.json() as { run_id?: unknown };
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error('The AI backend returned an invalid run ID.');
        // A retry can find another run still active, or the service restarting.
        const retryable = !(error instanceof AiHttpError) || (retries > 0 && (error.status >= 500 || error.status === 409));
        if (retryable) throw new AiConnectionError('The AI connection was interrupted.');
        throw error;
      }
      if (typeof body?.run_id !== 'string' || !body.run_id) throw new Error('The AI backend returned an invalid run ID.');
      onConnectionChange?.(true);
      return body.run_id;
    } catch (error) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (!(error instanceof AiConnectionError)) throw error;
      onConnectionChange?.(false);
      await waitForReconnect(Math.min(5000, 250 * 2 ** retries++), signal);
    } finally {
      signal.removeEventListener('abort', abort);
      window.removeEventListener('online', abort);
      document.removeEventListener('visibilitychange', resume);
    }
  }
}

/** Compatibility consumer. The browser uses sendMessage and the session GET stream. */
export async function streamMessage(
  sessionId: string,
  message: string,
  callbacks: SessionStreamOptions,
  signal: AbortSignal,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await postMessage(sessionId, message, signal, authToken, endpoint, 'text/event-stream');
  await consumeStream(response, callbacks);
}

async function consumeStream(response: Response, callbacks: SessionStreamOptions, replayable = false): Promise<void> {
  if (!response.body) throw new Error('The AI backend returned an empty stream.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const streamCallbacks = { ...callbacks };
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        consumeEvent(buffer.slice(0, boundary), streamCallbacks);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }

      if (done) break;
    }
    // A replay cursor only advances over complete frames. The next connection
    // must replay an event whose delimiter was lost in transit.
    if (!replayable && buffer.trim()) consumeEvent(buffer, streamCallbacks);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamSessionEvents(
  sessionId: string,
  callbacks: SessionStreamOptions,
  signal: AbortSignal,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/events${callbacks.reset ? '?reset=true' : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: authorizedHeaders(
      authToken,
      callbacks.lastEventId ? { 'Last-Event-ID': String(callbacks.lastEventId) } : undefined,
    ),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  await consumeStream(response, callbacks, true);
}

export async function queueMessage(
  sessionId: string,
  messageId: string,
  message: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/messages/queue`, {
    method: 'POST',
    credentials: 'include',
    headers: authorizedHeaders(authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      message_id: messageId,
      message,
      frontend_version: CURRENT_APP_VERSION,
      ...frontendTimezoneField(),
    }),
  });
  if (!response.ok) throw await responseError(response);
}

export async function cancelOptimization(
  sessionId: string,
  jobId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/optimizations/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    credentials: 'include',
    headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
}

export async function finishOptimizationNow(
  sessionId: string,
  jobId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/optimizations/${encodeURIComponent(jobId)}/finish-now`, {
    method: 'POST', credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
}

export async function getChatExportUrl(sessionId: string, authToken: string | null, endpoint = getAiBaseUrl()): Promise<string> {
  const path = `${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/export`;
  const response = await fetch(path, {
    method: 'POST', credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
  const value: unknown = await response.json();
  if (!isRecord(value) || typeof value.download_id !== 'string' || !/^[a-f0-9]{32}$/.test(value.download_id)
    || (value.download_token !== null && (typeof value.download_token !== 'string'
    || !/^[0-9]{1,20}\.[0-9a-f]{64}$/.test(value.download_token)))) {
    throw new Error('The AI backend returned an invalid chat download link.');
  }
  const preparedPath = `${path}?download=${value.download_id}`;
  return value.download_token === null ? preparedPath : `${preparedPath}&token=${encodeURIComponent(value.download_token)}`;
}

/** Summarize an idle session without asking a new question. */
export async function compactSession(
  sessionId: string, messageId: string, authToken: string | null, endpoint: string,
  options: Omit<SendMessageOptions, 'messageId' | 'selection'> & { signal: AbortSignal },
): Promise<string> {
  return acceptRun(sessionId, options.signal, authToken, endpoint, { ...options, messageId }, async signal => {
    const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/compact`, {
      method: 'POST', credentials: 'include', signal,
      headers: authorizedHeaders(authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message_id: messageId }),
    });
    if (!response.ok) throw await responseError(response);
    return response;
  });
}

/** Stop the named message's run, or every run of the session when no message is named. */
export async function stopSession(
  sessionId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
  messageId?: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
    credentials: 'include',
    headers: authorizedHeaders(authToken, messageId ? { 'Content-Type': 'application/json' } : undefined),
    ...(messageId ? { body: JSON.stringify({ message_id: messageId }) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await responseError(response);
}

export async function downloadOptimization(
  sessionId: string,
  jobId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<Blob> {
  const response = await fetch(
    `${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/optimizations/${encodeURIComponent(jobId)}/xlsx`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authorizedHeaders(authToken),
    },
  );
  if (!response.ok) throw await responseError(response);
  return response.blob();
}

export async function getUploads(sessionId: string, authToken: string | null, endpoint = getAiBaseUrl(), signal?: AbortSignal): Promise<UploadedFile[]> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/uploads`, {
    credentials: 'include', headers: authorizedHeaders(authToken), signal,
  });
  if (!response.ok) throw await responseError(response);
  return parseUploadList(await response.json());
}

export async function uploadFiles(
  sessionId: string,
  files: File[],
  authToken: string | null,
  endpoint = getAiBaseUrl(),
  signal?: AbortSignal,
  uploadId?: string,
): Promise<UploadedFile[]> {
  const form = new FormData();
  files.forEach(file => form.append('files', file, file.name));
  const suffix = uploadId ? `?upload_id=${encodeURIComponent(uploadId)}` : '';
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/uploads${suffix}`, {
    method: 'POST', credentials: 'include', headers: authorizedHeaders(authToken), body: form, signal,
  });
  if (!response.ok) throw await responseError(response);
  return parseUploadList(await response.json());
}

const UPLOAD_ATTEMPTS = 4;

/**
 * Upload one file, and retry connection failures and server errors before the caller asks the
 * user to retry. Every attempt uses the same upload ID, so the server returns the retained
 * file when an earlier attempt succeeded but its response was lost.
 */
export async function uploadFile(
  sessionId: string,
  file: File,
  signal: AbortSignal,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<UploadedFile[]> {
  const uploadId = newMessageId();
  for (let attempt = 1; ; attempt++) {
    try {
      const uploaded = await uploadFiles(sessionId, [file], authToken, endpoint, signal, uploadId);
      if (uploaded.length !== 1 || uploaded[0].id !== uploadId) {
        throw new Error('The AI backend returned a different upload ID.');
      }
      return uploaded;
    } catch (error) {
      // fetch rejects with a TypeError when the connection fails.
      const retryable = error instanceof TypeError || (error instanceof AiHttpError && error.status >= 500);
      if (signal.aborted || !retryable || attempt === UPLOAD_ATTEMPTS) throw error;
    }
    await waitForReconnect(1000 * 2 ** (attempt - 1), signal);
  }
}

function parseUploadList(files: unknown): UploadedFile[] {
  if (!Array.isArray(files) || !files.every((file: unknown): file is UploadedFile =>
    isRecord(file) && typeof file.id === 'string' && typeof file.filename === 'string'
    && typeof file.media_type === 'string' && typeof file.bytes === 'number'
    && Number.isSafeInteger(file.bytes) && file.bytes >= 0)) {
    throw new Error('The AI backend returned an invalid upload list.');
  }
  return files;
}

export async function removeUpload(sessionId: string, uploadId: string, authToken: string | null, endpoint = getAiBaseUrl()): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/uploads/${encodeURIComponent(uploadId)}`, {
    method: 'DELETE', credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
}

export async function downloadGeneratedZip(
  sessionId: string,
  downloadId: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<Blob> {
  const response = await fetch(
    `${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/downloads/${encodeURIComponent(downloadId)}`,
    { credentials: 'include', headers: authorizedHeaders(authToken) },
  );
  if (!response.ok) throw await responseError(response);
  return response.blob();
}

export async function removeGeneratedZip(sessionId: string, downloadId: string, authToken: string | null, endpoint = getAiBaseUrl()): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/downloads/${encodeURIComponent(downloadId)}`, {
    method: 'DELETE', credentials: 'include', headers: authorizedHeaders(authToken),
  });
  if (!response.ok) throw await responseError(response);
}

export async function updateSessionSchedule(
  sessionId: string,
  scheduleSpecYaml: string,
  authToken: string | null,
  endpoint = getAiBaseUrl(),
): Promise<void> {
  const response = await fetch(`${endpoint}/v1/sessions/${encodeURIComponent(sessionId)}/schedule_spec`, {
    method: 'PUT',
    credentials: 'include',
    headers: authorizedHeaders(authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ schedule_spec_yaml: scheduleSpecYaml }),
  });
  if (!response.ok) throw await responseError(response);
}
