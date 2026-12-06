import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ActivitySettings, LogEntry } from '@life-logger/domain';
import { serializeBackup } from '@life-logger/sync';

const snapshotName = /^life-logger-auto-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.json$/;

export async function checkAutoBackup(settings: ActivitySettings, getLogs: () => LogEntry[], now = new Date()) {
  if (!settings.autoBackupEnabled) return;
  const last = Date.parse(settings.lastAutoBackupAt ?? '');
  const elapsed = now.getTime() - last;
  if (elapsed >= 0 && elapsed < (settings.autoBackupIntervalDays ?? 1) * 86_400_000) return;

  const dir = settings.autoBackupDir;
  const timestamp = now.toISOString();
  const filename = 'life-logger-auto-' + timestamp.replace(/:/g, '-') + '.json';
  try {
    if (!dir || !(await fs.stat(dir)).isDirectory()) throw new Error('备份目录不可用');
    const content = serializeBackup(getLogs());
    if (Buffer.byteLength(content) > 50 * 1024 * 1024) throw new Error('日志超过可恢复备份的 50 MB 上限');
    const temporary = path.join(dir, filename + '.' + randomUUID() + '.tmp');
    try {
      await fs.writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
      await fs.rename(temporary, path.join(dir, filename));
    } finally { await fs.rm(temporary, { force: true }); }
  } catch (error) {
    return { lastAutoBackupAt: settings.lastAutoBackupAt, autoBackupError: '自动备份失败，请检查目录和可用空间。' + (error instanceof Error ? error.message : '') };
  }

  try {
    const files = await fs.readdir(dir, { withFileTypes: true });
    const previous = files.filter(file => file.isFile() && file.name !== filename && snapshotName.test(file.name))
      .map(file => file.name).sort().reverse();
    for (const old of previous.slice(Math.max(1, settings.autoBackupKeepCount ?? 10) - 1)) {
      await fs.unlink(path.join(dir, old));
    }
    return { lastAutoBackupAt: timestamp, autoBackupError: '' };
  } catch {
    return { lastAutoBackupAt: timestamp, autoBackupError: '快照已保存，部分旧快照未能清理。请检查目录权限。' };
  }
}
