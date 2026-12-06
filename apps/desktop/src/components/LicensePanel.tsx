import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { UpdateCheckResult } from '@life-logger/domain';
import { api, errorText, type Notify } from '../api';
import { Icon } from './Icon';

const LicenseContext = createContext({ pro: false, dataDir: '', unlock: () => {} });
export const useLicense = () => useContext(LicenseContext);

export function LicenseProvider({ children, notify }: { children: ReactNode; notify: Notify }) {
  const [status, setStatus] = useState({ pro: false, dataDir: '' });
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    void api.getLicenseStatus().then(result => { if (active) setStatus(current => ({ ...result, pro: current.pro || result.pro })); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const unlock = () => {
    setError(''); setCode('');
    if (!dialog.current?.open) dialog.current?.showModal();
  };
  async function activate() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api.activateLicense(code);
      setStatus(current => ({ ...current, pro: true }));
      setCode(''); dialog.current?.close();
      notify('Life Logger Pro 已激活，全部自动记录与 AI 功能已解锁');
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  return <LicenseContext.Provider value={{ ...status, unlock }}>
    {children}
    <dialog ref={dialog} className="license-dialog surface" aria-labelledby="unlock-title" onClose={() => setCode('')}>
      <form onSubmit={event => { event.preventDefault(); void activate(); }}>
        <h2 id="unlock-title">解锁 Pro</h2>
        <dl className="license-benefits">
          <dt>Free</dt><dd>手动与语音记录、日历和搜索、日志备份和 Markdown 导出。</dd>
          <dt>Pro</dt><dd>包含 Free 权益，增加窗口与网页自动记录、屏幕文字识别和每晚 AI 日志。</dd>
        </dl>
        <label className="stacked-label">离线激活码<input autoFocus autoComplete="off" spellCheck={false} maxLength={160} placeholder="LLPRO-…" value={code} onChange={event => setCode(event.target.value)} /></label>
        <button type="button" className="text-button purchase-help" onClick={() => void api.openExternal('https://github.com/karainwsy/Life_Logger#免费版与-pro').catch(failure => setError(errorText(failure)))}>购码与激活帮助<Icon name="arrow" size={14} /></button>
        {error && <p className="notice warning" role="alert">{error}</p>}
        <div className="inline-actions"><button className="primary-button" disabled={busy || !code.trim()}>{busy ? '验证中…' : '激活 Pro'}</button>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => dialog.current?.close()}>取消</button></div>
      </form>
    </dialog>
  </LicenseContext.Provider>;
}

export function LicensePanel({ notify }: { notify: Notify }) {
  const { pro, unlock, dataDir } = useLicense();
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null);
  const [busy, setBusy] = useState<'diagnostics' | 'update' | null>(null);
  async function support(action: 'diagnostics' | 'update') {
    setBusy(action);
    try {
      if (action === 'update') {
        setUpdate(null);
        setUpdate(await api.checkUpdate());
      } else {
        const report = await api.exportDiagnostics();
        if (report) notify('诊断报告已导出至 ' + report.filePath);
      }
    } catch (error) { notify(errorText(error), 'error'); }
    finally { setBusy(null); }
  }
  return <section className="surface settings-section" aria-label="版本与激活">
    <div className="section-heading"><h2><Icon name="book" />版本与激活</h2><span className={`subtle-badge${pro ? ' configured' : ''}`}>{pro ? 'Pro · 已激活' : 'Free'}</span></div>
    <div className="inline-actions license-actions">
      {!pro && <button className="secondary-button" onClick={unlock}>输入激活码</button>}
      <button className="text-button" disabled={!!busy} onClick={() => void support('update')}>{busy === 'update' ? '正在检查…' : '检查更新'}</button>
    </div>
    {update && <div className="inline-actions" role="status"><span className="footnote">{update.message || (update.hasUpdate ? `发现新版本 v${update.latestVersion}` : `当前已是最新版本（v${update.currentVersion}）`)}</span>
      {update.hasUpdate && update.releaseUrl && <button className="text-button" onClick={() => void api.openExternal(update.releaseUrl!).catch(error => notify(errorText(error), 'error'))}>前往下载</button>}
    </div>}
    {dataDir && <p className="footnote license-path">本机数据目录 · {dataDir}</p>}
    <div className="inline-actions license-actions">
      <button className="secondary-button" onClick={() => void api.openDataDir().catch(error => notify(errorText(error), 'error'))}>打开数据目录</button>
      <button className="secondary-button" disabled={!!busy} onClick={() => void support('diagnostics')}>导出诊断报告</button>
    </div><p className="footnote">诊断报告仅包含版本、功能状态、记录数量与错误类别。</p>
  </section>;
}
