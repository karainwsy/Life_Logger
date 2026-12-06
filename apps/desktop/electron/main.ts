import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, powerMonitor, safeStorage, shell, Tray } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { createLogRepository, type LogRepository } from '@life-logger/storage';
import { parseBackup, serializeBackup } from '@life-logger/sync';
import type { ActivitySettings, BrowserHistorySummary, CreateLogInput, DeleteLogInput, GenerateActivitySummaryInput, GenerateBrowserHistorySummaryInput, LogDateRange, SearchLogsInput, TranscribeAudioInput, TranscribeAudioResult, UpdateLogInput } from '@life-logger/domain';
import { createActivityManager, type ActivityManager } from './activity-manager';
import { createAiJournal } from './ai-journal';
import { createLicenseStore } from './license';
import { watchForeground } from './screen-reader';
import { checkAutoBackup } from './auto-backup';
import { createQuickCaptureShortcut } from './quick-capture';
import { buildDiagnostics, checkRelease, formatLogsMarkdown, repositoryUrl } from './release-support';
import { importVoiceModel, voiceModelStatus } from './voice-model';
import type { CalendarMonth } from '@life-logger/domain';
import type { SaveAiSettingsInput } from '@life-logger/domain';
import { dateKeyRange, localDateKey } from '@life-logger/shared';
import type { BrowserVisitsResult, SearchCluesInput, UpdateClueInput, SaveDailyReviewInput, SaveProjectRuleInput, AssignClueProjectInput } from '@life-logger/domain';

app.setName('life-logger');
const isDev = process.argv.includes('--dev');
const startHidden = process.argv.includes('--hidden');
const htmlPath = path.resolve(__dirname, '../dist/index.html');
const appUrl = isDev ? 'http://127.0.0.1:5173/' : pathToFileURL(htmlPath).href;
let repository: LogRepository;
let ai: ReturnType<typeof createAiJournal>;
let license: ReturnType<typeof createLicenseStore>;
let activity: ActivityManager;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
const pauseReasons = new Set<string>();
function refreshTray() {
  if (!tray) return;
  const settings = activity.getSettings();
  const mode = pauseReasons.size ? '采集已暂停' : settings.screenOcr ? '后台屏幕日志已开启' : settings.enabled || settings.autoBrowserClues ? '后台采集已开启' : '后台采集已关闭';
  tray.setToolTip('Life Logger · ' + mode);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: mode, enabled: false }, { label: '打开 Life Logger', click: show },
    { label: pauseReasons.has('user') ? '继续后台采集' : '暂停后台采集', enabled: settings.enabled || !!settings.autoBrowserClues,
      click: () => setPause('user', !pauseReasons.has('user')) },
    { type: 'separator' }, { label: '退出', click: () => app.quit() }
  ]));
}
function setPause(reason: string, paused: boolean) {
  if (paused) { pauseReasons.add(reason); activity.pause(); }
  else if (pauseReasons.delete(reason) && !pauseReasons.size) activity.resume();
  refreshTray();
}
let quitting = false;
let stopped = false;
let stopping = false;
let voiceBusy = false;
let modelImportBusy = false;
const modelsDirectory = () => path.join(app.getPath('userData'), 'whisper-models');
async function openDirectory(directory: string) {
  if (await shell.openPath(directory)) throw new Error('无法打开目录，请检查目录是否可访问');
}
let voiceController: AbortController | null = null;
let historyBusy = false;
let cluesBusy = false;
let settingsRevision = 0;
let backupBusy = false;
let reviewExportBusy = false;
const workers = new Set<Worker>();

const notify = () => {
  if (window && !window.isDestroyed()) window.webContents.send('logs:changed');
};
const trusted = (event: IpcMainInvokeEvent) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url.split('#')[0] !== appUrl) throw new Error('请求来源无效');
};
const handle = <T>(channel: string, listener: (input: T) => unknown) => {
  ipcMain.handle(channel, (event, input: T) => { trusted(event); return listener(input); });
};
const runWorker = <T>(workerData: unknown, timeout = 120_000, signal?: AbortSignal): Promise<T> => new Promise((resolve, reject) => {
  const worker = new Worker(path.join(__dirname, 'background-worker.cjs'), { workerData });
  workers.add(worker);
  let settled = false;
  const finish = (error?: Error, result?: T) => {
    if (settled) return; settled = true; clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    void worker.terminate().then(() => {
      workers.delete(worker);
      if (error) reject(error); else resolve(result!);
    }, terminationError => { workers.delete(worker); reject(error ?? terminationError); });
  };
  const timer = setTimeout(() => finish(new Error('处理超时，请缩短录音或统计范围后重试')), timeout);
  const cancel = () => finish(new Error('已取消转写'));
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  worker.once('message', (message: { result?: T; error?: string }) => finish(message.error ? new Error(message.error) : undefined, message.result));
  worker.once('error', error => finish(error));
  worker.once('exit', code => { if (!settled) finish(new Error(`后台任务意外结束（${code}）`)); });
});
const readBrowserClues = async (date: string, excludedProcesses: string[], skipBusy = false): Promise<BrowserVisitsResult | null> => {
  license.requirePro();
  if (cluesBusy) { if (skipBusy) return null; throw new Error('网页线索正在读取'); }
  const range = dateKeyRange(date);
  if (Date.parse(range.start) > Date.now()) throw new Error('不能读取未来的网页访问');
  cluesBusy = true;
  try {
    const result = await runWorker<BrowserVisitsResult>({ task: 'clues', input: { ...range, excludedProcesses } });
    if (quitting) throw new Error('应用正在退出');
    return result;
  } finally { cluesBusy = false; }
};
const transcribe = async (input: TranscribeAudioInput) => {
  if (voiceBusy) throw new Error('已有录音正在转写');
  if (!(input?.wavData instanceof ArrayBuffer) || input.wavData.byteLength < 44 || input.wavData.byteLength > 20 * 1024 * 1024) throw new Error('录音文件无效或过长');
  const audio = Buffer.from(input.wavData);
  if (audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') throw new Error('录音必须是 WAV 格式');
  voiceBusy = true;
  voiceController = new AbortController();
  const temporary = path.join(os.tmpdir(), `life-logger-${randomUUID()}.wav`);
  try {
    await fs.writeFile(temporary, audio);
    return await runWorker<TranscribeAudioResult>({ task: 'voice', input: { wavFilePath: temporary, modelsDir: modelsDirectory(), language: 'zh' } }, 180_000, voiceController.signal);
  } finally { voiceBusy = false; voiceController = null; await fs.rm(temporary, { force: true }); }
};
const show = () => { if (window) { window.restore(); window.show(); window.focus(); notify(); } };
const setShortcut = createQuickCaptureShortcut(globalShortcut, () => {
  show();
  window?.webContents.send('app:focusComposer');
});
let shortcutError = '';
let backupTimer: NodeJS.Timeout | undefined;
let preferencesQueue = Promise.resolve();
function withPreferences<T>(task: () => Promise<T>) {
  const next = preferencesQueue.then(task);
  preferencesQueue = next.then(() => {}, () => {});
  return next;
}
const runScheduledBackup = async () => {
  const settings = activity.getSettings();
  const status = await checkAutoBackup(settings, () => repository.getAllLogs());
  if (!status) return;
  await activity.setAutoBackupStatus(status);
  window?.webContents.send('backup:status', { autoBackupDir: settings.autoBackupDir, ...status });
};
const registerIpc = () => {
  handle('license:status', () => ({ pro: license.isPro(), dataDir: app.getPath('userData') }));
  handle<string>('license:activate', key => license.activate(key));
  handle<string>('app:openExternal', url => shell.openExternal(repositoryUrl(url)));
  handle('app:openDataDir', () => openDirectory(app.getPath('userData')));
  handle('app:checkUpdate', () => checkRelease(app.getVersion(), (url, init) => net.fetch(url, init)));
  handle('app:exportDiagnostics', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(window!, { title: '导出诊断报告',
      defaultPath: path.join(app.getPath('documents'), 'life-logger-diagnostics.json'), filters: [{ name: 'JSON 诊断报告', extensions: ['json'] }] });
    if (canceled || !filePath) return null;
    const report = buildDiagnostics({ appVersion: app.getVersion(), platform: os.platform(), osRelease: os.release(), arch: os.arch(),
      pro: license.isPro(), settings: activity.getSettings(), ai: ai.settings(), sync: activity.getClueAutomationStatus(),
      modelReady: (await voiceModelStatus(modelsDirectory())).ready, counts: repository.getDiagnosticCounts() });
    await fs.writeFile(filePath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    return { filePath };
  });
  handle('ai:settings', () => { const saved = ai.settings(); return { ...saved, nightly: license.isPro() && saved.nightly }; });
  handle<SaveAiSettingsInput>('ai:saveSettings', input => {
    if (input?.nightly) license.requirePro();
    return ai.save(input);
  });
  handle('ai:removeKey', () => ai.removeKey());
  handle('ai:test', () => ai.test());
  handle<{ date: string; selectedKeys: string[] }>('ai:preview', input => {
    if (!Array.isArray(input?.selectedKeys) || !input.selectedKeys.every(key => typeof key === 'string')) throw new Error('请选择活动片段');
    const review = repository.getDailyReview({ date: input.date });
    const selected = new Set(input.selectedKeys);
    return ai.preview({ ...review, groups: review.groups.filter(group => selected.has(group.key)) });
  });
  ipcMain.on('app:getVersion', (event) => { event.returnValue = app.getVersion(); });
  handle<'light' | 'dark'>('app:setTheme', theme => {
    if (theme !== 'light' && theme !== 'dark') throw new Error('主题无效');
    nativeTheme.themeSource = theme;
    window?.setBackgroundColor(theme === 'dark' ? '#111113' : '#fafafa');
  });
  handle<CreateLogInput>('logs:create', input => repository.createLog(input));
  handle<LogDateRange>('logs:listByRange', input => {
    if (!input || !Number.isFinite(Date.parse(input.start)) || !Number.isFinite(Date.parse(input.end))) throw new Error('日期范围无效');
    return repository.getLogsByDateRange({ start: new Date(input.start).toISOString(), end: new Date(input.end).toISOString() });
  });
  handle<SearchLogsInput>('logs:search', input => repository.searchLogs(input ?? {}));
  handle<CalendarMonth>('logs:activeDates', input => repository.getActiveDates(input));
  handle<UpdateLogInput>('logs:update', input => repository.updateLog(input));
  handle<DeleteLogInput>('logs:delete', input => repository.deleteLog(input));
  handle<TranscribeAudioInput>('voice:transcribe', transcribe);
  handle('voice:cancel', () => { voiceController?.abort(); });
  handle('voice:modelStatus', () => voiceModelStatus(modelsDirectory()));
  handle('voice:openModelsDir', async () => {
    const dir = modelsDirectory();
    await fs.mkdir(dir, { recursive: true });
    await openDirectory(dir);
  });
  handle('voice:importModel', async () => {
    if (modelImportBusy) throw new Error('已有模型正在导入');
    modelImportBusy = true;
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(window!, { title: '导入 Whisper 模型', properties: ['openFile'],
        filters: [{ name: 'Whisper 模型', extensions: ['bin'] }] });
      return canceled || !filePaths[0] ? null : await importVoiceModel(filePaths[0], modelsDirectory());
    } finally { modelImportBusy = false; }
  });
  handle<GenerateBrowserHistorySummaryInput>('browser:generateSummary', async input => {
    license.requirePro();
    if (historyBusy) throw new Error('浏览统计正在生成');
    historyBusy = true;
    try { return await runWorker<BrowserHistorySummary>({ task: 'history', input: input ?? {} }); }
    finally { historyBusy = false; }
  });
  handle('activity:getSettings', () => ({ ...activity.getSettings(), globalShortcutError: shortcutError }));
  handle('clues:getAutomationStatus', () => activity.getClueAutomationStatus());
  handle<SearchCluesInput>('clues:search', input => repository.searchClues(input));
  handle('projects:list', () => repository.listClueProjects());
  handle('projects:rules', () => repository.listProjectRules());
  handle<SaveProjectRuleInput>('projects:saveRule', input => repository.saveProjectRule(input));
  handle<{ id: number }>('projects:deleteRule', input => repository.deleteProjectRule(input));
  handle<AssignClueProjectInput>('projects:assign', input => repository.assignClueProject(input));
  handle<{ date: string }>('review:get', input => repository.getDailyReview(input));
  handle<SaveDailyReviewInput>('review:save', input => repository.saveDailyReview(input));
  handle<SaveDailyReviewInput>('review:export', async input => {
    dateKeyRange(input?.date);
    if (typeof input.content !== 'string' || !input.content.trim() || input.content.length > 100_000) throw new Error('回顾内容不能为空，且不能超过 10 万字');
    if (reviewExportBusy) throw new Error('请先完成当前导出');
    reviewExportBusy = true;
    try {
      const result = await dialog.showSaveDialog(window!, { title: '导出一天回顾', defaultPath: path.join(app.getPath('documents'), `life-logger-review-${input.date}.md`), filters: [{ name: 'Markdown 文档', extensions: ['md'] }] });
      if (result.canceled || !result.filePath) return null;
      await fs.writeFile(result.filePath, input.content.trim() + '\n', 'utf8');
      return { filePath: result.filePath };
    } finally { reviewExportBusy = false; }
  });
  handle<UpdateClueInput>('clues:update', input => repository.updateClue(input));
  handle<{ id: number }>('clues:save', input => repository.saveClueAsLog(input));
  handle<{ date: string }>('clues:importBrowser', async input => {
    const revision = settingsRevision;
    const result = (await readBrowserClues(input?.date, activity.getSettings().excludedProcesses ?? []))!;
    if (revision !== settingsRevision) throw new Error('采集设置已变化，请重新补充网页线索');
    return { added: repository.importBrowserVisits(result.visits), scanned: result.visits.length, warnings: result.warnings, truncated: result.truncated };
  });
  handle<ActivitySettings>('activity:updateSettings', input => withPreferences(async () => {
    if (quitting) throw new Error('应用正在退出');
    if (!input || typeof input !== 'object') throw new Error('设置格式无效');
    if (input.enabled || input.autoBrowserClues || input.screenOcr || input.nightlySummaryTime) license.requirePro();
    if (input.enabled && process.platform !== 'win32') throw new Error('当前系统暂不支持自动采集前台活动');
    if (input.autoBackupEnabled && !path.isAbsolute(input.autoBackupDir ?? '')) throw new Error('请先选择自动备份目录。');
    const keep = input.autoBackupKeepCount;
    if (input.autoBackupEnabled && keep !== undefined && (!Number.isInteger(keep) || keep < 1 || keep > 100)) throw new Error('请填写 1 至 100 之间的整数作为备份保留份数。');
    if (input.globalShortcut !== undefined && typeof input.globalShortcut !== 'string') throw new Error('全局快捷键格式无效，请选择其他组合。');
    const previous = activity.getSettings().globalShortcut ?? '';
    const shortcut = (input.globalShortcut ?? previous).trim();
    setShortcut(shortcut);
    settingsRevision++;
    try { await activity.updateSettings({ ...input, globalShortcut: shortcut }); }
    catch (error) { if (!quitting) setShortcut(shortcutError ? '' : previous); throw error; }
    shortcutError = '';
    refreshTray();
    await runScheduledBackup();
    return activity.getSettings();
  }));
  handle<number>('activity:getRecentSessions', limit => activity.getRecentSessions(limit));
  handle<GenerateActivitySummaryInput>('activity:generateSummary', input => activity.generateSummary(input));
  handle('backup:chooseDir', async () => {
    const result = await dialog.showOpenDialog(window!, { title: '选择自动备份目录', properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  const exportLogs = async (markdown: boolean) => {
    if (backupBusy) throw new Error('请等待当前备份操作完成'); backupBusy = true;
    try {
      const extension = markdown ? 'md' : 'json';
      const result = await dialog.showSaveDialog(window!, { title: markdown ? '导出全部日志为 Markdown' : '导出日志备份',
        defaultPath: path.join(app.getPath('documents'), `life-logger-${localDateKey(new Date())}.${extension}`),
        filters: [{ name: markdown ? 'Markdown 文档' : '日志备份', extensions: [extension] }] });
      if (result.canceled || !result.filePath) return null;
      const logs = repository.getAllLogs();
      const temporary = path.join(path.dirname(result.filePath), `.life-logger-${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temporary, markdown ? formatLogsMarkdown(logs, new Date()) : serializeBackup(logs), { encoding: 'utf8', flag: 'wx' });
        await fs.rename(temporary, result.filePath);
      } finally { await fs.rm(temporary, { force: true }); }
      return { filePath: result.filePath, logCount: logs.length };
    } finally { backupBusy = false; }
  };
  handle('backup:export', () => exportLogs(false));
  handle('backup:exportMarkdown', () => exportLogs(true));
  handle('backup:import', async () => {
    if (backupBusy) throw new Error('请等待当前备份操作完成'); backupBusy = true;
    try {
      const result = await dialog.showOpenDialog(window!, { title: '恢复日志备份', properties: ['openFile'], filters: [{ name: '日志备份', extensions: ['json'] }] });
      if (result.canceled || !result.filePaths[0]) return null;
      if ((await fs.stat(result.filePaths[0])).size > 50 * 1024 * 1024) throw new Error('备份文件不能超过 50 MB');
      const backup = parseBackup(await fs.readFile(result.filePaths[0], 'utf8'));
      const confirm = await dialog.showMessageBox(window!, { type: 'warning', buttons: ['取消', '恢复备份'], defaultId: 0, cancelId: 0, title: '恢复日志', message: `用备份中的 ${backup.logs.length} 条日志替换当前日志？`, detail: '恢复前会自动保存当前日志的安全副本。原始活动记录和自动化设置不受影响。' });
      if (confirm.response !== 1) return null;
      const folder = path.join(app.getPath('userData'), 'recovery');
      await fs.mkdir(folder, { recursive: true });
      const snapshotPath = path.join(folder, `before-restore-${Date.now()}-${randomUUID()}.json`);
      writeFileSync(snapshotPath, serializeBackup(repository.getAllLogs()), { encoding: 'utf8', flag: 'wx' });
      return { importedCount: repository.replaceAllLogs(backup.logs), snapshotPath };
    } finally { backupBusy = false; }
  });
};

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', show);
  app.whenReady().then(async () => {
    license = createLicenseStore(path.join(app.getPath('userData'), 'license.txt'));
    repository = createLogRepository(path.join(app.getPath('userData'), 'life-logger.db'), notify);
    ai = createAiJournal(path.join(app.getPath('userData'), 'ai-settings.json'), {
      available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      encryptString: key => safeStorage.encryptString(key),
      decryptString: buffer => safeStorage.decryptString(buffer)
    }, (url, init) => net.fetch(url, { ...init, bypassCustomProtocolHandlers: true }));
    activity = createActivityManager({ repository, stateFilePath: path.join(app.getPath('userData'), 'activity-settings.json'),
      readBrowserClues: (date, excludedProcesses) => readBrowserClues(date, excludedProcesses, true),
      canAutomate: license.isPro,
      generateNightly: (review, signal, delayMs) => { license.requirePro(); return ai.nightly(review, signal, delayMs); },
      watchForeground: process.platform === 'win32' ? watchForeground : undefined,
      getIdleSeconds: () => powerMonitor.getSystemIdleState(300) === 'locked' ? 300 : powerMonitor.getSystemIdleTime(),
      applyLoginItem: settings => {
        if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin,
          path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: settings.startMinimized ? ['--hidden'] : [] });
      }
    });
    await activity.start(); registerIpc();
    powerMonitor.on('suspend', () => setPause('suspend', true));
    powerMonitor.on('lock-screen', () => setPause('lock', true));
    powerMonitor.on('resume', () => setPause('suspend', false));
    powerMonitor.on('unlock-screen', () => setPause('lock', false));
    window = new BrowserWindow({ width: 1440, height: 940, minWidth: 820, minHeight: 640, title: 'Life Logger', backgroundColor: '#fafafa', show: false,
      icon: path.join(__dirname, 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    window.setMenuBarVisibility(false);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== appUrl) event.preventDefault(); });
    window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => callback(contents === window?.webContents && permission === 'media' && details.isMainFrame && 'mediaTypes' in details && (details.mediaTypes ?? []).every(type => type === 'audio')));
    window.on('close', event => { if (!quitting) { event.preventDefault(); window?.hide(); } });
    window.on('focus', notify);
    tray = new Tray(path.join(__dirname, 'tray.png')); refreshTray();
    tray.on('click', show);
    if (isDev) await window.loadURL(appUrl); else await window.loadFile(htmlPath);
    try { setShortcut(activity.getSettings().globalShortcut ?? ''); }
    catch (error) { shortcutError = error instanceof Error ? error.message : '全局快捷键注册失败'; }
    const checkBackup = () => { void withPreferences(runScheduledBackup).catch(error => console.error('自动备份状态保存失败', error)); };
    checkBackup();
    backupTimer = setInterval(checkBackup, 3_600_000);
    if (!startHidden && !process.argv.includes('--smoke-test')) window.show();
    app.on('activate', show);
  }).catch(error => { console.error('应用启动失败', error); dialog.showErrorBox('Life Logger 启动失败', String(error)); app.exit(1); });
  app.on('before-quit', event => {
    quitting = true;
    if (stopped) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    clearInterval(backupTimer);
    setShortcut('');
    void (async () => {
      ai?.cancel();
      await preferencesQueue;
      await activity?.stop();
      await Promise.all([...workers].map(worker => worker.terminate()));
      repository?.close(); tray?.destroy(); stopped = true; app.quit();
    })().catch(error => { console.error('退出时保存失败', error); app.exit(1); });
  });
  app.on('window-all-closed', () => {});
}
