import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createLogRepository } from '@life-logger/storage';
import { dateKeyRange } from '@life-logger/shared';
import type { AssignClueProjectInput, SaveProjectRuleInput } from '@life-logger/domain';

export function testProjectStorage(folder: string, date: string) {
  const filename = path.join(folder, 'project-storage-test.db');
  const range = dateKeyRange(date);
  const at = new Date(Date.parse(range.start) + 3_600_000).toISOString();
  const legacy = new Database(filename);
  legacy.exec(`CREATE TABLE activity_clues (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL, title TEXT NOT NULL, process_name TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', browser TEXT NOT NULL DEFAULT '', profile TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL, ended_at TEXT NOT NULL, duration_seconds INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', dismissed INTEGER NOT NULL DEFAULT 0,
    saved_log_id INTEGER
  )`);
  legacy.prepare("INSERT INTO activity_clues (source_key, kind, title, started_at, ended_at, note) VALUES (?, 'browser', ?, ?, ?, ?)")
    .run('browser:legacy', '旧版项目记录', at, at, '旧备注');
  legacy.close();
  let repo = createLogRepository(filename);
  const oldClue = repo.searchClues({ date }).clues[0];
  assert.equal(oldClue.project, '', 'schema migration adds an empty project without changing existing data');
  assert.equal(oldClue.note, '旧备注');
  assert.deepEqual(repo.listProjectRules(), []);
  assert.deepEqual(repo.listClueProjects(), []);
  const visit = (key: string, title = 'Life Logger 设计') => ({ key, title, url: 'https://example.com/design', browser: 'Chrome', profile: 'Default', visitedAt: at });
  const find = (title: string) => repo.searchClues({ date, query: title }).clues[0];
  repo.importBrowserVisits([visit('historical')]);
  const historical = find('Life Logger');
  const rule = repo.saveProjectRule({ project: '  Life Logger  ', field: 'title', value: ' Life Logger ', automatic: false });
  assert.equal(rule.project, 'Life Logger'); assert.equal(rule.value, 'Life Logger'); assert.equal(rule.automatic, false);
  assert.equal(find('Life Logger').project, '', 'saving a rule never backfills existing records');
  repo.importBrowserVisits([visit('suggestion-only', 'Life Logger 建议')]);
  assert.equal(find('建议').project, '', 'suggestion-only rules do not assign automatically');
  const updated = repo.saveProjectRule({ project: 'Life Logger', field: 'title', value: 'life logger', automatic: true });
  assert.equal(updated.id, rule.id, 'same rule updates its automatic setting without duplicating it');
  assert.equal(repo.listProjectRules().length, 1);
  const window = repo.openActivitySession({ processName: 'Code', windowTitle: 'Life Logger 开发', startedAt: at });
  const windowClue = find('开发');
  assert.equal(windowClue.project, 'Life Logger');
  repo.assignClueProject({ ids: [windowClue.id], project: '手工项目' });
  repo.closeActivitySession({ id: window.id, endedAt: new Date(Date.parse(at) + 60_000).toISOString(), durationSeconds: 60 });
  assert.equal(find('开发').project, '手工项目', 'session updates keep manual project changes');
  repo.assignClueProject({ ids: [windowClue.id], project: '' });
  repo.closeActivitySession({ id: window.id, endedAt: new Date(Date.parse(at) + 120_000).toISOString(), durationSeconds: 120 });
  assert.equal(find('开发').project, '', 'session updates keep an intentionally cleared project');
  repo.importBrowserVisits([visit('automatic-browser', 'Life Logger 自动浏览')]);
  const autoBrowser = find('自动浏览');
  assert.equal(autoBrowser.project, 'Life Logger');
  repo.assignClueProject({ ids: [autoBrowser.id], project: '' });
  assert.equal(repo.importBrowserVisits([visit('automatic-browser', 'Life Logger 自动浏览')]), 0);
  assert.equal(find('自动浏览').project, '', 'duplicate browser imports keep an intentionally cleared project');
  const conflict = repo.saveProjectRule({ project: '另一个项目', field: 'domain', value: 'example.com', automatic: false });
  repo.importBrowserVisits([visit('conflict', 'Life Logger 冲突')]);
  assert.equal(find('冲突').project, '', 'a conflicting suggestion also prevents automatic assignment');
  assert.equal(repo.deleteProjectRule({ id: conflict.id }), true);
  assert.equal(repo.deleteProjectRule({ id: conflict.id }), false);
  repo.importBrowserVisits([visit('after-conflict', 'Life Logger 冲突解除')]);
  assert.equal(find('冲突解除').project, 'Life Logger');
  const domainRule = repo.saveProjectRule({ project: '参考资料', field: 'domain', value: 'docs.example.com', automatic: true });
  repo.importBrowserVisits([{ ...visit('domain', '站点文档'), url: 'https://docs.example.com/guide' }]);
  assert.equal(find('站点文档').project, '参考资料');
  repo.importBrowserVisits([{ ...visit('wrong-domain', '近似域名'), url: 'https://docs.example.com.evil.test/guide' }]);
  assert.equal(find('近似域名').project, '');
  const appRule = repo.saveProjectRule({ project: '编辑文档', field: 'app', value: 'WINWORD', automatic: true });
  repo.openActivitySession({ processName: 'WINWORD', windowTitle: '文档工作', startedAt: at });
  assert.equal(find('文档工作').project, '编辑文档');

  assert.equal(repo.assignClueProject({ ids: [oldClue.id, historical.id, oldClue.id], project: '  历史项目  ' }), 2);
  assert.equal(repo.searchClues({ date, project: '历史项目' }).total, 2);
  assert.equal(repo.searchClues({ date, query: '历史项目' }).total, 2, 'project names are searchable');
  assert.ok(repo.searchClues({ date, project: '' }).clues.every(clue => clue.project === ''));
  assert.equal(repo.searchClues({ date }).total, 10, 'unfiltered search includes all projects');
  assert.equal(find('旧版项目').note, '旧备注', 'assignment preserves personal annotations');
  const snapshot = repo.saveClueAsLog({ id: oldClue.id });
  assert.match(snapshot.content, /所属项目：历史项目/);
  repo.assignClueProject({ ids: [oldClue.id], project: '新项目' });
  assert.equal(repo.saveClueAsLog({ id: oldClue.id }).content, snapshot.content, 'project changes keep previously saved snapshots');
  assert.equal(find('旧版项目').savedLogId, snapshot.id);
  assert.throws(() => repo.assignClueProject({ ids: [historical.id, 999_999], project: '不应写入' }));
  assert.equal(find('Life Logger 设计').project, '历史项目', 'all ids are validated before any batch update');
  for (const input of [
    { ids: [], project: 'a' }, { ids: [0], project: 'a' }, { ids: [1.5], project: 'a' },
    { ids: ['1'], project: 'a' }, { ids: [oldClue.id], project: null },
    { ids: Array.from({ length: 201 }, () => oldClue.id), project: 'a' },
    { ids: [oldClue.id], project: 'x'.repeat(81) }, { ids: [oldClue.id], project: '跨\n行' }
  ]) assert.throws(() => repo.assignClueProject(input as AssignClueProjectInput));
  for (const input of [
    { project: '', field: 'title', value: 'a', automatic: false },
    { project: 'a', field: 'other', value: 'a', automatic: false },
    { project: 'a', field: 'title', value: ' ', automatic: false },
    { project: 'a', field: 'title', value: 'x'.repeat(201), automatic: false },
    { project: 'a', field: 'title', value: 'a', automatic: 'true' },
    { project: 'a\nb', field: 'title', value: 'a', automatic: false }
  ]) assert.throws(() => repo.saveProjectRule(input as SaveProjectRuleInput));
  assert.throws(() => repo.deleteProjectRule({ id: -1 }));
  assert.throws(() => repo.searchClues({ date, project: 'x'.repeat(81) }));
  const projects = repo.listClueProjects();
  assert.ok(projects.includes('历史项目')); assert.ok(projects.includes('Life Logger')); assert.ok(!projects.includes(''));
  assert.ok(!projects.includes('另一个项目'), 'deleting an unused rule removes its project from choices');
  repo.close();
  repo = createLogRepository(filename);
  assert.equal(repo.listProjectRules().length, 3, 'rules survive restart');
  assert.equal(repo.listProjectRules().find(item => item.id === rule.id)?.automatic, true);
  assert.equal(find('旧版项目').project, '新项目', 'assignments survive restart');
  assert.equal(find('开发').project, '', 'restart never reapplies a rule to cleared records');
  repo.pruneActivitySessions(range.end);
  assert.equal(repo.searchClues({ date }).total, 5, 'retention keeps project-assigned records as well as notes');
  assert.equal(repo.searchClues({ date, project: '历史项目' }).total, 1);
  repo.deleteProjectRule({ id: domainRule.id }); repo.deleteProjectRule({ id: appRule.id });
  assert.ok(repo.listClueProjects().includes('参考资料'), 'assigned project names remain after their rules are deleted');
  repo.close();
}
