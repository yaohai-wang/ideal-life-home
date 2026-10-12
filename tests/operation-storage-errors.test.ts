import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { LocalOperationRepository, type OperationRepository } from '../server/operation-store';
import { createApp } from '../server/app';
import { modelRouting, type AiService } from '../server/ai';
const record = () => ({ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' });

describe('AI API storage failures', () => {
  const servers: Server[] = [];
  const goal = { id: '12345678-1234-1234-1234-123456789abc', title: 'Walking', direction: 'Health', importance: 4, urgency: 3, difficulty: 2 };
  const service: AiService = { analyzeGoals: async () => [], analyzeRoom: async () => ({ summary: '', lifestyleSignals: [] }), generateFuture: async () => ({ base64: '', mimeType: 'image/png', responseId: '' }) };
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    vi.restoreAllMocks();
  });
  async function start(repository: OperationRepository) {
    const server = createApp({ models: modelRouting({}), service, operationStore: () => repository }).listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server unavailable');
    return `http://127.0.0.1:${address.port}`;
  }
  const submit = (base: string) => fetch(`${base}/api/goals/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operationId: record().id, goals: [goal] }) });

  it('returns sanitized 500 responses on reservation, read and acknowledgement failures', async () => {
    const fail = () => { throw new Error('postgres://private:password@internal-host'); };
    const base = await start({ get: fail, reserve: fail, complete: fail, ack: fail });
    const responses = await Promise.all([submit(base), fetch(`${base}/api/operations/${record().id}`), fetch(`${base}/api/operations/${record().id}/ack`, { method: 'POST' })]);
    for (const response of responses) {
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'The server could not complete this request.' });
    }
  });

  it('catches background persistence errors and does not repeat the model request', async () => {
    const repository = new LocalOperationRepository();
    const complete = vi.spyOn(repository, 'complete').mockImplementation(() => { throw new Error('private-storage-error'); });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const analyze = vi.spyOn(service, 'analyzeGoals');
    const base = await start(repository);
    expect((await submit(base)).status).toBe(202);
    await vi.waitFor(() => expect(log).toHaveBeenCalledTimes(1), { timeout: 4_000 });
    expect(complete).toHaveBeenCalledTimes(3);
    expect(complete.mock.calls.map((call) => call[1])).toEqual(Array(3).fill({ status: 'completed', result: [] }));
    expect((await submit(base)).status).toBe(202);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.flat().join(' ')).not.toContain('private-storage-error');
  });

  it('saves the original paid result after a transient write failure without calling AI again', async () => {
    const repository = new LocalOperationRepository();
    const complete = vi.spyOn(repository, 'complete').mockImplementationOnce(() => { throw new Error('temporary connection failure'); });
    const analyze = vi.spyOn(service, 'analyzeGoals');
    const base = await start(repository);
    expect((await submit(base)).status).toBe(202);
    await vi.waitFor(() => expect(repository.get(record().id)).toMatchObject({ status: 'completed', result: [] }), { timeout: 2_000 });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls.map((call) => call[1])).toEqual(Array(2).fill({ status: 'completed', result: [] }));
    expect((await submit(base)).status).toBe(200);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

});
