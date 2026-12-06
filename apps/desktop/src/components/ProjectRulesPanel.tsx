import { useRef, useState } from 'react';
import type { ProjectRule } from '@life-logger/domain';
import { api, errorText, type Notify } from '../api';
import { Icon } from './Icon';

const fieldLabels = { title: '标题包含', app: '应用名称等于', domain: '网站域名等于' };

export function ProjectRulesPanel({ rules, projects, error, refresh, notify }: {
  rules: ProjectRule[]; projects: string[]; error: string; refresh: () => void; notify: Notify;
}) {
  const [project, setProject] = useState('');
  const [field, setField] = useState<ProjectRule['field']>('title');
  const [value, setValue] = useState(''); const [automatic, setAutomatic] = useState(false);
  const [busy, setBusy] = useState(false); const pending = useRef(false);
  const [actionError, setActionError] = useState('');
  const save = async () => {
    if (pending.current) return;
    if (!project.trim() || !value.trim() || project.trim().length > 80 || value.trim().length > 200) {
      setActionError('请输入项目名称（最多 80 字）和匹配内容（最多 200 字）。'); return;
    }
    pending.current = true; setBusy(true); setActionError('');
    try {
      await api.saveProjectRule({ project: project.trim(), field, value: value.trim(), automatic });
      setValue(''); refresh(); notify('规则已保存，已有线索会显示归类建议');
    } catch (failure) { setActionError(errorText(failure)); }
    finally { pending.current = false; setBusy(false); }
  };
  const remove = async (id: ProjectRule['id']) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setActionError('');
    try { await api.deleteProjectRule({ id }); refresh(); notify('规则已删除，已有项目归类会保留'); }
    catch (failure) { setActionError(errorText(failure)); }
    finally { pending.current = false; setBusy(false); }
  };
  return <section className="surface project-rules">
    <details>
      <summary><span><span className="eyebrow">LOCAL ORGANIZATION</span><strong>项目归类规则</strong></span><span className="project-rule-count">{rules.length} 条</span><Icon name="chevronDown" size={16} /></summary>
      <p className="project-rules-intro">把同一件事的网页和窗口放在一起。规则保存在本机，已有线索先显示建议。</p>
      <form className="project-rule-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>项目名称<input aria-label="规则项目名称" list="rule-project-names" maxLength={80} value={project} disabled={busy} placeholder="例如：Life Logger 开发" onChange={event => setProject(event.target.value)} /></label>
        <datalist id="rule-project-names">{projects.map(name => <option key={name} value={name} />)}</datalist>
        <label>匹配方式<select aria-label="项目规则匹配方式" value={field} disabled={busy} onChange={event => setField(event.target.value as ProjectRule['field'])}>{Object.entries(fieldLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>匹配内容<input aria-label="项目规则匹配内容" maxLength={200} value={value} disabled={busy} placeholder={field === 'title' ? '例如：Life_Logger' : field === 'app' ? '例如：Code.exe' : '例如：github.com'} onChange={event => setValue(event.target.value)} /></label>
        <label className="project-rule-auto"><input type="checkbox" checked={automatic} disabled={busy} onChange={event => setAutomatic(event.target.checked)} />匹配的新线索自动归类</label>
        <small>只影响此后采集的新线索；已有项目保持不变。命中多个项目时留待手动归类。</small>
        <button className="primary-button" type="submit" disabled={busy || !project.trim() || !value.trim()}><Icon name="plus" size={16} />{busy ? '处理中…' : '保存归类规则'}</button>
      </form>
      {actionError && <p className="notice warning" role="alert">{actionError}</p>}
      <div className="project-rule-list" aria-label="已保存的项目规则">
        {rules.length ? rules.map(rule => <div className="project-rule-item" key={rule.id}><div><strong>{rule.project}</strong><span>{fieldLabels[rule.field]}「{rule.value}」</span><small className={`rule-mode${rule.automatic ? ' automatic' : ''}`}>{rule.automatic ? '新线索自动归类' : '仅推荐，手动确认'}</small></div><button className="text-button" aria-label={`删除规则：${rule.project} ${rule.value}`} disabled={busy} onClick={() => void remove(rule.id)}>删除</button></div>) : <p>还没有规则。先批量归类，再添加常用的标题或网站关键词。</p>}
      </div>
    </details>
    {error && <p className="notice warning" role="alert">项目与规则读取失败：{error}<button className="text-button" onClick={refresh}>重试</button></p>}
  </section>;
}
