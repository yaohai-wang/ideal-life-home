import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type OperationKind = 'goal' | 'room' | 'future' | 'life' | 'daily' | 'daily-correction';
export interface Operation {
  id: string; kind: OperationKind; fingerprint: string; createdAt: number;
  status: 'running' | 'completed' | 'failed' | 'unknown';
  result?: unknown; error?: string; acknowledged?: boolean;
}

/** Single local server writer. Atomic replacements keep completed results recoverable. */
export class PersistentOperationStore extends Map<string, Operation> {
  constructor(private readonly directory: string) {
    super();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(directory).filter((name) => name.endsWith('.operation.json'))) {
      try {
        const record = JSON.parse(readFileSync(join(directory, name), 'utf8')) as Operation & { hasResult?: boolean };
        if (!/^[0-9a-f-]{16,64}$/i.test(record.id)) continue;
        if (record.hasResult) {
          try { record.result = JSON.parse(readFileSync(this.path(record.id, 'result'), 'utf8')); }
          catch { record.status = 'unknown'; record.error = '原任务结果文件暂不可读。没有自动再次生成。'; }
        }
        delete record.hasResult;
        if (record.status === 'running') {
          record.status = 'unknown';
          record.error = '服务在处理时重启，原请求结果尚未确认。没有自动再次生成。';
        }
        this.set(record.id, record);
      } catch { /* A corrupt unrelated file cannot invent a completed operation. */ }
    }
  }
  private path(id: string, kind: 'operation' | 'result') { return join(this.directory, `${id}.${kind}.json`); }
  private atomic(path: string, value: unknown) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    renameSync(temporary, path);
  }
  override set(id: string, record: Operation) {
    if (!/^[0-9a-f-]{16,64}$/i.test(id)) throw new Error('无效任务编号。');
    const { result, ...metadata } = record;
    if (result !== undefined) this.atomic(this.path(id, 'result'), result);
    this.atomic(this.path(id, 'operation'), { ...metadata, hasResult: result !== undefined });
    if (result === undefined) rmSync(this.path(id, 'result'), { force: true });
    return super.set(id, record);
  }
  override delete(id: string) {
    rmSync(this.path(id, 'operation'), { force: true });
    rmSync(this.path(id, 'result'), { force: true });
    return super.delete(id);
  }
}
