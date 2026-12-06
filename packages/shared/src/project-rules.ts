import type { ActivityClue, ProjectRule } from '@life-logger/domain';

type ProjectClue = Pick<ActivityClue, 'title' | 'kind' | 'processName' | 'browser' | 'url' | 'project'>;
const appName = (value: string) => value.trim().toLowerCase().replace(/\.exe$/, '');

/** Conflicting project rules need a human choice; rule order never decides the project. */
export function getProjectSuggestion(clue: ProjectClue, rules: ProjectRule[]): { project: string; reason: string; automatic: boolean } | null {
  if (clue.project?.trim()) return null;
  const matches = rules.filter(rule => {
    const value = rule.value.trim().toLowerCase();
    if (!value || !rule.project.trim()) return false;
    if (rule.field === 'title') return clue.title.toLowerCase().includes(value);
    if (rule.field === 'app') return appName(clue.kind === 'browser' ? clue.browser : clue.processName) === appName(value);
    if (rule.field === 'domain' && clue.kind === 'browser') {
      try { return new URL(clue.url).hostname.toLowerCase() === value; } catch { return false; }
    }
    return false;
  });
  if (!matches.length || new Set(matches.map(rule => rule.project)).size !== 1) return null;
  const rule = matches.find(rule => rule.automatic) ?? matches[0];
  const label = { title: '标题包含', app: '应用为', domain: '网站域名为' }[rule.field];
  return { project: rule.project, reason: `${label}「${rule.value}」`, automatic: rule.automatic };
}
