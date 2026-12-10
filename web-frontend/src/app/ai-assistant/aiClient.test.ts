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

import {
  AiStaleRunError,
  decodeEvent,
  PRODUCTION_AI_API_URL,
  cancelOptimization,
  compactSession,
  createSession,
  downloadGeneratedZip,
  downloadOptimization,
  getAiBaseUrl,
  getCapabilities,
  getBackendVersion,
  getDevelopmentAiToken,
  getModels,
  getSessionStatus,
  getSessionModelSelection,
  updateSessionModelSelection,
  getChatExportUrl,
  getUploads,
  isOfficialAiEndpoint,
  queueMessage,
  removeGeneratedZip,
  removeUpload,
  streamMessage,
  sendMessage,
  streamSessionEvents,
  stopSession,
  updateSessionSchedule,
  uploadFile,
  uploadFiles,
} from './aiClient';

it('decodes generation counts and rejects malformed counters before dispatch', () => {
  expect(decodeEvent('generation_progress', { kind: 'compaction', characters: 4, step: 2, run_id: 'run' })).toEqual([
    { type: 'run_context', runId: 'run' },
    { type: 'generation_progress', kind: 'compaction', characters: 4, step: 2, runId: 'run' },
  ]);
  for (const invalid of [{ characters: -1 }, { characters: 0.5 }, { characters: '2' }, { step: 0 }, { kind: 'unknown' }]) {
    expect(() => decodeEvent('generation_progress', { kind: 'tool_calls', characters: 4, step: 1, ...invalid })).toThrow('invalid generation progress');
  }
});

it('decodes response boundaries and rejects malformed omission notes', () => {
  expect(decodeEvent('response_end', { stop_reason: 'error', context_note: 'Workspace discarded.' })).toEqual([
    { type: 'response_end', stopReason: 'error', contextNote: 'Workspace discarded.' },
  ]);
  expect(() => decodeEvent('response_end', { stop_reason: 'other' })).toThrow('invalid response boundary');
  expect(() => decodeEvent('response_end', { stop_reason: 'stop', context_note: 3 })).toThrow('invalid response boundary');
  expect(decodeEvent('response_end', { stop_reason: 'length', context_omitted: true })).toEqual([
    { type: 'response_end', stopReason: 'length', contextOmitted: true },
  ]);
  expect(() => decodeEvent('response_end', { stop_reason: 'length', context_omitted: false })).toThrow('invalid response boundary');
});

it('decodes compaction status and rejects malformed estimates', () => {
  expect(decodeEvent('compaction_start', { reason: 'threshold', tokens_before: 25000 })).toEqual([
    { type: 'compaction_start', reason: 'threshold', tokensBefore: 25000 },
  ]);
  expect(decodeEvent('compaction_end', {
    reason: 'threshold', tokens_before: 25000, success: true, aborted: false, estimated_tokens_after: 4000,
  })).toEqual([
    { type: 'compaction_end', reason: 'threshold', tokensBefore: 25000, success: true, aborted: false, estimatedTokensAfter: 4000 },
  ]);
  expect(() => decodeEvent('compaction_start', { reason: 'other', tokens_before: 25000 })).toThrow('invalid compaction');
  expect(() => decodeEvent('compaction_end', {
    reason: 'overflow', tokens_before: 25000, success: true, aborted: false, estimated_tokens_after: -1,
  })).toThrow('invalid compaction');
  expect(decodeEvent('compaction_end', {
    reason: 'manual', tokens_before: 4000, success: false, aborted: false, skipped: true,
  })).toEqual([
    { type: 'compaction_end', reason: 'manual', tokensBefore: 4000, success: false, aborted: false, skipped: true },
  ]);
  for (const outcome of [{ skipped: 'yes' }, { skipped: true, success: true }, { skipped: true, aborted: true }]) {
    expect(() => decodeEvent('compaction_end', {
      reason: 'manual', tokens_before: 4000, success: false, aborted: false, ...outcome,
    })).toThrow('invalid compaction');
  }
});

function streamedResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

import type { SessionEvent } from './sessionEvents';
import { CURRENT_APP_VERSION } from '@/utils/version';

const FRONTEND_TIMEZONE = 'Asia/Taipei';

describe('AI client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    const options = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ ...options, timeZone: FRONTEND_TIMEZONE });
  });

  it('uses the hosted AI backend by default', () => {
    expect(getAiBaseUrl()).toBe('https://api.nursescheduling.org/ai');
  });

  it('reads a preset AI token only on a development server', () => {
    vi.stubEnv('NEXT_PUBLIC_DEV_AI_TOKEN', ' preview-token-0123456789 ');
    try {
      expect(getDevelopmentAiToken()).toBeNull();
      vi.stubEnv('NODE_ENV', 'development');
      expect(getDevelopmentAiToken()).toBe('preview-token-0123456789');
      vi.stubEnv('NEXT_PUBLIC_DEV_AI_TOKEN', '  ');
      expect(getDevelopmentAiToken()).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('creates a browser-owned session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ id: 'session-id' }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    await expect(createSession('description: test', 'ai-client-token')).resolves.toBe('session-id');
    expect(fetchMock).toHaveBeenCalledWith('https://api.nursescheduling.org/ai/v1/sessions', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ai-client-token' },
      body: JSON.stringify({ schedule_spec_yaml: 'description: test', frontend_version: CURRENT_APP_VERSION, ai_endpoint: 'https://api.nursescheduling.org/ai', frontend_timezone: FRONTEND_TIMEZONE }),
    });
  });

  it('validates attachment capabilities', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      file_attachments: {
        enabled: true,
        max_files: 5,
        max_bytes_per_file: 5000000,
        max_bytes_per_session: 200_000_000,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    await expect(getCapabilities()).resolves.toEqual({
      auth: null,
      session_retention_seconds: 2592000,
      file_attachments: {
        enabled: true,
        max_files: 5,
        max_bytes_per_file: 5000000,
        max_bytes_per_session: 200_000_000,
      },
    });
  });

  it('validates the model catalog before handing it to model controls', async () => {
    const model = {
      id: 'fast',
      name: 'Fast',
      default_reasoning: 'default',
      reasoning_options: [{ id: 'default', label: 'Default' }],
    };
    const catalog = { default_model: 'fast', models: [model] };
    const signal = new AbortController().signal;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(catalog)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...catalog, models: [{ ...model, context_tokens: '32000' }] })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getModels(signal, null, '/ai')).resolves.toEqual(catalog);
    await expect(getModels(signal, null, '/ai')).rejects.toThrow('invalid model list');
  });

  it('loads and saves the authenticated session model choice', async () => {
    const selection = { model: 'deep', reasoning: 'high' };
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ ...selection, locked: true })));
    vi.stubGlobal('fetch', fetchMock);
    const signal = new AbortController().signal;
    await expect(getSessionModelSelection('session/id', signal, 'chat-token', '/ai')).resolves.toEqual({ selection, locked: true });
    expect(fetchMock).toHaveBeenLastCalledWith('/ai/v1/sessions/session%2Fid/model-selection', {
      signal, credentials: 'include', headers: { Authorization: 'Bearer chat-token' },
    });
    await expect(updateSessionModelSelection('session/id', selection, 'chat-token', '/ai')).resolves.toEqual({ selection, locked: true });
    expect(fetchMock).toHaveBeenLastCalledWith('/ai/v1/sessions/session%2Fid/model-selection', {
      method: 'PUT', credentials: 'include',
      headers: { Authorization: 'Bearer chat-token', 'Content-Type': 'application/json' },
      body: JSON.stringify(selection),
    });
  });

  it('rejects malformed session choices and reports save errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ model: 'deep' }))));
    await expect(getSessionModelSelection('s', new AbortController().signal, null, '/ai')).rejects.toThrow('invalid model settings');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ model: 'deep', reasoning: 'high' }))));
    await expect(getSessionModelSelection('s', new AbortController().signal, null, '/ai')).rejects.toThrow('invalid model settings');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Storage unavailable' }), { status: 503 })));
    await expect(updateSessionModelSelection('s', { model: 'deep', reasoning: 'high' }, null, '/ai')).rejects.toMatchObject({
      status: 503, message: 'Storage unavailable',
    });
  });

  it.each([
    ['https://api.nursescheduling.org/ai', 'https://api.nursescheduling.org/info'],
    ['https://api.example.test/prefix/ai/', 'https://api.example.test/prefix/info'],
    ['/ai', '/info'],
  ])('reads the shared backend version for %s', async (endpoint, infoUrl) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ app_version: 'v0.2.0-production' })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getBackendVersion(undefined, endpoint)).resolves.toBe('v0.2.0-production');
    expect(fetchMock).toHaveBeenCalledWith(infoUrl, { credentials: 'omit', signal: expect.any(AbortSignal) });
  });

  it.each([new Response('offline', { status: 503 }), new Response('{}'), new Response('invalid JSON')])(
    'tolerates unavailable optimizer identity', async response => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(getBackendVersion(undefined, '/ai')).resolves.toBeUndefined();
    },
  );

  it('keeps standalone AI endpoints independent of an assumed optimizer address', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(getBackendVersion(undefined, 'http://localhost:8001')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks a stored session without sending a keepalive request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ expires_in_seconds: 120 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getSessionStatus('session/id', 'ai-client-token')).resolves.toBe(120);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid',
      {
        credentials: 'include',
        headers: { Authorization: 'Bearer ai-client-token' },
      },
    );
  });

  it('reads the advertised AI authentication requirement', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      auth: { required: true, scheme: 'Bearer' },

      file_attachments: {
        enabled: true,
        max_files: 1,
        max_bytes_per_file: 1,
        max_bytes_per_session: 200_000_000,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    await expect(getCapabilities()).resolves.toMatchObject({
      auth: { required: true, scheme: 'bearer' },
    });
  });

  it('preserves an authentication failure status for the credential UI', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: 'Backend credentials are invalid.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    )));

    await expect(createSession('description: test', 'stale-token')).rejects.toMatchObject({
      message: 'Backend credentials are invalid.',
      status: 401,
    });
  });

  it('submits a message and returns its active run ID without reading SSE', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ run_id: 'r' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await sendMessage('s', 'Hello', new AbortController().signal, 'token')).toBe('r');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching('/s/messages'), expect.objectContaining({
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    }));
  });

  it('recovers a run once through session_reset and continues with the next event', async () => {
    const recovery = {
      events: [
        { type: 'run_start', data: { run_id: 'r', trigger: 'user' } },
        { type: 'delta', data: { run_id: 'r', text: 'Recovered answer.' } },
        { type: 'tool', data: { run_id: 'r', tool_call_id: 't', name: 'read', result: 'Read', ok: true } },
      ],
      active_run_id: 'r', incomplete: true,
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `id: 8\nevent: session_reset\ndata: ${JSON.stringify(recovery)}\n\n`,
      'id: 9\nevent: done\ndata: {"run_id":"r"}\n\n',
      'id: 9\nevent: done\ndata: {"run_id":"r"}\n\n',
    ])));
    const events: SessionEvent[] = [];
    const cursor = vi.fn();
    await streamSessionEvents('s', {
      lastEventId: 5, onEvent: event => events.push(event), onEventId: cursor,
    }, new AbortController().signal, null);
    expect(events).toEqual([
      { type: 'session_reset', reset: { runIds: ['r'], terminalRunIds: [], activeRunId: 'r', incomplete: true } },
      { type: 'run_context', runId: 'r' },
      { type: 'run_start', runId: 'r', trigger: 'user' },
      { type: 'run_context', runId: 'r' },
      { type: 'delta', runId: 'r', text: 'Recovered answer.' },
      { type: 'run_context', runId: 'r' },
      { type: 'tool', runId: 'r', activity: { toolCallId: 't', name: 'read', arguments: '', result: 'Read', ok: true } },
      { type: 'run_context', runId: 'r' },
      { type: 'done', runId: 'r' },
    ]);
    expect(cursor.mock.calls.map(([id]) => id)).toEqual([8, 9]);
  });

  it.each([null, [], 42, true, 'text'])(
    'rejects a non-object stream payload without acknowledging it (%j)',
    async payload => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
        `id: 8\nevent: delta\ndata: ${JSON.stringify(payload)}\n\n`,
      ])));
      const onEvent = vi.fn();
      const cursor = vi.fn();

      await expect(streamSessionEvents('s', {
        lastEventId: 5, onEvent, onEventId: cursor,
      }, new AbortController().signal, null)).rejects.toThrow('The AI backend returned an invalid stream.');

      expect(onEvent).not.toHaveBeenCalled();
      expect(cursor).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['null entry', null],
    ['array entry', []],
    ['missing type', { data: {} }],
    ['invalid type', { type: 1, data: {} }],
    ['missing data', { type: 'delta' }],
    ['null data', { type: 'delta', data: null }],
    ['array data', { type: 'delta', data: [] }],
  ])('rejects a recovery snapshot before applying any entries (%s)', async (_label, entry) => {
    const recovery = {
      events: [{ type: 'delta', data: { run_id: 'r', text: 'Do not apply this.' } }, entry],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `id: 8\nevent: session_reset\ndata: ${JSON.stringify(recovery)}\n\n`,
    ])));
    const onEvent = vi.fn();
    const cursor = vi.fn();

    await expect(streamSessionEvents('s', {
      lastEventId: 5, onEvent, onEventId: cursor,
    }, new AbortController().signal, null)).rejects.toThrow('The AI backend returned an invalid recovery snapshot.');

    expect(onEvent).not.toHaveBeenCalled();
    expect(cursor).not.toHaveBeenCalled();
  });

  it('validates recovered event content before applying the snapshot', async () => {
    const recovery = {
      events: [
        { type: 'delta', data: { run_id: 'r', text: 'Do not apply this.' } },
        { type: 'schedule_spec_change', data: { run_id: 'r', schedule_spec_yaml: 42 } },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `id: 8\nevent: session_reset\ndata: ${JSON.stringify(recovery)}\n\n`,
    ])));
    const onEvent = vi.fn();
    const cursor = vi.fn();

    await expect(streamSessionEvents('s', {
      lastEventId: 5, onEvent, onEventId: cursor,
    }, new AbortController().signal, null)).rejects.toThrow('The AI backend returned an invalid Schedule Spec change.');

    expect(onEvent).not.toHaveBeenCalled();
    expect(cursor).not.toHaveBeenCalled();
  });

  it('accepts recovery entries with unknown event types', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 8\nevent: session_reset\ndata: {"events":[{"type":"future_event","data":{"extra":true}}]}\n\n',
    ])));
    const onEvent = vi.fn();
    const cursor = vi.fn();

    await streamSessionEvents('s', {
      lastEventId: 5, onEvent, onEventId: cursor,
    }, new AbortController().signal, null);

    expect(onEvent.mock.calls).toEqual([
      [{ type: 'session_reset', reset: { runIds: [], terminalRunIds: [], activeRunId: null, incomplete: false } }],
    ]);
    expect(cursor).toHaveBeenCalledExactlyOnceWith(8);
  });

  it('acknowledges a validated event before invoking a failing handler', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 8\nevent: delta\ndata: {"text":"Answer"}\n\n',
    ])));
    const cursor = vi.fn();
    const onEvent = vi.fn(() => {
      expect(cursor).toHaveBeenCalledExactlyOnceWith(8);
      throw new Error('Handler failed.');
    });

    await expect(streamSessionEvents('s', {
      onEvent, onEventId: cursor,
    }, new AbortController().signal, null)).rejects.toThrow('Handler failed.');

    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'delta', text: 'Answer' });
  });

  it('parses deltas split across network chunks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamedResponse([
      'event: delta\ndata: {"text":"Hel',
      'lo"}\n\nevent: delta\ndata: {"text":" world"}\n\n',
      'event: done\ndata: {"run_id":"message-id"}\n\n',
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const events: SessionEvent[] = [];
    const controller = new AbortController();

    await streamMessage(
      'session/id',
      'Who works?',
      { onEvent: event => events.push(event) },
      controller.signal,
      'stream-token',
    );

    expect(events).toEqual([
      { type: 'delta', text: 'Hello' },
      { type: 'delta', text: ' world' },
      { type: 'run_context', runId: 'message-id' },
      { type: 'done', runId: 'message-id' },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/messages',
      expect.objectContaining({
        body: JSON.stringify({ message: 'Who works?', frontend_version: CURRENT_APP_VERSION, frontend_timezone: FRONTEND_TIMEZONE }),
        credentials: 'include',
        headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json', Authorization: 'Bearer stream-token' },
      }),
    );
  });

  it('delivers a streamed delta before the response completes', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const response = new Response(new ReadableStream({
      start(controller) {
        streamController = controller;
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const onEvent = vi.fn();

    const streaming = streamMessage(
      'session-id',
      'Question',
      { onEvent },
      new AbortController().signal,
      null,
    );
    streamController?.enqueue(encoder.encode('event: delta\ndata: {"text":"First"}\n\n'));

    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'delta', text: 'First' }));

    streamController?.enqueue(encoder.encode('event: done\ndata: {"run_id":"message-id"}\n\n'));
    streamController?.close();
    await streaming;
    expect(onEvent).toHaveBeenLastCalledWith({ type: 'done', runId: 'message-id' });
  });

  it('surfaces a provider status with its backend error ID', async () => {
    const providerError = 'The AI provider returned HTTP 525. Error ID: 72dc8f31-45af-410d-9fc2-41bdf1fc718f.';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `event: error\ndata: ${JSON.stringify({ message: providerError })}\n\n`,
    ])));

    await expect(streamMessage(
      'session-id',
      'Question',
      { onEvent: event => { if (event.type === 'error') throw new Error(event.message); } },
      new AbortController().signal,
      null,
    )).rejects.toThrow(providerError);
  });

  it('reports when streamed output was discarded as stale', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: delta\ndata: {"text":"Obsolete"}\n\n',
      'event: stale\ndata: {"message":"The Schedule Spec changed."}\n\n',
    ])));

    await expect(streamMessage(
      'session-id',
      'Question',
      { onEvent: event => { if (event.type === 'stale') throw new AiStaleRunError(event.message); } },
      new AbortController().signal,
      null,
    )).rejects.toEqual(new AiStaleRunError('The Schedule Spec changed.'));
  });

  it('uploads files as multipart form data and sends the question as typed', async () => {
    const uploaded = { id: 'file-1', filename: 'ward.png', media_type: 'image/png', bytes: 11 };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([uploaded]), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ run_id: 'run-1' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const image = new File(['image bytes'], 'ward.png', { type: 'image/png' });
    const signal = new AbortController().signal;

    expect(await uploadFiles('session-id', [image], 'stream-token', undefined, signal)).toEqual([uploaded]);
    expect(await sendMessage(
      'session-id', 'What is shown?', signal, 'stream-token', undefined, { messageId: 'message-1' },
    )).toBe('run-1');

    const [uploadUrl, uploadRequest] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(uploadUrl).toBe('https://api.nursescheduling.org/ai/v1/sessions/session-id/uploads');
    expect(uploadRequest).toMatchObject({
      method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer stream-token' }, signal,
    });
    expect((uploadRequest.body as FormData).getAll('files')).toEqual([image]);
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.nursescheduling.org/ai/v1/sessions/session-id/messages', {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer stream-token' },
      body: JSON.stringify({ message: 'What is shown?', message_id: 'message-1', frontend_version: CURRENT_APP_VERSION, frontend_timezone: FRONTEND_TIMEZONE }),
      signal: expect.any(AbortSignal),
    });
  });

  it('reattaches after a lost acknowledgement without asking a new question', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ run_id: 'run-1' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const onConnectionChange = vi.fn();

    await expect(sendMessage('session-id', 'Question', new AbortController().signal, null, undefined, {
      messageId: 'message-1', onConnectionChange,
    })).resolves.toBe('run-1');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(([, request]) => JSON.parse((request as RequestInit).body as string));
    expect(bodies).toEqual([
      { message: 'Question', message_id: 'message-1', frontend_version: CURRENT_APP_VERSION, frontend_timezone: FRONTEND_TIMEZONE },
      { message: 'Question', message_id: 'message-1', frontend_version: CURRENT_APP_VERSION, frontend_timezone: FRONTEND_TIMEZONE },
    ]);
    expect(onConnectionChange.mock.calls).toEqual([[false], [true]]);
  });

  it('retries compaction with its original ID and saves a pending Stop before retrying', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ run_id: 'compact-run' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const onConnectionChange = vi.fn();
    await expect(compactSession('session-id', 'compact-id', 'token', '/ai', {
      signal: new AbortController().signal, shouldStop: () => true, onConnectionChange,
    })).resolves.toBe('compact-run');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/ai/v1/sessions/session-id/compact', '/ai/v1/sessions/session-id/stop', '/ai/v1/sessions/session-id/compact',
    ]);
    for (const [, request] of fetchMock.mock.calls) {
      expect(request).toMatchObject({
        credentials: 'include', headers: { Authorization: 'Bearer token' },
        body: JSON.stringify({ message_id: 'compact-id' }), signal: expect.any(AbortSignal),
      });
    }
    expect(onConnectionChange.mock.calls).toEqual([[false], [true]]);
  });

  it('rejects a complete invalid JSON acknowledgement without retrying', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('not JSON', { status: 202 }))
      .mockResolvedValue(new Response(JSON.stringify({ run_id: 'unexpected-retry' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const onConnectionChange = vi.fn();

    await expect(sendMessage('session-id', 'Question', new AbortController().signal, null, undefined, {
      messageId: 'message-1', onConnectionChange,
    })).rejects.toThrow('The AI backend returned an invalid run ID.');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onConnectionChange).not.toHaveBeenCalled();
  });

  it('saves Stop before retrying a request whose response never arrived', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ run_id: 'run-1' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendMessage('session-id', 'Question', new AbortController().signal, null, undefined, {
      messageId: 'message-1', shouldStop: () => true,
    })).resolves.toBe('run-1');

    // The server reports the accepted run's outcome, or stops a question it never received.
    expect(fetchMock.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(['messages', 'stop', 'messages']);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({ message_id: 'message-1' });
  });

  it.each([false, true])('retries a dropped acknowledgement body with the same ID, with Stop=%s', async stopped => {
    const interrupted = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"run_'));
        controller.error(new TypeError('The response body connection closed'));
      },
    }), { status: 202 });
    const fetchMock = vi.fn().mockResolvedValueOnce(interrupted);
    if (stopped) fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ run_id: 'accepted-run' }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(sendMessage('session', 'Question', new AbortController().signal, null, undefined, {
      messageId: 'original-id', shouldStop: () => stopped,
    })).resolves.toBe('accepted-run');
    expect(fetchMock.mock.calls.map(([url]) => String(url).split('/').at(-1)))
      .toEqual(stopped ? ['messages', 'stop', 'messages'] : ['messages', 'messages']);
    for (const [url, request] of fetchMock.mock.calls) {
      const body = JSON.parse(request.body as string);
      expect(body.message_id).toBe('original-id');
      if (!String(url).endsWith('/stop')) expect(body.message).toBe('Question');
    }
  });

  it('fails a stopped request when the server rejects its Stop', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Chat session not found.' }), { status: 404 })));

    await expect(sendMessage('session-id', 'Question', new AbortController().signal, null, undefined, {
      messageId: 'message-1', shouldStop: () => true,
    })).rejects.toMatchObject({ status: 404 });
  });

  it('rejects an upload or message the backend refuses', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ detail: 'File attachment is too large.' }),
        { status: 413, headers: { 'Content-Type': 'application/json' } },
      ))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ detail: 'Too many retained files.' }),
        { status: 413, headers: { 'Content-Type': 'application/json' } },
      )));

    await expect(uploadFiles('session-id', [new File(['data'], 'large.bin')], null))
      .rejects.toThrow('File attachment is too large.');
    await expect(sendMessage('session-id', 'Question', new AbortController().signal, null))
      .rejects.toThrow('Too many retained files.');
  });

  it('retries the same upload ID without substituting a same-size retained file', async () => {
    vi.useFakeTimers();
    try {
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      const uploadId = '00000000-0000-4000-8000-000000000001';
      vi.spyOn(crypto, 'randomUUID').mockReturnValue(uploadId);
      const fetchMock = vi.fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(json({ detail: 'The AI service is shutting down.' }, 503))
        .mockResolvedValueOnce(json([
          { id: uploadId, filename: 'ward (1).png', media_type: 'image/png', bytes: 3 },
        ]))
        // Listing uploads would expose an unrelated same-size file. No attempt should use it.
        .mockImplementation(async (_url: string, request: RequestInit) => json(request.method === 'GET'
          ? [{ id: 'earlier', filename: 'old.txt', media_type: 'text/plain', bytes: 3 }] : []));
      vi.stubGlobal('fetch', fetchMock);

      const uploaded = uploadFile(
        'session-id', new File(['png'], 'ward.png'), new AbortController().signal, null,
      );
      await vi.runAllTimersAsync();

      await expect(uploaded).resolves.toEqual([{ id: uploadId, filename: 'ward (1).png', media_type: 'image/png', bytes: 3 }]);
      expect(fetchMock.mock.calls.map(([, request]) => (request as RequestInit).method ?? 'GET'))
        .toEqual(['POST', 'POST', 'POST']);
      expect(new Set(fetchMock.mock.calls.map(([url]) => String(url)))).toEqual(new Set([
        `https://api.nursescheduling.org/ai/v1/sessions/session-id/uploads?upload_id=${uploadId}`,
      ]));
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('rejects a response for a different upload ID', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
      { id: 'another-upload', filename: 'one.txt', media_type: 'text/plain', bytes: 3 },
    ]))));
    await expect(uploadFile('session-id', new File(['abc'], 'one.txt'), new AbortController().signal, null))
      .rejects.toThrow('different upload ID');
  });

  it('stops retrying an upload after a client error or the last attempt', async () => {
    vi.useFakeTimers();
    try {
      const refused = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Too many retained files.' }), { status: 413 }));
      vi.stubGlobal('fetch', refused);
      await expect(uploadFile('session-id', new File(['data'], 'one.txt'), new AbortController().signal, null))
        .rejects.toThrow('Too many retained files.');
      expect(refused).toHaveBeenCalledTimes(1);

      const offline = vi.fn((_url: string, request?: RequestInit) => request?.method === 'POST'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response('[]')));
      vi.stubGlobal('fetch', offline);
      const uploaded = uploadFile('session-id', new File(['data'], 'one.txt'), new AbortController().signal, null);
      const rejected = expect(uploaded).rejects.toThrow('Failed to fetch');
      await vi.runAllTimersAsync();
      await rejected;
      expect(offline.mock.calls.filter(([, request]) => request?.method === 'POST')).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards the model input and rejects a malformed one', async () => {
    const input = {
      system: 'System',
      messages: [
        { kind: 'app', index: 3, content: '[App event] Upload' },
        { kind: 'question', content: 'Question' },
        { kind: 'status', content: '[Current status]' },
      ],
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(streamedResponse([
        `event: model_input\ndata: ${JSON.stringify({ ...input, schedule_spec_yaml: '# Original\npeople: []\n' })}\n\n`,
        'event: done\ndata: {"run_id":"1"}\n\n',
      ]))
      .mockResolvedValueOnce(streamedResponse([
        'event: model_input\ndata: {"system":"System","messages":[{"kind":"app","content":"No index"}]}\n\n',
      ])));
    const onEvent = vi.fn();

    await streamMessage('session-id', 'Question', { onEvent }, new AbortController().signal, null);
    await expect(streamMessage('session-id', 'Question', { onEvent }, new AbortController().signal, null))
      .rejects.toThrow('The AI backend returned an invalid model input.');

    expect(onEvent.mock.calls.filter(([event]) => event.type === 'model_input')).toEqual([[{ type: 'model_input', input: { ...input, scheduleSpecYaml: '# Original\npeople: []\n' } }]]);
  });

  it('reports a generated ZIP and a retention warning without failing the completed run', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: delta\ndata: {"text":"Your files are ready."}\n\n',
      'event: download\ndata: {"download_id":"zip-run"}\n\n',
      'event: warning\ndata: {"message":"The generated ZIP could not be retained."}\n\n',
      'event: done\ndata: {"run_id":"completed-run"}\n\n',
    ])));
    const onEvent = vi.fn();

    await expect(streamMessage(
      'session-id', 'Download the CSV.', { onEvent }, new AbortController().signal, null,
    )).resolves.toBeUndefined();

    expect(onEvent).toHaveBeenCalledWith({ type: 'download', downloadId: 'zip-run' });
    expect(onEvent).toHaveBeenCalledWith({ type: 'warning', message: 'The generated ZIP could not be retained.' });
    expect(onEvent).toHaveBeenLastCalledWith({ type: 'done', runId: 'completed-run' });
  });

  it('forwards tool use, its schedule check and the applied schedule to the caller', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: reasoning\ndata: {"text":"Checking people."}\n\n',
      'event: tool_start\ndata: {"tool_call_id":"call-1","name":"bash","arguments":"{\\"command\\":\\"sed -n 1p schedule-spec.yaml\\"}"}\n\n',
      'event: tool\ndata: {"tool_call_id":"call-1","name":"bash","arguments":"{\\"command\\":\\"sed -n 1p schedule-spec.yaml\\"}","result":"exit_code: 0","ok":true,"schedule_spec_check":{"ok":true,"text":"Valid."}}\n\n',
      'event: steering\ndata: {"message_id":"queued-1","message":"Focus on P2."}\n\n',
      'event: schedule_spec_change\ndata: {"schedule_spec_yaml":"people:\\n  - id: Head\\n"}\n\n',
      'event: delta\ndata: {"text":"Renamed P1."}\n\n',
      'event: truncated\ndata: {}\n\n',
      'event: schedule_spec_applied\ndata: {"run_id":"change-run","schedule_spec_yaml":"people: []\\n","diff":"- people.items[0].id","replaced_queued_schedule_spec":true}\n\n',
      'event: done\ndata: {"run_id":"1"}\n\n',
    ])));
    const events: SessionEvent[] = [];

    await streamMessage(
      'session-id',
      'Rename P1.',
      { onEvent: event => events.push(event) },
      new AbortController().signal,
      null,
    );

    expect(events).toEqual([
      { type: 'reasoning', text: 'Checking people.' },
      { type: 'tool_start', activity: { toolCallId: 'call-1', name: 'bash', arguments: '{"command":"sed -n 1p schedule-spec.yaml"}' } },
      { type: 'tool', activity: {
        toolCallId: 'call-1', name: 'bash', arguments: '{"command":"sed -n 1p schedule-spec.yaml"}', result: 'exit_code: 0', ok: true,
        scheduleSpecCheck: { ok: true, text: 'Valid.' },
      } },
      { type: 'steering', messageId: 'queued-1', message: 'Focus on P2.' },
      { type: 'schedule_spec_change', scheduleSpecYaml: 'people:\n  - id: Head\n' },
      { type: 'delta', text: 'Renamed P1.' },
      { type: 'truncated' },
      { type: 'run_context', runId: 'change-run' },
      { type: 'schedule_spec_applied', runId: 'change-run', applied: { runId: 'change-run', scheduleSpecYaml: 'people: []\n', diff: '- people.items[0].id', replacedQueuedScheduleSpec: true } },
      { type: 'run_context', runId: '1' },
      { type: 'done', runId: '1' },
    ]);
  });

  it('keeps run lifecycle identity separate from queued user message identity', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 1\nevent: run_start\ndata: {"run_id":"run-1","trigger":"optimizer"}\n\n',
      'id: 2\nevent: steering\ndata: {"run_id":"run-1","message_id":"queued-1","message":"Focus on P2."}\n\n',
      'id: 3\nevent: stopped\ndata: {"run_id":"run-1"}\n\n',
    ])));
    const events: SessionEvent[] = [];

    await streamSessionEvents(
      'session/id',
      { onEvent: event => events.push(event) },
      new AbortController().signal,
      null,
    );

    expect(events).toEqual([
      { type: 'run_context', runId: 'run-1' },
      { type: 'run_start', runId: 'run-1', trigger: 'optimizer' },
      { type: 'run_context', runId: 'run-1' },
      { type: 'steering', runId: 'run-1', messageId: 'queued-1', message: 'Focus on P2.' },
      { type: 'run_context', runId: 'run-1' },
      { type: 'stopped', runId: 'run-1' },
    ]);
  });

  it('receives latest request tokens with context usage and drops invalid token fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: context_usage\ndata: {"used_chars":250,"max_chars":1000,"used_tokens":4321,"max_tokens":131072,"estimated":true}\n\n',
      'event: context_usage\ndata: {"used_chars":250,"max_chars":1000,"used_tokens":4321,"estimated":false}\n\n',
      'event: context_usage\ndata: {"used_chars":250,"max_chars":1000,"used_tokens":-5,"max_tokens":131072}\n\n',
    ])));
    const onEvent = vi.fn();
    await streamSessionEvents('session', { onEvent }, new AbortController().signal, null);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'context_usage', usage: { usedChars: 250, maxChars: 1000, usedTokens: 4321, maxTokens: 131072, estimated: true } }],
      [{ type: 'context_usage', usage: { usedChars: 250, maxChars: 1000, usedTokens: 4321, estimated: false } }],
      [{ type: 'context_usage', usage: { usedChars: 250, maxChars: 1000 } }],
    ]);
  });

  it('receives context usage including retained totals above max_chars and ignores invalid budgets', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: context_usage\ndata: {"used_chars":250,"max_chars":1000}\n\n',
      'event: context_usage\ndata: {"used_chars":10,"max_chars":0}\n\n',
      'event: context_usage\ndata: {"used_chars":-1,"max_chars":100}\n\n',
      'event: context_usage\ndata: {"used_chars":101,"max_chars":100,"used_tokens":500,"max_tokens":10000,"estimated":true}\n\n',
      'event: context_usage\ndata: {"used_chars":"25","max_chars":100}\n\n',
    ])));
    const onEvent = vi.fn();
    await streamSessionEvents('session', { onEvent }, new AbortController().signal, null);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'context_usage', usage: { usedChars: 250, maxChars: 1000 } }],
      [{ type: 'context_usage', usage: { usedChars: 101, maxChars: 100, usedTokens: 500, maxTokens: 10000, estimated: true } }],
    ]);
  });

  it('reports a trimmed prompt history and ignores a meaningless count', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamedResponse([
      'id: 1\nevent: history_trimmed\ndata: {"dropped":0}\n\n',
      'id: 2\nevent: history_trimmed\ndata: {"dropped":"many"}\n\n',
      'id: 3\nevent: history_trimmed\ndata: {"dropped":6}\n\n',
      'id: 4\nevent: done\ndata: {"run_id":"background-1"}\n\n',
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const onEvent = vi.fn();

    await streamSessionEvents(
      'session/id',
      { onEvent },
      new AbortController().signal,
      null,
    );

    expect(onEvent.mock.calls).toEqual([
      [{ type: 'history_trimmed', dropped: 6 }],
      [{ type: 'run_context', runId: 'background-1' }],
      [{ type: 'done', runId: 'background-1' }],
    ]);
  });

  it.each(['user', 'assistant'])('decodes optimizer provenance for %s and preserves a zero final score', async (requester) => {
    const payload = {
      job_id: 'opt-1', state: 'completed', terminal: true, downloadable: true,
      started_at: '2026-10-30T00:00:10Z', finished_at: '2026-10-30T00:01:33Z',
      elapsed_seconds: 83, finish_now_requested_by: requester, controls: { early_completion_available: false },
      result: { outcome: 'optimal', score: 0, solver_status: 'OPTIMAL', termination_reason: 'completed' },
      request: { solver: 'ortools/cp-sat', timeout_seconds: 300 },
      backend: { url: 'http://optimizer:8000', app_version: 'v0.4.3', request_timeout_seconds: 30,
        claimed_performance: { score: 125, app_version: 'v0.4.2', measured_at: '2026-09-18T01:00:00Z' } },
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `event: optimization\ndata: ${JSON.stringify(payload)}\n\n`,
    ])));
    const onEvent = vi.fn();
    await streamSessionEvents('session', { onEvent }, new AbortController().signal, null);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'optimization', activity: expect.objectContaining({
      startedAt: '2026-10-30T00:00:10Z', finishedAt: '2026-10-30T00:01:33Z',
      elapsedSeconds: 83, finishNowRequestedBy: requester, earlyCompletionAvailable: false,
      result: { outcome: 'optimal', score: 0, solverStatus: 'OPTIMAL', terminationReason: 'completed' },
      request: { solver: 'ortools/cp-sat', timeoutSeconds: 300 },
      backend: expect.objectContaining({ url: 'http://optimizer:8000', appVersion: 'v0.4.3', requestTimeoutSeconds: 30,
        claimedPerformance: { score: 125, appVersion: 'v0.4.2', measuredAt: '2026-09-18T01:00:00Z' } }),
    }) });
  });

  it('streams optimizer-triggered runs with authentication', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamedResponse([
      'id: 1\nevent: optimization\ndata: {"job_id":"opt-1","state":"running","terminal":false,"downloadable":false}\n\n',
      'id: 2\nevent: optimization_progress\ndata: {"job_id":"opt-1","progress":{"currentBestScore":23,"elapsedSeconds":2,"source":"solver"}}\n\n',
      'id: 3\nevent: run_start\ndata: {"run_id":"background-1","trigger":"optimizer"}\n\n',
      'id: 4\nevent: delta\ndata: {"text":"Score 23."}\n\n',
      'id: 5\nevent: done\ndata: {"run_id":"background-1"}\n\n',
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const events: SessionEvent[] = [];
    const eventIds: number[] = [];

    await streamSessionEvents(
      'session/id',
      {
        onEvent: event => events.push(event),
        onEventId: id => eventIds.push(id),
      },
      new AbortController().signal,
      'event-token',
    );

    expect(eventIds).toEqual([1, 2, 3, 4, 5]);
    expect(events).toEqual([
      { type: 'optimization', activity: { jobId: 'opt-1', state: 'running', terminal: false, downloadable: false, earlyCompletionAvailable: false } },
      { type: 'optimization_progress', activity: {
        jobId: 'opt-1', point: { currentBestScore: 23, elapsedSeconds: 2, source: 'solver', solutionIndex: null, commentCount: null },
      } },
      { type: 'run_context', runId: 'background-1' },
      { type: 'run_start', runId: 'background-1', trigger: 'optimizer' },
      { type: 'delta', text: 'Score 23.' },
      { type: 'run_context', runId: 'background-1' },
      { type: 'done', runId: 'background-1' },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/events',
      {
        method: 'GET',
        credentials: 'include',
        headers: { Authorization: 'Bearer event-token' },
        signal: expect.any(AbortSignal),
      },
    );
  });

  it('acknowledges a stale background turn instead of replaying it forever', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 7\nevent: delta\ndata: {"text":"Obsolete"}\n\n',
      'id: 8\nevent: stale\ndata: {"message":"The Schedule Spec changed."}\n\n',
    ])));
    const onEvent = vi.fn();
    const eventIds: number[] = [];

    await streamSessionEvents(
      'session-id',
      { onEvent, onEventId: id => eventIds.push(id) },
      new AbortController().signal,
      null,
    );

    expect(onEvent).toHaveBeenCalledWith({ type: 'stale', message: 'The Schedule Spec changed.' });
    expect(eventIds).toEqual([7, 8]);
  });

  it('resumes background events after the stored cursor', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamedResponse([]));
    vi.stubGlobal('fetch', fetchMock);

    await streamSessionEvents(
      'session-id',
      { lastEventId: 4, onEvent: vi.fn() },
      new AbortController().signal,
      null,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session-id/events',
      expect.objectContaining({ headers: { 'Last-Event-ID': '4' } }),
    );
  });

  it('deduplicates replay and identifies a turn without its retained start event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 4\nevent: delta\ndata: {"text":"old","run_id":"old-turn"}\n\n',
      'id: 5\nevent: delta\ndata: {"text":"new","run_id":"new-turn"}\n\n',
      'id: 5\nevent: delta\ndata: {"text":"duplicate","run_id":"new-turn"}\n\n',
    ])));
    const onEvent = vi.fn();
    const cursor = vi.fn();
    await streamSessionEvents('session', {
      lastEventId: 4, onEvent, onEventId: cursor,
    }, new AbortController().signal, null);
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'run_context', runId: 'new-turn' }],
      [{ type: 'delta', runId: 'new-turn', text: 'new' }],
    ]);
    expect(cursor).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('does not acknowledge a replayable event before receiving its delimiter', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 6\r\nevent: delta\r\ndata: {"text":"complete"}\r',
      '\n\r\n',
      'id: 7\nevent: delta\ndata: {"text":"replay me"}\n',
    ])));
    const onEvent = vi.fn();
    const cursor = vi.fn();
    await streamSessionEvents('session', { onEvent, onEventId: cursor }, new AbortController().signal, null);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'delta', text: 'complete' });
    expect(cursor).toHaveBeenCalledExactlyOnceWith(6);
  });

  it('stops a session turn with authentication', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await stopSession('session/id', 'result-token');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/stop',
      {
        method: 'POST',
        credentials: 'include',
        headers: { Authorization: 'Bearer result-token' },
      },
    );
  });

  it('lists and removes retained uploads with the session credentials', async () => {
    const files = [{ id: 'file/id', filename: 'ward.xlsx', media_type: 'application/xlsx', bytes: 123 }];
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(files)))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getUploads('session/id', 'upload-token')).toEqual(files);
    await removeUpload('session/id', 'file/id', 'upload-token');
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/uploads/file%2Fid', {
      method: 'DELETE', credentials: 'include', headers: { Authorization: 'Bearer upload-token' },
    });
  });

  it('downloads a generated ZIP with authentication', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('zip-data', { headers: { 'Content-Type': 'application/zip' } }));
    vi.stubGlobal('fetch', fetchMock);
    const zip = await downloadGeneratedZip('session/id', 'run/id', 'zip-token');
    expect(await zip.text()).toBe('zip-data');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/downloads/run%2Fid',
      { credentials: 'include', headers: { Authorization: 'Bearer zip-token' } },
    );
  });

  it('removes a generated ZIP with the session credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'The ZIP is no longer available.' }), { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await removeGeneratedZip('session/id', 'run/id', 'zip-token');
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/downloads/run%2Fid', {
      method: 'DELETE', credentials: 'include', headers: { Authorization: 'Bearer zip-token' },
    });
    await expect(removeGeneratedZip('session/id', 'run/id', 'zip-token')).rejects.toThrow('The ZIP is no longer available.');
  });

  it('downloads an optimizer result with authentication', async () => {
    // Build the body from text. A jsdom Blob is not always a body the runtime's
    // Response accepts, which made this check fail on some platforms only.
    const fetchMock = vi.fn().mockResolvedValue(new Response('workbook', {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const workbook = await downloadOptimization('session/id', 'opt/id', 'result-token');
    expect(await workbook.text()).toBe('workbook');
    expect(workbook.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/optimizations/opt%2Fid/xlsx',
      {
        method: 'GET',
        credentials: 'include',
        headers: { Authorization: 'Bearer result-token' },
      },
    );
  });

  it.each([null, `1234567890.${'a'.repeat(64)}`])('requests a native chat download link (%s)', async token => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ download_token: token, download_id: "a".repeat(32) })));
    vi.stubGlobal('fetch', fetchMock);
    const path = 'https://ai.example.test/v1/sessions/session%2Fid/export';
    await expect(getChatExportUrl('session/id', 'ai-token', 'https://ai.example.test'))
      .resolves.toEqual(`${path}?download=${"a".repeat(32)}${token === null ? "" : `&token=${token}`}`);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(path, {
      method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer ai-token' },
    });
  });

  it('decodes provider retry notices', async () => {
    const { decodeEvent } = await import('./aiClient');
    expect(decodeEvent('provider_retry', { run_id: 'run-1', message: 'Timed out. Retrying in 2 s.' })).toEqual([
      { type: 'run_context', runId: 'run-1' },
      { type: 'provider_retry', runId: 'run-1', message: 'Timed out. Retrying in 2 s.' },
    ]);
    expect(decodeEvent('provider_retry', { message: 42 })).toEqual([]);
  });

  it.each([{}, { download_token: 'bearer-secret' }, null])('rejects an invalid export link (%j)', async value => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(value))));
    await expect(getChatExportUrl('session', 'token')).rejects.toThrow('invalid chat download link');
  });

  it('queues a steering message without cancelling the active stream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await queueMessage('session/id', 'queued-1', 'Focus on P2.', 'stream-token');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nursescheduling.org/ai/v1/sessions/session%2Fid/messages/queue',
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer stream-token' },
        body: JSON.stringify({ message_id: 'queued-1', message: 'Focus on P2.', frontend_version: CURRENT_APP_VERSION, frontend_timezone: FRONTEND_TIMEZONE }),
      },
    );
  });

  it('cancels the displayed optimizer job with the selected backend credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await cancelOptimization('session/id', 'opt/id', 'ai-token', 'https://ai.example.test');

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://ai.example.test/v1/sessions/session%2Fid/optimizations/opt%2Fid/cancel',
      { method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer ai-token' } },
    );
  });

  it('reports optimizer cancellation errors without retrying the command', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: 'Optimizer unavailable.' }), { status: 502 },
    ));
    vi.stubGlobal('fetch', fetchMock);

    await expect(cancelOptimization('session', 'job', null)).rejects.toThrow('Optimizer unavailable.');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('refreshes a session schedule', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await updateSessionSchedule('session-id', 'description: newer', 'session-token');

    expect(fetchMock.mock.calls[0][0]).toBe('https://api.nursescheduling.org/ai/v1/sessions/session-id/schedule_spec');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer session-token' },
      body: JSON.stringify({ schedule_spec_yaml: 'description: newer' }),
    });
  });

  it('treats a tool event without detail as a successful call', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: tool\ndata: {"name":"bash"}\n\n',
      'event: done\ndata: {"run_id":"1"}\n\n',
    ])));
    const onEvent = vi.fn();

    await streamMessage('session-id', 'Look.', { onEvent },
      new AbortController().signal, null);

    expect(onEvent).toHaveBeenCalledWith({ type: 'tool', activity: { name: 'bash', arguments: '', result: '', ok: true } });
  });

  it('rejects malformed Schedule Spec change events', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'event: schedule_spec_change\ndata: {"schedule_spec_yaml":3}\n\n',
    ])));

    await expect(streamMessage(
      'session-id',
      'Look.',
      { onEvent: vi.fn() },
      new AbortController().signal,
      null,
    )).rejects.toThrow('The AI backend returned an invalid Schedule Spec change.');
  });

  it.each(['', ',"replaced_queued_schedule_spec":1'])('rejects an applied schedule without the required boolean flag (%s)', async flag => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `event: schedule_spec_applied\ndata: {"run_id":"run","schedule_spec_yaml":"people: []\\n","diff":""${flag}}\n\n`,
    ])));
    await expect(streamMessage('session-id', 'Look.', { onEvent: vi.fn() }, new AbortController().signal, null))
      .rejects.toThrow('The AI backend returned an invalid Schedule Spec change.');
  });

  it('recognizes the official AI endpoints regardless of spelling', () => {
    expect(isOfficialAiEndpoint(PRODUCTION_AI_API_URL)).toBe(true);
    expect(isOfficialAiEndpoint('/ai')).toBe(true);
    expect(isOfficialAiEndpoint('api.nursescheduling.org/ai/')).toBe(true);
    expect(isOfficialAiEndpoint('https://ai.example.test')).toBe(false);
    expect(isOfficialAiEndpoint('')).toBe(false);
  });
  it('delivers parsed run identity and tool identity through one typed handler', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      'id: 1\nevent: delta\ndata: {"run_id":"run","text":"Answer"}\n\n',
      'id: 2\nevent: tool_start\ndata: {"run_id":"run","tool_call_id":"call","name":"read"}\n\n',
      'id: 3\nevent: done\ndata: {"run_id":"run"}\n\n',
    ])));
    const events: SessionEvent[] = [];
    await streamSessionEvents('session', {
      onEvent: event => events.push(event),
    }, new AbortController().signal, null);
    expect(events).toEqual([
      { type: 'run_context', runId: 'run' },
      { type: 'delta', runId: 'run', text: 'Answer' },
      { type: 'run_context', runId: 'run' },
      { type: 'tool_start', runId: 'run', activity: { toolCallId: 'call', name: 'read', arguments: '' } },
      { type: 'run_context', runId: 'run' },
      { type: 'done', runId: 'run' },
    ]);
  });

});


describe('provider cost events', () => {
  const totals = { usd: '0.000123', calls: 1, pending: 0, unavailable: 0 };
  it('decodes provider-reported costs and reasoning usage without adding output tokens', () => {
    const events = decodeEvent('provider_call', { run_id: 'r', call_id: 'c', model: 'alias', reasoning: 'high',
      status: 'reported', cost_usd: '0.000123', provider_call_id: 'gateway-c', response_model: 'actual',
      streaming_seconds: 0.2, time_to_first_output_seconds: 0.5,
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, reasoning_tokens: 10 } });
    expect(events.at(-1)).toMatchObject({ type: 'provider_call', runId: 'r', call: {
      callId: 'c', costUsd: '0.000123', usage: { completion_tokens: 20, reasoning_tokens: 10 },
      streamingSeconds: 0.2, timeToFirstOutputSeconds: 0.5,
    } });
    expect(decodeEvent('cost_summary', { conversation: totals, run: totals }).at(-1))
      .toEqual({ type: 'cost_summary', conversation: totals, run: totals });
  });
  it('rejects malformed totals and prices before applying any events', () => {
    expect(() => decodeEvent('cost_summary', { conversation: { ...totals, usd: 'NaN' } })).toThrow('invalid cost totals');
    expect(() => decodeEvent('provider_call', { run_id: 'r', cost_usd: -1 })).toThrow('invalid provider cost');
  });
  it('applies the saved conversation total after older totals in a replacement replay', async () => {
    const recovery = { events: [{ type: 'cost_summary', data: { conversation: { ...totals, usd: '0.000100' } } }],
      cost_summary: totals, incomplete: false };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamedResponse([
      `id: 9\nevent: session_reset\ndata: ${JSON.stringify(recovery)}\n\n`,
    ])));
    const events: SessionEvent[] = [];
    await streamSessionEvents('s', { onEvent: event => events.push(event) }, new AbortController().signal, null);
    expect(events.at(-1)).toEqual({ type: 'cost_summary', conversation: totals });
  });

  it('omits non-IANA browser timezones from session and queue requests', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'session-tz' }) })
      .mockResolvedValueOnce({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const resolvedOptionsSpy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValueOnce({ timeZone: '+08:00' } as Intl.ResolvedDateTimeFormatOptions)
      .mockReturnValueOnce({ timeZone: 'Etc/Unknown' } as Intl.ResolvedDateTimeFormatOptions);

    try {
      await createSession('people: []\n', null, '/ai');
      await queueMessage('session-tz', 'msg-1', 'Follow up', null, '/ai');
    } finally {
      resolvedOptionsSpy.mockRestore();
    }

    const createBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const queueBody = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(createBody).not.toHaveProperty('frontend_timezone');
    expect(queueBody).not.toHaveProperty('frontend_timezone');
  });
});
