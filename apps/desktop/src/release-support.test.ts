import { describe, expect, it, vi } from 'vitest';
import { buildDiagnostics, checkRelease, formatLogsMarkdown, repositoryUrl } from '../electron/release-support';

const repo = 'https://github.com/karainwsy/Life_Logger';
describe('official links and manual update checks', () => {
  it('opens only the repository and its descendants', () => {
    for (const url of [repo, repo + '/releases/tag/v1.2.3', repo + '#help']) expect(repositoryUrl(url)).toBe(url);
    for (const url of [null, repo + '-copy', repo + '/../../login', repo + '/%2e%2e/other', repo + '/%252e%252e/other',
      repo + '/%2f..', 'https://github.com.evil.org/karainwsy/Life_Logger', repo.replace('github.com', 'user@github.com'),
      repo.replace('github.com', 'github.com:8000'), repo.replace('github.com', 'github.com@elsewhere.org'),
      repo.replace('https:', 'http:'), 'file:///C:/Windows', 'javascript:alert(1)']) expect(() => repositoryUrl(url)).toThrow();
  });
  it.each([
    ['0.2.9', 'v0.2.10', true], ['0.2.0', '0.2.0+build.2', false], ['0.3.0', 'v0.2.9', false],
    ['1.0.0-beta.2', 'v1.0.0-beta.10', true], ['1.0.0', 'v1.0.0-rc.1', false], ['1.0.0-rc.2', 'v1.0.0', true]
  ] as const)('compares %s to %s', async (current, tag, expected) => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ tag_name: tag, html_url: 'https://example.org/untrusted' }));
    const timer = vi.spyOn(AbortSignal, 'timeout');
    try {
      expect(await checkRelease(current, fetch)).toMatchObject({ hasUpdate: expected, currentVersion: current, releaseUrl: repo + '/releases/tag/' + encodeURIComponent(tag) });
      expect(fetch).toHaveBeenCalledWith('https://api.github.com/repos/karainwsy/Life_Logger/releases/latest',
        expect.objectContaining({ credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal) }));
      expect(timer).toHaveBeenCalledWith(8000);
    } finally { timer.mockRestore(); }
  });
  it('returns a local message and no download on offline, timeout, bad tag, or HTTP errors', async () => {
    for (const fetch of [vi.fn().mockRejectedValue(new Error('offline')), vi.fn().mockRejectedValue(new DOMException('timeout', 'TimeoutError')),
      vi.fn().mockResolvedValue(Response.json({ tag_name: 'latest' })), vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
      vi.fn().mockResolvedValue(new Response(null, { status: 403 }))]) {
      expect(await checkRelease('0.2.0', fetch)).toMatchObject({ hasUpdate: false, latestVersion: null, releaseUrl: null, message: expect.stringMatching(/[\u4e00-\u9fff]/) });
    }
  });
});

it('groups all Markdown entries by local date, uses timestamp and id order, and preserves multiline content', () => {
  const earlier = new Date(2026, 3, 2, 23, 59, 59).toISOString();
  const later = new Date(2026, 3, 3, 0, 0, 1).toISOString();
  const now = new Date(2026, 4, 5, 8, 9, 10);
  const header = '# Life Logger 日志\n\n导出时间：2026-05-05 08:09:10（本地时间）\n\n总条数：';
  expect(formatLogsMarkdown([], now)).toBe(header + '0\n');
  expect(formatLogsMarkdown([
    { id: 4, createdAt: later, sourceType: 'activity_summary', content: '第三条' },
    { id: 2, createdAt: later, sourceType: 'ai_summary', content: '第二条' },
    { id: 1, createdAt: earlier, sourceType: 'voice', content: '**语音**\n\n两段 🎙' }
  ], now)).toBe(header + '3\n\n## 2026-04-02\n\n### 23:59:59 · 语音记录\n\n**语音**\n\n两段 🎙\n\n## 2026-04-03\n\n### 00:00:01 · 浏览回顾\n\n第二条\n\n### 00:00:01 · 活动摘要\n\n第三条\n');
});

it('projects only allowed diagnostic fields, including fixed error categories', () => {
  const secret = 'private-value';
  const input = {
    appVersion: '0.2.0', platform: 'win32', osRelease: '10.0.22631', arch: 'x64', pro: false, licenseKey: 'LLPRO-' + secret,
    settings: { enabled: false, captureWindowTitles: false, autoBrowserClues: false, screenOcr: false, autoBackupEnabled: true,
      excludedProcesses: [secret], autoBackupDir: secret, autoBackupError: 'ENOSPC ' + secret, openAtLogin: false, startMinimized: false,
      pollIntervalSeconds: 6, periodicSummaryMinutes: 0, nightlySummaryTime: '' },
    ai: { baseUrl: 'https://' + secret, model: secret, apiKey: secret, nightly: true, hasKey: true },
    sync: { syncing: false, added: 3, lastSyncAt: null, warnings: [secret], error: 'SQLITE_BUSY ' + secret, reviewError: secret, screenStatus: secret },
    modelReady: true, counts: { logs: 35, clues: 124, content: secret, windowTitle: secret, screenText: secret, url: secret }
  };
  expect(buildDiagnostics(input)).toEqual({
    appVersion: '0.2.0', system: { platform: 'win32', release: '10.0.22631', arch: 'x64' }, pro: false,
    capture: { enabled: false, windowTitles: false, browser: false, screenOcr: false },
    ai: { configured: true, nightly: false, includeScreenText: false }, whisperModelReady: true, autoBackupEnabled: true,
    counts: { logs: 35, clues: 124 }, recentErrors: { sync: '文件正被占用', syncWarningCount: 1, nightlyReview: '操作失败', autoBackup: '磁盘空间不足' }
  });
});
