import { AISettings } from './AISettings';
import { AccountSettings } from '../../account/AccountSettings';
import { useAccount } from '../../account/AccountProvider';
import { a } from '../../account/copy';
import { t, localeTag } from '../../i18n';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { pointsHelp, pricesHelp } from '../../components/FirstUseTip';
import { exportBackup, inspectBackup, restoreBackup, type BackupPreview } from '../../domain/backup';
import { savePreferences } from '../../domain/preferences';
import { db, type PreferenceRecord } from '../../storage/db';
import { SubpageHeader } from '../../components/ModuleShell';
import { hintNames, migrateFirstUseHints, updateFirstUseHints, useFirstUseHints } from '../../hooks/useFirstUseHints';
type Page = 'home' | 'preferences' | 'backup' | 'restore' | 'help' | 'ai';
async function backupDownloadUrl(blob: Blob): Promise<string> {
    // Some embedded browsers cannot save blob: links. Small ZIPs can use a
    // self-contained data URL; keep larger archives out of the DOM attribute.
    if (blob.size > 256 * 1024) return URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error(t("导出失败。")));
        reader.readAsDataURL(new Blob([blob], { type: 'application/zip' }));
    });
}
export function SettingsPage({ revision, datasetId, onBusyChange }: {
    revision: number;
    datasetId: string;
    onBusyChange?: (busy: boolean) => void;
}) {
    const { storage } = useAccount();
    const hints = useFirstUseHints(datasetId);
    const preferences = useLiveQuery(() => db.preferences.get(datasetId), [datasetId]);
    const [page, setPage] = useState<Page>(() => new URLSearchParams(location.hash.split('?')[1]).get('page') === 'ai' ? 'ai' : 'home');
    const [preview, setPreview] = useState<BackupPreview>();
    const [previewRevision, setPreviewRevision] = useState(0);
    const [operation, setOperation] = useState<'idle' | 'export' | 'inspect' | 'restore' | 'preference'>('idle');
    const [message, setMessage] = useState(''), [error, setError] = useState('');
    const [backupDownload, setBackupDownload] = useState<{ url: string; filename: string; datasetId: string }>();
    useEffect(() => () => { if (backupDownload?.url.startsWith('blob:')) URL.revokeObjectURL(backupDownload.url); }, [backupDownload]);
    useEffect(() => { setBackupDownload(undefined); }, [datasetId]);
    const busy = operation !== 'idle';
    function state(value: typeof operation) { setOperation(value); onBusyChange?.(value !== 'idle'); }
    function go(next: Page) { if (busy)
        return; setPage(next); setError(''); setMessage(''); }
    async function exportFile() { state('export'); setError(''); setMessage(''); try {
        await migrateFirstUseHints(datasetId);
        const { blob, manifest } = await exportBackup();
        const url = await backupDownloadUrl(blob);
        const filename = t("理想生活备份-{p0}.zip", { p0: manifest.exportedAt.slice(0, 10) });
        setBackupDownload({ url, filename, datasetId });
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setMessage(t("备份已生成：{p0} 个章节、{p1} 张图片。", { p0: manifest.chapterCount, p1: manifest.imageCount }));
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("导出失败。"));
    }
    finally {
        state('idle');
    } }
    async function chooseFile(file?: File) { setPreview(undefined); setError(''); setMessage(''); if (!file)
        return; state('inspect'); try {
        const inspected = await inspectBackup(file);
        setPreview(inspected);
        setPreviewRevision((await db.meta.get('singleton'))?.revision ?? revision);
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("备份检查失败。"));
    }
    finally {
        state('idle');
    } }
    async function restore() { if (!preview)
        return; state('restore'); setError(''); try {
        await restoreBackup(preview, previewRevision);
        window.location.hash = '#/space';
        window.location.reload();
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("恢复失败，原记录仍保留。"));
        state('idle');
    } }
    async function update(changes: Partial<Pick<PreferenceRecord, 'quality' | 'reducedMotion'>>) { state('preference'); setError(''); try {
        await savePreferences(datasetId, changes);
        setMessage(t("偏好已保存。"));
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("设置未保存。"));
    }
    finally {
        state('idle');
    } }
    async function changeHints(enabled: boolean, reset = false) { state('preference'); setError(''); try {
        await migrateFirstUseHints(datasetId);
        await updateFirstUseHints(datasetId, reset ? { enabled: true, ...Object.fromEntries(hintNames.map(name => [name, false])) } : { enabled });
        setMessage(reset ? t("首次提示已重置，再次打开对应模块时显示。") : enabled ? t("首次提示已开启。") : t("首次提示已关闭，仍可在帮助中查看说明。"));
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("首次提示设置未保存。"));
    }
    finally {
        state('idle');
    } }
    const names: Record<Page, string> = { home: t("设置"), preferences: t("偏好设置"), backup: t("备份与恢复"), restore: t("恢复备份"), help: t("帮助"), ai: t("AI 服务") };
    return <div className="settings-short">
    {page !== 'home' && <SubpageHeader title={names[page]} onBack={() => go(page === 'restore' ? 'backup' : 'home')}/>}
    {message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}
    {backupDownload?.datasetId === datasetId && <div className="settings-backup-download"><p>{t("如果没有自动下载，请点击下方链接保存备份。")}</p><a className="button" href={backupDownload.url} download={backupDownload.filename}>{t("保存备份 ZIP")}</a></div>}
    {page === 'home' && <AccountSettings />}
    {page === 'home' && <div className="settings-menu">{(['ai', 'preferences', 'backup', 'help'] as const).map(value => <button key={value} onClick={() => go(value)}><span><strong>{names[value]}</strong><small>{value === 'ai' ? t("查看任务分工与服务状态") : value === 'preferences' ? t("画面、动态效果与首次提示") : value === 'backup' ? t("导出你的完整记录") : t("积分规则与家具价格")}</small></span><span>→</span></button>)}</div>}
    {page === 'preferences' && <div className="module-form"><label>{t("画面质量")}<select value={preferences?.quality ?? 'auto'} disabled={busy} onChange={event => void update({ quality: event.target.value as PreferenceRecord['quality'] })}><option value="auto">{t("自动")}</option><option value="high">{t("精细")}</option><option value="standard">{t("流畅")}</option></select></label><label>{t("减少动态效果")}<select value={preferences?.reducedMotion === undefined ? 'system' : preferences.reducedMotion ? 'yes' : 'no'} disabled={busy} onChange={event => void update({ reducedMotion: event.target.value === 'system' ? undefined : event.target.value === 'yes' })}><option value="system">{t("跟随系统")}</option><option value="yes">{t("开启")}</option><option value="no">{t("关闭")}</option></select></label><label>{t("首次提示")}<select value={hints.enabled ? 'on' : 'off'} disabled={busy || !hints.ready} onChange={event => void changeHints(event.target.value === 'on')}><option value="on">{t("开启")}</option><option value="off">{t("关闭")}</option></select></label><button className="button" disabled={busy || !hints.ready} onClick={() => void changeHints(true, true)}>{t("重新显示首次提示")}</button><p className="module-hint">{t("重新显示会恢复积分、家具价格和 AI 提示。偏好立即保存，并随备份恢复。")}</p>{hints.error && <p className="space-error" role="alert">{hints.error}</p>}</div>}
    {page === 'backup' && <><p>{storage === 'local' ? a('localBackupDescription') : t("记录会自动保存。登录后通过账户同步；备份包含章节、正式记录、房间、图片、零钱和未提交草稿。")}</p><div className="settings-menu"><button disabled={busy} onClick={() => void exportFile()}><span><strong>{operation === 'export' ? t("正在打包…") : t("下载备份 ZIP")}</strong><small>{t("生成一份完整备份")}</small></span><span>↓</span></button><button disabled={busy} onClick={() => go('restore')}><span><strong>{t("恢复备份")}</strong><small>{t("先检查内容，再确认替换")}</small></span><span>→</span></button></div></>}
    {page === 'restore' && <><label className="settings-file">{operation === 'inspect' ? t("正在检查备份…") : t("选择备份 ZIP")}<input type="file" accept=".zip,application/zip" disabled={busy} onChange={event => { void chooseFile(event.target.files?.[0]); event.target.value = ''; }}/></label>{preview && <div className="restore-preview"><h3>{t("备份检查通过")}</h3><dl className="simple-facts"><div><dt>{t("备份时间")}</dt><dd>{new Date(preview.manifest.exportedAt).toLocaleString(localeTag())}</dd></div><div><dt>{t("章节 / 图片")}</dt><dd>{t("{p0} 章 / {p1} 张", { p0: preview.data.chapters.length, p1: preview.manifest.imageCount })}</dd></div><div><dt>{t("可用 / 累计积分")}</dt><dd>{preview.data.wallets[0].spendable} / {preview.data.wallets[0].lifetimeGrowth}</dd></div><div><dt>{t("零钱账目")}</dt><dd>{t("{p0} 笔", { p0: preview.data.pocketEntries?.length ?? 0 })}</dd></div><div><dt>{t("未提交草稿")}</dt><dd>{t("{p0} 份", { p0: preview.data.drafts.length })}</dd></div></dl><p>{t("将用这份备份替换当前全部记录。")}</p>{previewRevision !== revision && <p className="space-error">{t("当前记录已有变化，请重新选择备份核对内容。")}</p>}<div className="module-actions"><button className="button" disabled={busy} onClick={() => void exportFile()}>{operation === 'export' ? t("正在打包…") : t("先备份当前记录")}</button><button className="button button--primary" disabled={busy || previewRevision !== revision} onClick={() => void restore()}>{operation === 'restore' ? t("正在恢复…") : t("确认替换并恢复")}</button></div></div>}</>}
    {page === 'ai' && <AISettings />}
    {page === 'help' && <><details className="settings-help-row"><summary>{t("积分怎么算")}</summary><p>{t(pointsHelp)}</p></details><details className="settings-help-row"><summary>{t("家具价格")}</summary><p>{t(pricesHelp)}</p></details></>}
  </div>;
}
