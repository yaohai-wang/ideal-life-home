import { accountFetch } from '../account/http';
import { t, translateError } from '../i18n';
export interface ServerOperation<T> {
  id: string;
  kind: "goal" | "room" | "future" | "life" | "daily" | "daily-correction";
  status: "running" | "completed" | "failed" | "unknown";
  result?: T;
  error?: string;
}
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function readOperation<T>(
  response: Response,
): Promise<ServerOperation<T>> {
  const value = (await response.json()) as ServerOperation<T> & {
    error?: string;
  };
  if (!response.ok)
    throw new ApiRequestError(
      value.error ? translateError(value.error) : t("AI 服务返回 {p0}。", { p0: response.status }),
      response.status,
    );
  return value.error ? { ...value, error: translateError(value.error) } : value;
}

async function requestOperation<T>(url: string, init?: RequestInit): Promise<ServerOperation<T>> {
  const controller = new AbortController();
  // Give a sleeping host time to wake, while retaining the original operation ID.
  const timer = setTimeout(() => controller.abort(), 90_000);
  try { return await readOperation<T>(await accountFetch(url, { ...init, signal: controller.signal })); }
  catch (cause) {
    if (controller.signal.aborted) throw new Error(t('连接等待超时，原请求可能仍在处理。请查询原结果。'));
    throw cause;
  } finally { clearTimeout(timer); }
}

export async function submitOperation<T>(
  path: string,
  input: unknown,
): Promise<ServerOperation<T>> {
  return requestOperation<T>(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
}

export async function getOperation<T>(id: string): Promise<ServerOperation<T>> {
  return requestOperation<T>(`/api/operations/${encodeURIComponent(id)}`);
}

export async function awaitOperation<T>(
  id: string,
  initial?: ServerOperation<T>,
  timeoutMs = 240_000,
  isCurrent: () => boolean = () => true,
): Promise<ServerOperation<T>> {
  const started = Date.now();
  let current = initial;
  while (Date.now() - started < timeoutMs) {
    if (!isCurrent()) throw new Error(t("任务状态已经改变，请读取现有结果。"));
    if (current?.status === "completed" || current?.status === "failed")
      return current;
    if (current?.status === "unknown") throw new Error(t(current.error || "原请求结果尚未确认，没有重新生成。请稍后查询。"));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (!isCurrent()) throw new Error(t("任务状态已经改变，请读取现有结果。"));
    current = await getOperation<T>(id);
  }
  throw new Error(
    t("请求仍在进行，结果尚不明确。可用“查询结果”继续检查，不会再次生成。"),
  );
}

export async function acknowledgeOperation(id: string, discard = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try { const response = await accountFetch(`/api/operations/${encodeURIComponent(id)}/ack`, {
    method: "POST",
    signal: controller.signal,
    ...(discard ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ discard: true }) } : {}),
  }); return response.ok || response.status === 404;
  } catch { return false; } finally { clearTimeout(timer); }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t("图片读取失败。")));
    reader.readAsDataURL(blob);
  });
}
