import { useEffect, useState } from 'react';
import type { AiSettings } from '@life-logger/domain';
import { api, errorText } from '../api';
import { Icon } from './Icon';
import { useLicense } from './LicensePanel';

export function AiSettingsPanel() {
  const { pro, unlock } = useLicense();
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [draft, setDraft] = useState<AiSettings | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const load = (settings: AiSettings) => { setSaved(settings); setDraft(settings); setKey(''); };
  useEffect(() => {
    let active = true;
    void api.getAiSettings().then(settings => { if (active) load(settings); })
      .catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, []);
  const changed = !!draft && (key.length > 0 || saved?.baseUrl !== draft.baseUrl || saved?.model !== draft.model || saved?.nightly !== draft.nightly || saved?.includeScreenText !== draft.includeScreenText);
  async function act(action: 'save' | 'test' | 'remove') {
    if (busy) return;
    setBusy(action); setError(''); setMessage('');
    try {
      if (action === 'save' && draft) {
        load(await api.saveAiSettings({ baseUrl: draft.baseUrl, model: draft.model, nightly: draft.nightly, includeScreenText: draft.includeScreenText === true, apiKey: key || undefined }));
        setMessage('AI 设置已保存');
      }
      if (action === 'test') { await api.testAiConnection(); setMessage('连接成功，模型已回复测试消息'); }
      if (action === 'remove') { load(await api.removeAiKey()); setMessage('已移除密钥并关闭 AI 自动整理'); }
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(''); }
  }
  return <section className="surface settings-section" aria-label="AI 日志设置">
    <div className="section-heading"><h2><Icon name="sparkles" />AI 日志</h2>{draft && <span className={`subtle-badge${draft.hasKey ? ' configured' : ''}`}>{draft.hasKey ? '已保存密钥' : '未配置密钥'}</span>}</div>
    {draft ? <fieldset disabled={Boolean(busy)}>
      <label className="stacked-label">API 基础地址<input type="url" value={draft.baseUrl} onChange={e => setDraft({ ...draft, baseUrl: e.target.value })} />
        <small>填写服务商提供的 Chat Completions 兼容地址，通常以 /v1 结尾。</small></label>
      <label className="stacked-label">模型名称<input maxLength={200} value={draft.model} placeholder="填写服务商提供的模型 ID" onChange={e => setDraft({ ...draft, model: e.target.value })} /></label>
      <label className="stacked-label">API Key<input type="password" autoComplete="off" spellCheck={false} maxLength={4096} value={key}
        placeholder={draft.hasKey ? '已加密保存，输入可更换' : '输入此服务的 API Key'} onChange={e => setKey(e.target.value)} /></label>
      <label className="toggle-row"><span><strong>每晚用 AI 写日志</strong>{!pro && <small className="pro-tag">Pro</small>}<small>沿用上方的总结时间，需开启至少一种采集并保存记录偏好。</small></span>
        <input type="checkbox" role="switch" checked={draft.nightly} onChange={e => { if (!pro && e.target.checked) unlock(); else setDraft({ ...draft, nightly: e.target.checked }); }} /><span className="toggle-track" aria-hidden="true" /></label>
      <label className="toggle-row"><span><strong>允许 AI 使用屏幕文字</strong><small>生成日志时把已采集的文字摘录发给上方服务。摘录可能包含文档或聊天内容，窗口图像仅用于本机识别。</small></span>
        <input type="checkbox" role="switch" checked={draft.includeScreenText === true} onChange={e => setDraft({ ...draft, includeScreenText: e.target.checked })} /><span className="toggle-track" aria-hidden="true" /></label>
      <p className="footnote">生成时会向上方服务发送活动标题、自定义名称、项目、应用、时间和次数，窗口活动还包含估计时长。最多使用 60 组片段，按服务商规则计费。</p>
      <div className="inline-actions ai-connection-actions">
        <button className="primary-button" disabled={!changed || !draft.model.trim() || (!draft.hasKey && !key.trim())} onClick={() => void act('save')}>保存 AI 设置</button>
        <button className="secondary-button" disabled={!draft.hasKey || changed} onClick={() => void act('test')}>{busy === 'test' ? '测试中…' : '测试连接'}</button>
        {draft.hasKey && <button className="text-button" onClick={() => void act('remove')}>移除密钥</button>}
      </div><small className="footnote">连接测试只发送一条固定测试消息。</small>
    </fieldset> : !error && <p className="settings-loading" role="status"><span className="spinner" />正在读取 AI 设置…</p>}
    {error && <p className="notice warning" role="alert"><Icon name="info" size={16} /><span>{error}</span></p>}
    {!draft && error && <button className="secondary-button" disabled={Boolean(busy)} onClick={() => void act('remove')}>重置 AI 配置</button>}
    {message && <p className="notice success" role="status"><Icon name="check" size={16} /><span>{message}</span></p>}
  </section>;
}
