import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { modelRouting, type AiService } from '../server/ai';
import { TransientOperationRepository, TransientResultBudget, type Operation } from '../server/operation-store';
import { awaitOperation } from '../src/ai/client';

const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const secondId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const record = (operationId = id): Operation => ({ id: operationId, kind: 'goal', fingerprint: 'input-fingerprint', createdAt: Date.now(), status: 'running' });
const servers: Server[] = [];
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true }));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Temporary AI results for browser-only player data', () => {
  it('expires payloads while keeping IDs that prevent duplicate paid requests', () => {
    let now = 1000;
    const repository = new TransientOperationRepository({ ttlMs: 1000, now: () => now });
    repository.reserve(record(), 20);
    repository.complete(id, { status: 'completed', result: { image: 'temporary image' } });
    expect(repository.get(id)?.result).toEqual({ image: 'temporary image' });
    now += 1000;
    expect(repository.get(id)).toMatchObject({ status: 'unknown', result: undefined });
    expect(repository.reserve(record(), 20)).toMatchObject({ state: 'existing', operation: { status: 'unknown' } });
    repository.complete(id, { status: 'completed', result: 'late result' });
    expect(repository.get(id)).toMatchObject({ status: 'unknown', result: undefined });
  });

  it('shares one bounded payload budget while isolating account repositories', () => {
    const budget = new TransientResultBudget(30);
    const first = new TransientOperationRepository({ budget });
    const second = new TransientOperationRepository({ budget });
    first.reserve(record(), 20);
    first.complete(id, { status: 'completed', result: 'a'.repeat(20) });
    expect(second.get(id)).toBeUndefined();
    second.reserve(record(), 20);
    second.complete(id, { status: 'completed', result: 'b'.repeat(20) });
    expect(first.get(id)).toMatchObject({ status: 'unknown', result: undefined });
    expect(second.get(id)?.result).toBe('b'.repeat(20));
    expect(second.ack(id, false)).toBe(true);
    expect(second.get(id)).toMatchObject({ status: 'completed', result: undefined });
  });

  it('releases acknowledged or discarded payloads and never restores them on late completion', () => {
    let now = 1000;
    const repository = new TransientOperationRepository({ ttlMs: 1000, maxResultBytes: 30, now: () => now });
    repository.reserve(record(), 20);
    repository.complete(id, { status: 'completed', result: 'a'.repeat(20) });
    expect(repository.ack(id, false)).toBe(true);
    repository.reserve(record(secondId), 20);
    expect(repository.ack(secondId, true)).toBe(true);
    repository.complete(secondId, { status: 'completed', result: 'late image' });
    now += 2000;
    expect(repository.get(id)).toMatchObject({ status: 'completed', result: undefined, acknowledged: true });
    expect(repository.get(secondId)).toMatchObject({ status: 'completed', result: undefined, acknowledged: true });
  });

  it('keeps local-only HTTP results in memory and reports lost results after restart without generating again', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'life-transient-'));
    directories.push(directory);
    const operationDirectory = join(directory, 'must-not-be-created');
    const result = [{ goalId: secondId, priority: 1, reason: 'Small daily steps', taskTitle: 'Walk today', taskKind: 'daily' as const, reward: 20 }];
    const analyze = vi.fn(async () => result);
    const service: AiService = { analyzeGoals: analyze, analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => ({ base64: '', mimeType: 'image/png', responseId: '' }) };
    const forbiddenStore = vi.fn(() => { throw new Error('A local-only app must not open persistent storage.'); });
    async function start() {
      const server = createApp({ localOnly: true, operationDirectory, operationStore: forbiddenStore, models: modelRouting({}), service }).listen(0, '127.0.0.1');
      servers.push(server);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Test server unavailable');
      return `http://127.0.0.1:${address.port}`;
    }
    const first = await start();
    expect(await (await fetch(`${first}/api/health`)).json()).toMatchObject({ storage: 'browser' });
    const body = { operationId: id, goals: [{ id: secondId, title: 'Walking', direction: 'Health', importance: 4, urgency: 3, difficulty: 2 }] };
    const submit = () => fetch(`${first}/api/goals/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await Promise.all([submit(), submit()]);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(await (await fetch(`${first}/api/operations/${id}`)).json()).toMatchObject({ status: 'completed', result });
    expect(forbiddenStore).not.toHaveBeenCalled();
    expect(existsSync(operationDirectory)).toBe(false);
    const restarted = await start();
    expect((await fetch(`${restarted}/api/operations/${id}`)).status).toBe(404);
    expect((await fetch(`${restarted}/api/operations/${id}/ack`, { method: 'POST' })).status).toBe(404);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(existsSync(operationDirectory)).toBe(false);
  });

  it('stops browser polling on a missing result without resubmitting AI work', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ error: '原请求结果尚未确认。' }, { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    const pending = awaitOperation(id, { id, kind: 'goal', status: 'running' });
    const rejected = expect(pending).rejects.toMatchObject({ status: 404 });
    await vi.advanceTimersByTimeAsync(1200);
    await rejected;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(`/api/operations/${id}`);
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty('method', 'POST');
  });
});
