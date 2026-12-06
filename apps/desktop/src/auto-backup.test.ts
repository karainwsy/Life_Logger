import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivitySettings, LogEntry } from '@life-logger/domain';
import { parseBackup } from '@life-logger/sync';
import { checkAutoBackup } from '../electron/auto-backup';
import { DEFAULT_SETTINGS } from '../electron/activity-manager';

const first = new Date('2026-01-01T01:00:00.000Z');
const logs: LogEntry[] = [{ id: 17, createdAt: first.toISOString(), content: '# 回顾', sourceType: 'activity_summary' }];
let dir: string;
let settings: ActivitySettings;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'life-logger-auto-test-'));
  settings = { ...DEFAULT_SETTINGS, autoBackupEnabled: true, autoBackupDir: dir, autoBackupKeepCount: 2 };
});
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe('scheduled local backups', () => {
  it('skips disabled and not-yet-due backups without reading the database', async () => {
    const read = vi.fn(() => logs);
    await checkAutoBackup({ ...settings, autoBackupEnabled: false }, read, first);
    const weekly = { ...settings, autoBackupIntervalDays: 7, lastAutoBackupAt: first.toISOString() };
    const due = first.getTime() + 7 * 86_400_000;
    await checkAutoBackup(weekly, read, new Date(due - 1));
    expect(read).not.toHaveBeenCalled();
    expect(await fs.readdir(dir)).toEqual([]);
    expect(await checkAutoBackup(weekly, read, new Date(due))).toMatchObject({ lastAutoBackupAt: new Date(due).toISOString(), autoBackupError: '' });
    expect(read).toHaveBeenCalledOnce();
  });

  it('round-trips snapshots, rotates oldest first, and preserves other files and directories', async () => {
    const manual = ['life-logger-2026-01-01.json', 'life-logger-auto-notes.json', 'notes.txt'];
    for (const name of manual) await fs.writeFile(path.join(dir, name), '保留');
    const folder = 'life-logger-auto-2020-01-01T00-00-00.000Z.json';
    await fs.mkdir(path.join(dir, folder));
    for (let i = 0; i < 3; i++) {
      const date = new Date(first.getTime() + i * 86_400_000);
      const status = await checkAutoBackup(settings, () => logs, date);
      expect(status).toEqual({ lastAutoBackupAt: date.toISOString(), autoBackupError: '' });
      Object.assign(settings, status);
    }
    const latest = ['life-logger-auto-2026-01-02T01-00-00.000Z.json', 'life-logger-auto-2026-01-03T01-00-00.000Z.json'];
    expect((await fs.readdir(dir)).sort()).toEqual([...manual, folder, ...latest].sort());
    for (const filename of latest) {
      expect(parseBackup(await fs.readFile(path.join(dir, filename), 'utf8')).logs).toEqual([
        { createdAt: first.toISOString(), content: '# 回顾', sourceType: 'activity_summary' }
      ]);
    }
  });

  it('retains the last success and retries when an unavailable directory returns', async () => {
    const previous = '2025-12-01T05:00:00.000Z';
    const moved = { ...settings, lastAutoBackupAt: previous, autoBackupDir: path.join(dir, '同步目录') };
    const read = vi.fn(() => logs);
    const failure = await checkAutoBackup(moved, read, first);
    expect(failure).toMatchObject({ lastAutoBackupAt: previous, autoBackupError: expect.stringContaining('自动备份失败') });
    expect(read).not.toHaveBeenCalled();
    await fs.mkdir(moved.autoBackupDir);
    expect(await checkAutoBackup({ ...moved, ...failure }, read, first)).toMatchObject({ lastAutoBackupAt: first.toISOString(), autoBackupError: '' });
  });
});
