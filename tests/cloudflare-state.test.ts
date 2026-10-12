import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} } }));
import { LifeState } from '../cloudflare/state';
import type { Operation } from '../server/operation-store';
const databases: DatabaseSync[] = [];
afterEach(() => { databases.splice(0).forEach(db => db.close()); vi.useRealTimers(); });
function state(environment = 'production') {
  const db = new DatabaseSync(':memory:'); databases.push(db);
  let alarm: number | null = null;
  const ctx = { storage: {
    sql: { exec(query: string, ...params: (string | number)[]) {
      if (!params.length && query.includes(';')) { db.exec(query); return { toArray: () => [] }; }
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|WITH)/i.test(query)) return { toArray: () => stmt.all(...params) };
      stmt.run(...params); return { toArray: () => [] };
    } },
    transactionSync<T>(fn: () => T) { db.exec('BEGIN'); try { const result = fn(); db.exec('COMMIT'); return result; } catch (cause) { db.exec('ROLLBACK'); throw cause; } },
    getAlarm: async () => alarm,
    setAlarm: async (value: number) => { alarm = value; },
  } };
  return { service: new LifeState(ctx as never, { LIFE_ENV: environment }), db, ctx };
}
function operation(kind: Operation['kind'] = 'life'): Operation { return { id: crypto.randomUUID(), kind, fingerprint: crypto.randomUUID(), createdAt: Date.now(), status: 'running' }; }
describe('durable AI accounting and recovery', () => {
  it('reserves atomically, detects conflicts and isolates owners after reconstruction', async () => {
    const { service, ctx } = state(); const op = operation();
    const results = await Promise.all([service.reserve('a', 'ip', op), service.reserve('a', 'ip', op)]);
    expect(results.map(result => result.state).sort()).toEqual(['created', 'existing']);
    expect((await service.reserve('a', 'ip', { ...op, fingerprint: 'changed' })).state).toBe('conflict');
    service.complete('a', op.id, { status: 'completed', result: { summary: '保留结果' } });
    expect(service.get('b', op.id)).toBeUndefined();
    const rebuilt = new LifeState(ctx as never, { LIFE_ENV: 'production' });
    expect(rebuilt.get('a', op.id)?.result).toEqual({ summary: '保留结果' });
    expect(rebuilt.ack('a', op.id, false)).toBe(true);
    expect((await rebuilt.reserve('a', 'ip', op)).state).toBe('existing');
    expect(rebuilt.get('a', op.id)?.result).toBeUndefined();
  });
  it('limits IPs, repeated content with new IDs and the entire environment budget', async () => {
    const { service } = state('preview'); const first = operation();
    expect((await service.reserve('a', 'ip-a', first)).state).toBe('created');
    expect((await service.reserve('a', 'ip-a', { ...first, id: crypto.randomUUID() })).state).toBe('limit');
    expect((await service.reserve('a', 'ip-a', operation())).state).toBe('created');
    expect((await service.reserve('a', 'ip-a', operation())).state).toBe('limit');
    expect((await service.reserve('b', 'ip-b', operation())).state).toBe('created');
    expect((await service.reserve('c', 'ip-c', operation())).state).toBe('created');
    expect((await service.reserve('d', 'ip-d', operation())).state).toBe('limit');
  });
  it('does not infer again after interrupted requests or result expiry', async () => {
    vi.useFakeTimers(); const { service } = state(); const op = operation();
    await service.reserve('a', 'ip', op);
    vi.advanceTimersByTime(61_000);
    expect(service.get('a', op.id)?.status).toBe('unknown');
    expect((await service.reserve('a', 'ip', op)).state).toBe('existing');
    service.complete('a', op.id, { status: 'completed', result: 'late' });
    expect(service.get('a', op.id)?.result).toBeUndefined();
    const next = operation(); await service.reserve('a', 'ip', next); service.complete('a', next.id, { status: 'completed', result: 'private' });
    vi.advanceTimersByTime(3_600_001); await service.alarm();
    expect(service.get('a', next.id)?.result).toBeUndefined();
    expect((await service.reserve('a', 'ip', next)).state).toBe('existing');
  });
  it('consumes OAuth state once, expires sessions and records no prompt in usage', async () => {
    vi.useFakeTimers(); const { service } = state();
    await service.authWrite('oauth:hash', { verifier: 'test' }, Date.now() + 1000);
    expect(service.authConsume('oauth:hash')).toEqual({ verifier: 'test' }); expect(service.authConsume('oauth:hash')).toBeNull();
    await service.authWrite('session:hash', { userId: 'u' }, Date.now() + 1000);
    vi.advanceTimersByTime(1001); expect(service.authRead('session:hash')).toBeNull();
    service.recordUsage({ model: 'qwen', ok: false, elapsedMs: 23_000 });
    expect(service.usageSummary()[0]).toMatchObject({ calls: 1, failures: 1, missing_usage: 1 });
  });
});
