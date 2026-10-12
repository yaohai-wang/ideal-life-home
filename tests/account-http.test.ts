import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountJSON } from '../src/account/http';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('account request waiting and cancellation', () => {
  it('allows the original account request to finish after a minute of cold start', async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      setTimeout(() => resolve(Response.json({ configured: true, user: null })), 60_000);
    }));
    vi.stubGlobal('fetch', fetch);
    const result = accountJSON('/api/account/session');
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(result).resolves.toEqual({ configured: true, user: null });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts at the deadline without repeating an account write', async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const result = accountJSON('/api/account/data', { method: 'PUT', body: '{}' });
    const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(89_999);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejection;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors cancellation by the caller and removes its deadline', async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const caller = new AbortController();
    const reason = new Error('Account screen closed');
    const result = accountJSON('/api/account/session', { signal: caller.signal });
    const rejection = expect(result).rejects.toBe(reason);
    caller.abort(reason);
    await rejection;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
