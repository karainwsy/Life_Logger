import fs from 'node:fs/promises';
import path from 'node:path';
import { captureForegroundWindow } from '@life-logger/capture';
import { generateActivitySummary } from '@life-logger/ai';
import { composeDailyReview, localDateKey, startOfDayIso } from '@life-logger/shared';
import type { ActivitySession, ActivitySettings, ActivitySummary, BrowserVisitsResult, ClueAutomationStatus, GenerateActivitySummaryInput } from '@life-logger/domain';
import type { LogRepository } from '@life-logger/storage';
import type { DailyReview } from '@life-logger/domain';
import { mayReadScreen, readScreen, type ScreenBaseline } from './screen-reader';

type Dependencies = {
  repository: LogRepository;
  stateFilePath: string;
  getIdleSeconds?: () => number;
  applyLoginItem?: (settings: ActivitySettings) => void;
  capture?: typeof captureForegroundWindow;
  canAutomate?: () => boolean;
  recognizeScreen?: typeof readScreen;
  watchForeground?: (onChange: () => void) => () => void;
  generateNightly?: (review: DailyReview, signal: AbortSignal, delayMs: number) => Promise<string> | null;
  readBrowserClues: (date: string, excludedProcesses: string[]) => Promise<BrowserVisitsResult | null>;
};
type State = { settings: ActivitySettings; lastAutoSummaryAt: string | null; lastNightlyDate: string | null };
export type ActivityManager = {
  start(): Promise<void>;
  stop(): Promise<void>;
  pause(): void;
  resume(): void;
  getSettings(): ActivitySettings;
  getClueAutomationStatus(): ClueAutomationStatus;
  updateSettings(input: ActivitySettings): Promise<ActivitySettings>;
  setAutoBackupStatus(status: Pick<ActivitySettings, 'lastAutoBackupAt' | 'autoBackupError'>): Promise<void>;
  getRecentSessions(limit?: number): ActivitySession[];
  generateSummary(input?: GenerateActivitySummaryInput): Promise<ActivitySummary>;
  summarizeSinceLast(): Promise<ActivitySummary | null>;
};

export const DEFAULT_SETTINGS: ActivitySettings = {
  enabled: false, pollIntervalSeconds: 60, periodicSummaryMinutes: 30,
  nightlySummaryTime: '22:00', openAtLogin: false, startMinimized: true,
  captureWindowTitles: true, excludedProcesses: [], retentionDays: 0, autoBrowserClues: false,
  globalShortcut: '', autoBackupEnabled: false, autoBackupDir: '', autoBackupIntervalDays: 1, autoBackupKeepCount: 10
};
const integer = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
export const normalizeSettings = (input: Partial<ActivitySettings>): ActivitySettings => ({
  globalShortcut: typeof input.globalShortcut === 'string' ? input.globalShortcut.trim() : '',
  autoBackupEnabled: input.autoBackupEnabled === true,
  autoBackupDir: typeof input.autoBackupDir === 'string' ? input.autoBackupDir : '',
  autoBackupIntervalDays: input.autoBackupIntervalDays === 7 ? 7 : 1,
  autoBackupKeepCount: integer(input.autoBackupKeepCount, 1, 100, 10),
  lastAutoBackupAt: typeof input.lastAutoBackupAt === 'string' && Number.isFinite(Date.parse(input.lastAutoBackupAt)) ? input.lastAutoBackupAt : undefined,
  autoBackupError: typeof input.autoBackupError === 'string' ? input.autoBackupError : '',
  enabled: input.enabled === true,
  screenOcr: input.screenOcr === true && input.enabled === true,
  autoBrowserClues: input.autoBrowserClues === true,
  pollIntervalSeconds: integer(input.pollIntervalSeconds, 10, 600, 60),
  periodicSummaryMinutes: integer(input.periodicSummaryMinutes, 0, 1440, 30),
  nightlySummaryTime: input.nightlySummaryTime === '' ? '' :
    typeof input.nightlySummaryTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.nightlySummaryTime) ? input.nightlySummaryTime : '22:00',
  openAtLogin: input.openAtLogin === true, startMinimized: input.startMinimized === true,
  captureWindowTitles: input.captureWindowTitles === true,
  excludedProcesses: Array.isArray(input.excludedProcesses) ? input.excludedProcesses.filter((item): item is string => typeof item === 'string').slice(0, 100).map(item => item.trim().toLowerCase().replace(/\.exe$/, '')).filter(Boolean) : [],
  retentionDays: input.retentionDays && input.retentionDays > 0 ? integer(input.retentionDays, 7, 3650, 0) : 0
});

export const createActivityManager = ({ repository, stateFilePath, getIdleSeconds = () => 0, applyLoginItem = () => {}, capture = captureForegroundWindow, readBrowserClues, generateNightly, recognizeScreen = readScreen, watchForeground, canAutomate = () => true }: Dependencies): ActivityManager => {
  let state: State = { settings: { ...DEFAULT_SETTINGS }, lastAutoSummaryAt: null, lastNightlyDate: null };
  let current: { id: number; key: string; start: number; lastSeen: number } | null = null;
  let timers: NodeJS.Timeout[] = [];
  let paused = false;
  let running = false;
  let generation = 0;
  let changesPending = 0;
  let lastPrunedDate = '';
  let nextBrowserSyncAt = 0;
  let lastBrowserAttemptAt = 0;
  let browserSyncDate = '';
  let browserWaiting = false;
  let nightlyRequest: AbortController | null = null;
  const scheduleIntervalMs = 60_000;
  let automaticNetworkFrom = 0;
  let screenRequest: AbortController | null = null;
  let lastScreenSession: number | null = null;
  let retryScreen = false;
  let nextScreenAt = 0;
  let contentBaseline: ScreenBaseline | undefined;
  let nextContentCheckAt = 0;
  let stopWatching: (() => void) | undefined;
  let changeTimer: NodeJS.Timeout | undefined;
  let lastMorningCheck = '';
  const clueStatus: ClueAutomationStatus = { syncing: false, lastSyncAt: null, added: 0, warnings: [], error: null, reviewError: null };
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T> | T): Promise<T> => {
    const next = queue.then(task);
    queue = next.catch(() => {});
    return next;
  };
  const background = (task: () => Promise<unknown>) => { void task().catch(error => console.error('后台活动任务失败', error)); };
  const save = async () => {
    await fs.mkdir(path.dirname(stateFilePath), { recursive: true });
    const temporary = `${stateFilePath}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(temporary, stateFilePath);
  };
  const writeCurrent = (at: number) => {
    if (!current) return;
    const end = Math.max(current.start, Math.min(at, current.lastSeen + state.settings.pollIntervalSeconds * 1000));
    repository.closeActivitySession({ id: current.id, endedAt: new Date(end).toISOString(), durationSeconds: Math.round((end - current.start) / 1000) });
  };
  const close = (at = Date.now()) => { writeCurrent(at); current = null; contentBaseline = undefined; };
  const clearTimers = () => {
    timers.forEach(clearInterval); timers = [];
    stopWatching?.(); stopWatching = undefined;
    clearTimeout(changeTimer); changeTimer = undefined;
  };
  const resetScreen = () => {
    screenRequest?.abort(); screenRequest = null; clueStatus.screenStatus = undefined;
    lastScreenSession = null; retryScreen = false;
  };
  const pause = () => { paused = true; generation += 1; clearTimers(); resetScreen(); nightlyRequest?.abort(); if (clueStatus.syncing) nextBrowserSyncAt = 0; close(); };
  const poll = async () => {
    if (!running || paused || changesPending > 0 || !state.settings.enabled) return;
    if (getIdleSeconds() >= 300) { resetScreen(); close(current?.lastSeen); return; }
    const token = generation;
    const foreground = await capture();
    if (token !== generation || !running || paused || changesPending > 0 || !state.settings.enabled) return;
    const now = Date.now();
    if (!foreground || state.settings.excludedProcesses?.includes(foreground.processName.toLowerCase().replace(/\.exe$/, ''))) {
      close(current?.lastSeen); return;
    }
    // Never bridge a suspend or a missed sampling interval with inferred activity.
    if (current && now - current.lastSeen > state.settings.pollIntervalSeconds * 2000) close(current.lastSeen);
    const title = state.settings.captureWindowTitles ? foreground.windowTitle : '';
    const key = JSON.stringify([foreground.processName, title, ...(state.settings.screenOcr ? [foreground.processId, foreground.windowId] : [])]);
    const newDay = current && state.settings.screenOcr && localDateKey(new Date(current.start)) !== localDateKey(new Date(now));
    if (current?.key === key && !newDay) {
      current.lastSeen = now; writeCurrent(now);
    } else {
      close(now);
      const session = repository.openActivitySession({ processName: foreground.processName, windowTitle: title, startedAt: new Date(now).toISOString() });
      current = { id: session.id, key, start: now, lastSeen: now };
    }
    if (!state.settings.screenOcr || screenRequest || now < nextScreenAt || !mayReadScreen(foreground)) return;
    const sessionId = current.id;
    const firstAttempt = lastScreenSession !== sessionId;
    if (!firstAttempt && !retryScreen && (!contentBaseline || now < nextContentCheckAt)) return;
    const previous = firstAttempt ? undefined : contentBaseline;
    const previousCooldown = nextScreenAt;
    const controller = new AbortController();
    screenRequest = controller; lastScreenSession = sessionId; retryScreen = false; nextScreenAt = now + 120_000;
    nextContentCheckAt = now + 180_000;
    background(async () => {
      try {
        const result = await recognizeScreen(foreground, controller.signal, previous);
        if (controller.signal.aborted || token !== generation || getIdleSeconds() >= 300) return;
        if (result.kind === 'unchanged') {
          // A comparison without OCR does not consume the cooldown for the next window.
          nextScreenAt = previousCooldown;
          return;
        }
        if (result.kind === 'unavailable') {
          retryScreen = firstAttempt;
          clueStatus.screenStatus = '此次未能读取窗口画面';
          return;
        }
        if (current?.id === sessionId) contentBaseline = result.baseline;
        if (result.excerpt) repository.addScreenSample(sessionId, new Date(now).toISOString(), result.excerpt);
        clueStatus.screenStatus = result.excerpt ? '最近识别于 ' + new Date(now).toLocaleTimeString('zh-CN') : '此次没有新增可用文字';
      } catch (error) {
        if (!controller.signal.aborted) {
          retryScreen = firstAttempt;
          clueStatus.screenStatus = error instanceof Error ? error.message : '屏幕识别失败';
        }
      } finally {
        if (screenRequest === controller) {
          screenRequest = null;
          if (running && !paused && changesPending === 0) background(() => serial(checkScheduled));
        }
      }
    });
  };
  const summarize = (start: string, end: string, saveLog: boolean, input: GenerateActivitySummaryInput = {}) => {
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || start > end) throw new Error('摘要时间范围无效');
    if (!paused && running && getIdleSeconds() < 300) writeCurrent(Date.now());
    const sessions = repository.getActivitySessionsByRange({ start, end }).filter(session => session.endedAt > start && session.startedAt < end);
    const summary = generateActivitySummary({ sessions, start, end, maxProcesses: integer(input.maxProcesses, 1, 30, 8), maxTitles: integer(input.maxTitles, 1, 30, 6) });
    if (saveLog && summary.totalActiveSeconds > 0) repository.createLog({ content: summary.summaryText, sourceType: 'activity_summary' });
    return summary;
  };
  const checkScheduled = async () => {
    if (!running || paused || changesPending > 0 || (!state.settings.enabled && !state.settings.autoBrowserClues)) return;
    const now = new Date(); const end = now.toISOString(); const today = localDateKey(now);
    let nightlyDueAt: number | null = null;
    if (state.settings.nightlySummaryTime && state.lastNightlyDate !== today) {
      const [hours, minutes] = state.settings.nightlySummaryTime.split(':').map(Number);
      const due = new Date(now); due.setHours(hours, minutes, 0, 0); nightlyDueAt = due.getTime();
    }
    const nightlyNeedsSync = nightlyDueAt !== null && now.getTime() >= nightlyDueAt && lastBrowserAttemptAt < nightlyDueAt && !browserWaiting;
    if (state.settings.autoBrowserClues && !clueStatus.syncing && (browserSyncDate !== today || now.getTime() >= nextBrowserSyncAt || nightlyNeedsSync)) {
      const token = generation;
      const attemptedAt = now.getTime();
      browserSyncDate = today; clueStatus.syncing = true;
      const active = () => token === generation && running && !paused && changesPending === 0 && state.settings.autoBrowserClues;
      // The browser worker stays outside the sampling queue, so slow history reads cannot delay window recording.
      background(async () => {
        try {
          const result = await readBrowserClues(today, [...(state.settings.excludedProcesses ?? [])]);
          if (!active()) return;
          if (!result) { browserWaiting = true; nextBrowserSyncAt = Date.now() + 60_000; return; }
          lastBrowserAttemptAt = attemptedAt;
          browserWaiting = false;
          clueStatus.added = repository.importBrowserVisits(result.visits);
          clueStatus.lastSyncAt = new Date().toISOString(); clueStatus.warnings = [...result.warnings]; clueStatus.error = null;
          nextBrowserSyncAt = Date.now() + 15 * 60_000;
        } catch (error) {
          if (!active()) return;
          lastBrowserAttemptAt = attemptedAt;
          browserWaiting = false;
          clueStatus.error = error instanceof Error ? error.message : '网页线索自动读取失败';
          nextBrowserSyncAt = Date.now() + 15 * 60_000;
        } finally {
          clueStatus.syncing = false;
          if (running && !paused && changesPending === 0) background(() => serial(checkScheduled));
        }
      });
    }
    let changed = false;
    if (!state.lastAutoSummaryAt) { state.lastAutoSummaryAt = end; changed = true; }
    if (state.settings.enabled && state.settings.periodicSummaryMinutes > 0 && now.getTime() - Date.parse(state.lastAutoSummaryAt!) >= state.settings.periodicSummaryMinutes * 60_000) {
      summarize(state.lastAutoSummaryAt!, end, true);
      state.lastAutoSummaryAt = end; changed = true;
    }
    let reviewDate = nightlyDueAt !== null && now.getTime() >= nightlyDueAt ? today : '';
    let missedReview: DailyReview | undefined;
    if (state.settings.screenOcr && state.settings.nightlySummaryTime && lastMorningCheck !== today) {
      const previous = new Date(now); previous.setDate(previous.getDate() - 1);
      const yesterday = localDateKey(previous);
      if ((!state.lastNightlyDate || state.lastNightlyDate < yesterday) && !repository.hasNightlyReview(yesterday)) {
        const candidate = repository.getDailyReview({ date: yesterday });
        if (candidate.groups.some(group => group.screenTexts?.length)) { missedReview = candidate; reviewDate = yesterday; }
      }
      if (!missedReview) lastMorningCheck = today;
    }
    if (!screenRequest && !nightlyRequest && reviewDate && (missedReview || !state.settings.autoBrowserClues || (!clueStatus.syncing && !browserWaiting))) {
      try {
        if (state.settings.enabled && getIdleSeconds() < 300) writeCurrent(now.getTime());
        const review = missedReview ?? repository.getDailyReview({ date: reviewDate });
        if (repository.hasNightlyReview(reviewDate)) {
          state.lastNightlyDate = reviewDate; changed = true;
        } else if (review.groups.length) {
          const local = () => {
            try { return composeDailyReview(review, review.groups.map(group => group.key)); }
            catch (error) {
              if (!state.settings.screenOcr) throw error;
              // Keep a usable journal even when a busy day exceeds the log size limit.
              const count = Math.min(50, review.groups.length);
              const groups = Array.from({ length: count }, (_, i) => {
                const g = review.groups[Math.floor(i * review.groups.length / count)];
                return [g.project, g.label || g.title, g.screenTexts?.at(-1)].filter((s): s is string => Boolean(s)).map(s => s.slice(0, 400)).join(' · ');
              });
              return `# ${reviewDate} · 一天回顾\n\n共 ${review.groups.length} 组活动，选录 ${groups.length} 组。\n\n${groups.join('\n\n')}`;
            }
          };
          const controller = new AbortController();
          let result: Promise<string> | null = null;
          try { result = generateNightly?.(review, controller.signal, Math.max(0, automaticNetworkFrom - Date.now())) ?? null; }
          catch (error) { result = Promise.reject(error); }
          if (result) {
            nightlyRequest = controller;
            // Only the database write rejoins the sampling queue.
            const pending = result;
            background(async () => {
              try {
                let content: string;
                try { content = await pending; }
                catch (error) {
                  if (controller.signal.aborted) return;
                  const reason = error instanceof Error ? error.message : 'AI 服务不可用';
                  let facts: string;
                  try { facts = local(); }
                  catch {
                    const titles = review.groups.slice(0, 60).map(g => '• ' + (g.label || g.title).slice(0, 240));
                    facts = `# ${reviewDate} · 一天回顾\n\n共 ${review.groups.length} 组活动，以下保留前 ${titles.length} 组标题。\n${titles.join('\n')}`;
                  }
                  content = ('AI 整理未完成，已保存本地回顾。' + reason + '\n\n' + facts).slice(0, 100_000);
                }
                await serial(async () => {
                  if (controller.signal.aborted) return;
                  repository.saveNightlyReview({ date: reviewDate, content });
                  state.lastNightlyDate = reviewDate;
                  await save();
                  clueStatus.reviewError = null;
                });
              } catch (error) {
                clueStatus.reviewError = error instanceof Error ? error.message : '每日回顾保存失败';
              } finally { nightlyRequest = null; }
            });
          } else {
            repository.saveNightlyReview({ date: reviewDate, content: local() });
            state.lastNightlyDate = reviewDate; changed = true;
          }
        }
        clueStatus.reviewError = null;
      } catch (error) { clueStatus.reviewError = error instanceof Error ? error.message : '每日回顾自动生成失败'; }
    }
    if (lastPrunedDate !== today) {
      if (state.settings.retentionDays && state.settings.retentionDays > 0) {
        repository.pruneActivitySessions(new Date(now.getTime() - state.settings.retentionDays * 86_400_000).toISOString());
      }
      lastPrunedDate = today;
    }
    if (changed) await save();
  };
  const arm = (restoring = false) => {
    clearTimers();
    automaticNetworkFrom = restoring ? Date.now() + scheduleIntervalMs : 0;
    if (!canAutomate() || (!state.settings.enabled && !state.settings.autoBrowserClues) || !running || paused) return;
    let pollPending = false; let schedulePending = false;
    const sample = () => {
      if (pollPending) return;
      pollPending = true;
      background(() => serial(poll).finally(() => { pollPending = false; }));
    };
    const schedule = () => {
      if (schedulePending) return;
      schedulePending = true;
      background(() => serial(checkScheduled).finally(() => { schedulePending = false; }));
    };
    timers = [setInterval(sample, state.settings.pollIntervalSeconds * 1000), setInterval(schedule, scheduleIntervalMs)];
    if (state.settings.screenOcr && watchForeground) {
      stopWatching = watchForeground(() => {
        clearTimeout(changeTimer);
        changeTimer = setTimeout(sample, Math.max(1500, nextScreenAt - Date.now()));
      });
    }
    sample(); schedule();
  };
  return {
    async start() {
      await serial(async () => {
        try {
          const parsed = JSON.parse(await fs.readFile(stateFilePath, 'utf8')) as Partial<State>;
          state = { settings: normalizeSettings({ ...DEFAULT_SETTINGS, ...parsed.settings }),
            lastAutoSummaryAt: typeof parsed.lastAutoSummaryAt === 'string' && Number.isFinite(Date.parse(parsed.lastAutoSummaryAt)) && Date.parse(parsed.lastAutoSummaryAt) <= Date.now() ? new Date(parsed.lastAutoSummaryAt).toISOString() : null,
            lastNightlyDate: typeof parsed.lastNightlyDate === 'string' ? parsed.lastNightlyDate : null };
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('自动化设置读取失败，使用默认设置', error); }
        if (!canAutomate()) Object.assign(state.settings, { enabled: false, autoBrowserClues: false, screenOcr: false, nightlySummaryTime: '' });
        state.lastAutoSummaryAt ??= new Date().toISOString();
        nextBrowserSyncAt = 0; lastBrowserAttemptAt = 0; browserSyncDate = ''; browserWaiting = false;
        running = true; paused = false;
        applyLoginItem(state.settings); await save();
      });
      arm(true);
    },
    async stop() {
      running = false; generation += 1; resetScreen(); nightlyRequest?.abort(); clearTimers(); close();
      await serial(save);
    },
    pause,
    resume() { paused = false; arm(); },
    getSettings() { return { ...state.settings, excludedProcesses: [...(state.settings.excludedProcesses ?? [])] }; },
    getClueAutomationStatus() { return { ...clueStatus, warnings: [...clueStatus.warnings] }; },
    setAutoBackupStatus(status) {
      return serial(async () => { Object.assign(state.settings, status); await save(); });
    },
    async updateSettings(input) {
      if (!canAutomate() && (input.enabled || input.autoBrowserClues || input.screenOcr || input.nightlySummaryTime)) throw new Error('启用自动记录需要激活 Pro');
      generation += 1; resetScreen(); nightlyRequest?.abort(); changesPending++; nextBrowserSyncAt = 0; close(); clearTimers();
      return serial(async () => {
        try {
          const previous = state.settings;
          const settings = normalizeSettings({ ...previous, ...input });
          const sameDir = settings.autoBackupDir === previous.autoBackupDir;
          settings.lastAutoBackupAt = sameDir ? previous.lastAutoBackupAt : undefined;
          settings.autoBackupError = sameDir && settings.autoBackupEnabled ? previous.autoBackupError : '';
          if (settings.enabled && !state.settings.enabled) state.lastAutoSummaryAt = new Date().toISOString();
          if (settings.retentionDays !== state.settings.retentionDays) lastPrunedDate = '';
          applyLoginItem(settings); state.settings = settings;
          try { await save(); }
          catch (error) { state.settings = previous; applyLoginItem(previous); throw error; }
          return { ...state.settings };
        } finally { changesPending--; arm(); }
      });
    },
    getRecentSessions(limit = 20) {
      return repository.getActivitySessionsByRange({ start: new Date(Date.now() - 7 * 86_400_000).toISOString(), end: new Date().toISOString() })
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, integer(limit, 1, 200, 20));
    },
    generateSummary(input = {}) {
      return serial(() => {
        const end = input.end ? new Date(input.end).toISOString() : new Date().toISOString();
        const start = input.start ? new Date(input.start).toISOString() : startOfDayIso(new Date(end));
        return summarize(start, end, false, input);
      });
    },
    summarizeSinceLast() {
      return serial(async () => {
        if (!running || paused || !state.settings.enabled) return null;
        const end = new Date().toISOString(); const start = state.lastAutoSummaryAt ?? startOfDayIso(new Date());
        if (Date.parse(end) - Date.parse(start) < 300_000) return null;
        const summary = summarize(start, end, true); state.lastAutoSummaryAt = end; await save(); return summary;
      });
    }
  };
};
