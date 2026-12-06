import { describe, expect, it } from 'vitest';
import type { ActivityClue, ProjectRule } from '@life-logger/domain';
import { buildDailyReview, composeDailyReview, dateKeyRange, getProjectSuggestion } from '@life-logger/shared';

const day = '2026-10-13';
const at = (hour: number, minute = 0) => { const date = new Date(dateKeyRange(day).start); date.setHours(hour, minute, 0, 0); return date.toISOString(); };
const clue = (overrides: Partial<ActivityClue> = {}): ActivityClue => ({ id: 1, kind: 'window', title: 'Life Logger — Code', processName: 'Code.exe', url: '', browser: '', profile: '', startedAt: at(9), endedAt: at(9, 10), durationSeconds: 600, label: '', note: '', dismissed: false, savedLogId: null, ...overrides });
const rule = (overrides: Partial<ProjectRule> = {}): ProjectRule => ({ id: 1, project: 'Life Logger', field: 'title', value: 'life logger', automatic: false, ...overrides });

describe('local project suggestions', () => {
  it('matches a title substring without case sensitivity and rejects empty or unrelated rules', () => {
    expect(getProjectSuggestion(clue(), [rule({ value: '  LOGGER  ' })])).toMatchObject({ project: 'Life Logger', automatic: false });
    expect(getProjectSuggestion(clue(), [rule({ value: '   ' }), rule({ value: 'missing' }), rule({ project: ' ' })])).toBeNull();
    expect(getProjectSuggestion(clue(), [])).toBeNull();
  });

  it('normalizes application case and exe suffix but requires the entire application name', () => {
    expect(getProjectSuggestion(clue(), [rule({ field: 'app', value: ' CODE ' })])).toMatchObject({ project: 'Life Logger' });
    expect(getProjectSuggestion(clue({ processName: 'code' }), [rule({ field: 'app', value: 'Code.EXE' })])).toMatchObject({ project: 'Life Logger' });
    expect(getProjectSuggestion(clue({ processName: 'CodeInsiders.exe' }), [rule({ field: 'app', value: 'Code' })])).toBeNull();
  });

  it('uses the browser field for browser visits rather than the foreground process field', () => {
    const visit = clue({ kind: 'browser', browser: 'Chrome', processName: 'Code.exe' });
    expect(getProjectSuggestion(visit, [rule({ field: 'app', value: 'CHROME.exe' })])).toMatchObject({ project: 'Life Logger' });
    expect(getProjectSuggestion(visit, [rule({ field: 'app', value: 'Code' })])).toBeNull();
  });

  it('matches the exact website hostname, excluding subdomains, paths, malformed URLs and window clues', () => {
    const rules = [rule({ field: 'domain', value: 'EXAMPLE.COM' })];
    expect(getProjectSuggestion(clue({ kind: 'browser', url: 'https://example.com:443/docs' }), rules)).toMatchObject({ project: 'Life Logger' });
    for (const url of ['https://docs.example.com', 'https://example.com.attacker.test', 'https://other.test/example.com', 'example.com/docs', 'not a URL']) {
      expect(getProjectSuggestion(clue({ kind: 'browser', url }), rules), url).toBeNull();
    }
    expect(getProjectSuggestion(clue({ url: 'https://example.com' }), rules)).toBeNull();
  });

  it('does not suggest another project for an already assigned clue', () => {
    expect(getProjectSuggestion(clue({ project: '用户指定项目' }), [rule({ automatic: true })])).toBeNull();
  });

  it('accepts several matching rules for one project and rejects cross-project conflicts regardless of order', () => {
    const rules = [rule(), rule({ id: 2, field: 'app', value: 'code', automatic: true })];
    expect(getProjectSuggestion(clue(), rules)).toMatchObject({ project: 'Life Logger', automatic: true });
    const conflicting = [...rules, rule({ id: 3, project: '另一个项目' })];
    expect(getProjectSuggestion(clue(), conflicting)).toBeNull();
    expect(getProjectSuggestion(clue(), [...conflicting].reverse())).toBeNull();
  });

  it('enables automatic assignment only when a matching rule enables it', () => {
    const unrelatedAutomatic = rule({ id: 2, value: 'unrelated', automatic: true });
    expect(getProjectSuggestion(clue(), [unrelatedAutomatic])).toBeNull();
    expect(getProjectSuggestion(clue(), [rule(), unrelatedAutomatic])).toMatchObject({ project: 'Life Logger', automatic: false });
    expect(getProjectSuggestion(clue(), [rule({ automatic: true }), rule({ id: 3, project: '其他项目', value: 'unrelated' })])).toMatchObject({ project: 'Life Logger', automatic: true });
  });
});

describe('project-aware daily review', () => {
  it('keeps identical titles in different projects separate and preserves the legacy key for unassigned clues', () => {
    const review = buildDailyReview(day, [clue(), clue({ id: 2, project: '' }), clue({ id: 3, project: 'Life Logger' }), clue({ id: 4, project: '论文' })]);
    expect(review.groups).toHaveLength(3);
    const unassigned = review.groups.find(group => !group.project)!;
    expect(unassigned.count).toBe(2);
    expect(unassigned.key).toBe(JSON.stringify(['window', 'Code.exe', '', 'Life Logger — Code', '']));
    expect(new Set(review.groups.map(group => group.key)).size).toBe(3);
    expect(review.groups.find(group => group.project === 'Life Logger')?.count).toBe(1);
    expect(review.groups.find(group => group.project === '论文')?.count).toBe(1);
  });

  it('renders selected evidence under project headings and retains project context in each fragment', () => {
    const review = buildDailyReview(day, [clue({ project: 'Life Logger', note: '调整归类入口' }),
      clue({ id: 2, kind: 'browser', browser: 'Chrome', title: '归类文档', url: 'https://example.com/docs', project: 'Life Logger', startedAt: at(10), endedAt: at(10), durationSeconds: 0 }),
      clue({ id: 3, title: '其他窗口', startedAt: at(11), endedAt: at(11, 10) }),
      clue({ id: 4, title: '不选的项目线索', project: '论文' })]);
    const selected = review.groups.filter(group => group.project !== '论文').map(group => group.key);
    const content = composeDailyReview(review, selected);
    expect(content.match(/^## 项目：Life Logger$/gm)).toHaveLength(1);
    expect(content).toContain('## 未归类');
    expect(content).not.toContain('论文');
    expect(content).not.toContain('不选的项目线索');
    expect(content).toContain('我的备注：调整归类入口');
    expect(content).toContain('网址：https://example.com/docs');
    const fragments = content.split(/^### /m).slice(1);
    expect(fragments).toHaveLength(3);
    for (const fragment of fragments) {
      expect(fragment).toContain(fragment.includes('记录标题：其他窗口') ? '项目：未归类' : '项目：Life Logger');
    }
  });

  it('retains the complete previous Markdown format when no selected clue has a project', () => {
    const review = buildDailyReview(day, [clue({ title: '计划.docx — Word', processName: 'WINWORD', label: '整理计划', note: '调整章节顺序' }),
      clue({ id: 2, title: '未选中的项目', project: 'Life Logger' })]);
    const selected = review.groups.find(group => !group.project)!;
    expect(composeDailyReview(review, [selected.key])).toBe([
      '# 2026-10-13 · 一天回顾', '', '根据 1 条线索，整理为 1 组记录。', '',
      '> 以下是窗口采样和网页访问的整理，不能证明任务已完成。首末时间之间可能存在间隔；网页访问不代表阅读时长。', '',
      '## 09:00–09:10 · 窗口活动', '', '记录标题：计划.docx — Word', '来源：WINWORD',
      '记录到 1 段活动，累计采样估计约 10 分钟。', '我的名称：整理计划', '我的备注：调整章节顺序', '',
      '## 我的补充', '', ''
    ].join('\n'));
  });
});
