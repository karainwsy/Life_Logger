import { gt, valid } from 'semver';
import { localDateKey } from '@life-logger/shared';
import { sourceLabels, type ActivitySettings, type AiSettings, type ClueAutomationStatus, type LogEntry, type UpdateCheckResult } from '@life-logger/domain';

const repositoryPath = '/karainwsy/Life_Logger';
export function repositoryUrl(value: unknown): string {
  if (typeof value === 'string' && URL.canParse(value)) {
    const url = new URL(value);
    if (url.origin === 'https://github.com' && !url.username && !url.password &&
        (url.pathname === repositoryPath || url.pathname.startsWith(repositoryPath + '/')) &&
        !/%(?:2e|2f|5c|25)/i.test(url.pathname)) return url.href;
  }
  throw new Error('仅可打开 Life Logger 官方 GitHub 仓库链接');
}

export async function checkRelease(currentVersion: string, fetchRelease: (url: string, init: RequestInit) => Promise<Response>): Promise<UpdateCheckResult> {
  const failure = (message: string) => ({ currentVersion, latestVersion: null, hasUpdate: false, releaseUrl: null, message });
  try {
    const response = await fetchRelease('https://api.github.com/repos' + repositoryPath + '/releases/latest', {
      signal: AbortSignal.timeout(8000), credentials: 'omit', redirect: 'error',
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (response.status === 404) return failure('暂未找到公开发布的版本。');
    if (!response.ok) return failure('GitHub 暂时无法提供版本信息，请稍后重试。');
    const release = await response.json();
    const tag = release?.tag_name;
    const latestVersion = typeof tag === 'string' && valid(tag);
    if (!latestVersion || !valid(currentVersion)) return failure('无法识别发布版本号。');
    const releaseUrl = repositoryUrl('https://github.com' + repositoryPath + '/releases/tag/' + encodeURIComponent(tag));
    return { currentVersion, latestVersion, hasUpdate: gt(latestVersion, currentVersion), releaseUrl };
  } catch {
    return failure('检查更新失败，请检查网络连接后重试。');
  }
}

function localTime(date: Date) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}
export function formatLogsMarkdown(logs: LogEntry[], exportedAt: Date): string {
  const lines = ['# Life Logger 日志', '', `导出时间：${localDateKey(exportedAt)} ${localTime(exportedAt)}（本地时间）`, '', `总条数：${logs.length}`];
  const ordered = logs.map(log => ({ log, date: new Date(log.createdAt) })).sort((a, b) => +a.date - +b.date || a.log.id - b.log.id);
  let previousDay = '';
  for (const { log, date } of ordered) {
    const day = localDateKey(date);
    if (day !== previousDay) { lines.push('', '## ' + day); previousDay = day; }
    lines.push('', `### ${localTime(date)} · ${sourceLabels[log.sourceType]}`, '', log.content);
  }
  return lines.join('\n') + '\n';
}

// Exception text can contain a URL, a filename, or content from a service.
function errorCategory(error: string | null | undefined) {
  if (!error) return null;
  if (/EACCES|EPERM|权限/i.test(error)) return '权限不足';
  if (/ENOSPC/i.test(error)) return '磁盘空间不足';
  if (/ENOENT|目录不可用/i.test(error)) return '文件或目录不可用';
  if (/SQLITE_BUSY|EBUSY/i.test(error)) return '文件正被占用';
  if (/超时|ETIMEDOUT/i.test(error)) return '操作超时';
  return '操作失败';
}
export function buildDiagnostics(input: {
  appVersion: string; platform: string; osRelease: string; arch: string; pro: boolean;
  settings: ActivitySettings; ai: AiSettings; sync: ClueAutomationStatus; modelReady: boolean;
  counts: { logs: number; clues: number };
}) {
  const { settings, ai, sync } = input;
  return {
    appVersion: input.appVersion, system: { platform: input.platform, release: input.osRelease, arch: input.arch },
    pro: input.pro,
    capture: { enabled: !!settings.enabled, windowTitles: !!settings.captureWindowTitles, browser: !!settings.autoBrowserClues, screenOcr: !!settings.screenOcr },
    ai: { configured: !!ai.hasKey, nightly: input.pro && !!ai.nightly, includeScreenText: !!ai.includeScreenText },
    autoBackupEnabled: !!settings.autoBackupEnabled, whisperModelReady: input.modelReady,
    counts: { logs: input.counts.logs, clues: input.counts.clues },
    recentErrors: { sync: errorCategory(sync.error), syncWarningCount: sync.warnings.length,
      nightlyReview: errorCategory(sync.reviewError), autoBackup: errorCategory(settings.autoBackupError) }
  };
}
