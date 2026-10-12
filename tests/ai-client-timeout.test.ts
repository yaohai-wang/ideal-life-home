import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acknowledgeOperation, submitOperation } from '../src/ai/client';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('AI requests after host sleep', () => {
  it('waits for one original submission to finish after the host wakes', async () => {
    const operation = { id: 'original-operation', kind: 'life', status: 'running' };
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      setTimeout(() => resolve(Response.json(operation)), 60_000);
    }));
    vi.stubGlobal('fetch', fetch);
    const result = submitOperation('/api/life/plan', { operationId: operation.id });
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(result).resolves.toEqual(operation);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps an ambiguous submission to a single request when the wait expires', async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const result = submitOperation('/api/life/plan', { operationId: 'original-operation' });
    const rejection = expect(result).rejects.toThrow('原请求可能仍在处理');
    await vi.advanceTimersByTimeAsync(90_000);
    await rejection;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows an acknowledgement to finish after waking the host', async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      setTimeout(() => resolve(Response.json({ ok: true })), 60_000);
    }));
    vi.stubGlobal('fetch', fetch);
    const result = acknowledgeOperation('original-operation');
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(result).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
