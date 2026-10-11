import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../../account/AccountProvider';
import { accountJSON } from '../../account/http';
import { localeTag, t, translateError } from '../../i18n';
import './ai-settings.css';

interface AIStatus {
  configured: boolean;
  models: { goal: string; room: string; future: string; image: string; imageQuality: string };
  textModels?: { id: string; label: string; available: boolean | null }[];
  imageModels?: { id: string; label: string; available: boolean | null }[];
  checkedAt?: string;
  error?: string;
}

export function AISettings() {
  const { configured: accountConfigured, user, signOut } = useAccount();
  const needsLogin = accountConfigured && !user;
  const [status, setStatus] = useState<AIStatus>();
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const requestVersion = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; requestVersion.current++; }; }, []);
  async function loadStatus() {
    const version = ++requestVersion.current;
    setLoading(true); setError('');
    try {
      const response = await accountJSON<AIStatus>('/api/ai/status');
      if (mounted.current && version === requestVersion.current) setStatus(response);
    } catch (cause) {
      if (mounted.current && version === requestVersion.current) setError(cause instanceof Error ? cause.message : '暂时无法读取 AI 状态。');
    } finally { if (mounted.current && version === requestVersion.current) setLoading(false); }
  }
  useEffect(() => { if (!needsLogin) void loadStatus(); }, [needsLogin]);
  async function openLogin() {
    try { await signOut(); } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : '暂时无法打开登录页面。'); }
  }
  const quality = status?.models.imageQuality;
  const qualityLabel = quality === 'high' ? t('高质量') : quality === 'medium' ? t('标准质量') : quality === 'low' ? t('基础质量') : quality ?? '—';
  const unavailable = [...(status?.textModels ?? []), ...(status?.imageModels ?? [])].filter(model => model.available === false);
  return <section className="ai-settings" aria-label={t('AI 服务')}>
    {needsLogin && <div className="ai-settings__login"><p>{t('登录 Google 账户后即可使用 AI，本地草稿会保留。')}</p><button className="button" onClick={() => void openLogin()}>{t('前往登录')}</button></div>}
    <p>{t('模型按任务自动分工，无需手动选择。')}</p>
    <div className="ai-settings__connection">
      <p role="status">{loading ? t('正在读取状态…') : needsLogin ? t('登录后可读取 AI 服务状态。') : !status ? t('暂时无法读取 AI 状态。') : !status.configured ? t('AI 暂未配置，仍可以布置房间和记账。') : status.checkedAt && !status.error ? t('已读取模型目录；实际可用性以任务调用结果为准。') : t('已配置 AI，模型权限尚未确认。')}</p>
      {status?.error && <p className="space-error" role="alert">{translateError(status.error)}</p>}
      {unavailable.length > 0 && <p className="space-error">{t('当前项目无法访问：{p0}', { p0: unavailable.map(model => model.id).join(', ') })}</p>}
      <button className="button" disabled={loading || needsLogin} onClick={() => void loadStatus()}>{t('重新检查')}</button>
      <p className="ai-settings__hint">{t('这里只读取服务状态和模型目录，不发送生成请求。')}</p>
      {status?.checkedAt && <small>{t('检查时间：{p0}', { p0: new Date(status.checkedAt).toLocaleString(localeTag()) })}</small>}
    </div>
    <dl className="ai-settings__routing">
      <div><dt>{t('愿景与行动分析')}</dt><dd>{status?.models.goal ?? '—'}</dd></div>
      <div><dt>{t('房间理解')}</dt><dd>{status?.models.room ?? '—'}</dd></div>
      <div><dt>{t('布局核对')}</dt><dd>{status?.models.future ?? '—'}</dd></div>
      <div><dt>{t('房屋图片渲染')}</dt><dd>{status?.models.image ?? '—'}</dd></div>
      <div><dt>{t('图片质量')}</dt><dd>{qualityLabel}</dd></div>
    </dl>
    {error && <p className="space-error" role="alert">{translateError(error)}</p>}
  </section>;
}

/** Read the service default without making a billable request or changing a preference. */
export function VisionModelHint({ disabled = false }: { disabled?: boolean }) {
  const [serviceDefault, setServiceDefault] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void accountJSON<{ models: { goal: string } }>('/api/health').then(value => { if (active) setServiceDefault(value.models.goal); }).catch(() => { if (active) setServiceDefault(null); });
    return () => { active = false; };
  }, []);
  const selected = serviceDefault;
  return <div className="vision-ai-model"><span>{selected ? t('分析模型：{p0}', { p0: selected }) : selected === null ? t('分析模型由服务自动配置。') : t('正在读取分析模型…')}</span><button className="vision-text-button" disabled={disabled} onClick={() => { location.hash = '#/settings?page=ai'; }}>{t('AI 服务')}</button></div>;
}
