import { getLocale } from '../i18n';
let csrfToken = '';
export function setAccountCsrf(value?: string) { csrfToken = value ?? ''; }
export function accountFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('X-Life-Locale', getLocale());
  if (csrfToken && !['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase())) headers.set('X-CSRF-Token', csrfToken);
  return fetch(url, { ...init, headers, credentials: 'same-origin' });
}
export class AccountRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export async function accountJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await accountFetch(url, { ...init, signal: controller.signal });
    const value = await response.json();
    if (!response.ok) throw new AccountRequestError(response.status, value.code ?? '', value.error ?? 'Account service unavailable');
    return value as T;
  } finally { clearTimeout(timer); }
}
