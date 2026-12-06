export type LogSourceType = 'manual' | 'voice' | 'ai_summary' | 'activity_summary';
export const sourceLabels: Record<LogSourceType, string> = { manual: '随手记', voice: '语音记录', ai_summary: '浏览回顾', activity_summary: '活动摘要' };

export const LOG_SOURCE_TYPES: readonly LogSourceType[] = ['manual', 'voice', 'ai_summary', 'activity_summary'];
export const isLogSourceType = (value: unknown): value is LogSourceType =>
  typeof value === 'string' && LOG_SOURCE_TYPES.includes(value as LogSourceType);

export type SearchLogsInput = {
  query?: string;
  date?: string;
  sourceType?: LogSourceType;
  offset?: number;
  limit?: number;
};
export type SearchLogsResult = { logs: LogEntry[]; total: number };
export type CalendarMonth = { year: number; month: number }; // January = 1

export type LogEntry = {
  id: number;
  content: string;
  createdAt: string;
  sourceType: LogSourceType;
};

export type CreateLogInput = {
  content: string;
  sourceType?: LogSourceType;
};

export type UpdateLogInput = {
  id: number;
  content: string;
};

export type DeleteLogInput = {
  id: number;
};

export type LogDateRange = {
  start: string;
  end: string;
};

export type TranscribeAudioInput = {
  wavData: ArrayBuffer;
  language?: string;
};

export type TranscribeAudioResult = {
  text: string;
};

export type BrowserHistoryItem = {
  url: string;
  title: string;
  visitCount: number;
  lastVisitAt: string;
};

export type BrowserHistorySource = {
  browser: string;
  profile: string;
  itemCount: number;
  truncated?: boolean;
};

export type BrowserDomainStat = {
  domain: string;
  visits: number;
  percentage: number;
  representativeTitle: string;
};

export type BrowserHistorySummary = {
  generatedAt: string;
  start: string;
  end: string;
  rangeLabel: string;
  totalVisits: number;
  uniqueDomains: number;
  totalItems: number;
  topDomains: BrowserDomainStat[];
  topItems: BrowserHistoryItem[];
  summaryText: string;
  sources: BrowserHistorySource[];
  warnings?: string[];
  truncated?: boolean;
};

export type CaptureBrowserHistoryInput = {
  sinceDays?: number;
  limit?: number;
};

export type CaptureBrowserHistoryResult = {
  items: BrowserHistoryItem[];
  sources: BrowserHistorySource[];
  start: string;
  end: string;
  warnings?: string[];
  truncated?: boolean;
};

export type GenerateBrowserHistorySummaryInput = {
  sinceDays?: number;
  limit?: number;
};

export type ExportBackupResult = {
  filePath: string;
  logCount: number;
};

export type ImportBackupResult = {
  importedCount: number;
  snapshotPath?: string;
};

export type ForegroundWindowInfo = {
  windowId?: string;
  processId?: number;
  processName: string;
  windowTitle: string;
};

export type ActivitySession = {
  id: number;
  processName: string;
  windowTitle: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
};

export type ActivityProcessStat = {
  processName: string;
  durationSeconds: number;
  sessionCount: number;
  percentage: number;
};

export type ActivityTitleStat = {
  windowTitle: string;
  processName: string;
  durationSeconds: number;
};

export type ActivitySummary = {
  generatedAt: string;
  start: string;
  end: string;
  totalActiveSeconds: number;
  sessionCount: number;
  topProcesses: ActivityProcessStat[];
  topTitles: ActivityTitleStat[];
  summaryText: string;
};

export type ActivitySettings = {
  enabled: boolean;
  pollIntervalSeconds: number;
  periodicSummaryMinutes: number;
  nightlySummaryTime: string;
  openAtLogin: boolean;
  startMinimized: boolean;
  captureWindowTitles: boolean;
  excludedProcesses?: string[];
  retentionDays?: number;
  autoBrowserClues?: boolean;
  screenOcr?: boolean;
  globalShortcut?: string;
  globalShortcutError?: string;
  autoBackupEnabled?: boolean;
  autoBackupDir?: string;
  autoBackupIntervalDays?: number;
  autoBackupKeepCount?: number;
  lastAutoBackupAt?: string;
  autoBackupError?: string;
};

export type ClueAutomationStatus = {
  syncing: boolean;
  lastSyncAt: string | null;
  added: number;
  warnings: string[];
  error: string | null;
  reviewError: string | null;
  screenStatus?: string;
};

export type ActivityRange = {
  start: string;
  end: string;
};

export type ActivityClue = {
  screenSamples?: { at: string; text: string }[];
  id: number;
  kind: 'window' | 'browser';
  title: string;
  processName: string;
  url: string;
  browser: string;
  profile: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  label: string;
  note: string;
  dismissed: boolean;
  savedLogId: number | null;
  project?: string;
};
export type SearchCluesInput = { date: string; query?: string; kind?: ActivityClue['kind']; dismissed?: boolean; offset?: number; project?: string };
export type SearchCluesResult = { clues: ActivityClue[]; total: number };
export type ProjectRule = { id: number; project: string; field: 'title' | 'app' | 'domain'; value: string; automatic: boolean };
export type SaveProjectRuleInput = Omit<ProjectRule, 'id'>;
export type AssignClueProjectInput = { ids: number[]; project: string };
export type UpdateClueInput = { id: number; label?: string; note?: string; dismissed?: boolean };
export type BrowserVisit = { key: string; title: string; url: string; browser: string; profile: string; visitedAt: string };
export type BrowserVisitsResult = { visits: BrowserVisit[]; sources: BrowserHistorySource[]; warnings: string[]; truncated: boolean };
export type ImportBrowserCluesResult = { added: number; scanned: number; warnings: string[]; truncated: boolean };

export type DailyReviewGroup = {
  screenTexts?: string[];
  key: string;
  kind: ActivityClue['kind'];
  title: string;
  label: string;
  source: string;
  url: string;
  firstAt: string;
  lastAt: string;
  count: number;
  activeSeconds: number;
  notes: string[];
  project?: string;
};
export type DailyReview = {
  date: string;
  clueCount: number;
  windowCount: number;
  visitCount: number;
  activeSeconds: number;
  groups: DailyReviewGroup[];
};
export type SaveDailyReviewInput = { date: string; content: string };

export type GenerateActivitySummaryInput = {
  start?: string;
  end?: string;
  maxProcesses?: number;
  maxTitles?: number;
};

export type AiSettings = { baseUrl: string; model: string; nightly: boolean; hasKey: boolean; includeScreenText?: boolean };
export type VoiceModelStatus = { ready: boolean; modelPath: string; modelsDir: string; sizeBytes: number };
export type UpdateCheckResult = {
  currentVersion: string; latestVersion: string | null; hasUpdate: boolean; releaseUrl: string | null; message?: string;
};
export type SaveAiSettingsInput = Omit<AiSettings, 'hasKey'> & { apiKey?: string };
export type LifeLoggerApi = {
  getLicenseStatus(): Promise<{ pro: boolean; dataDir: string }>;
  activateLicense(key: string): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  openDataDir(): Promise<void>;
  exportDiagnostics(): Promise<{ filePath: string } | null>;
  checkUpdate(): Promise<UpdateCheckResult>;
  getAiSettings(): Promise<AiSettings>;
  saveAiSettings(input: SaveAiSettingsInput): Promise<AiSettings>;
  removeAiKey(): Promise<AiSettings>;
  testAiConnection(): Promise<void>;
  previewAiReview(input: { date: string; selectedKeys: string[] }): Promise<string>;
  platform: string;
  appVersion: string;
  setTheme(theme: 'light' | 'dark'): Promise<void>;
  onFocusComposer(listener: () => void): () => void;
  createLog(input: CreateLogInput): Promise<LogEntry>;
  getLogsByDateRange(range: LogDateRange): Promise<LogEntry[]>;
  searchLogs(input: SearchLogsInput): Promise<SearchLogsResult>;
  getActiveDates(input: CalendarMonth): Promise<Record<string, number>>;
  updateLog(input: UpdateLogInput): Promise<LogEntry | null>;
  deleteLog(input: DeleteLogInput): Promise<boolean>;
  transcribeAudio(input: TranscribeAudioInput): Promise<TranscribeAudioResult>;
  cancelTranscription(): Promise<void>;
  getVoiceModelStatus(): Promise<VoiceModelStatus>;
  importVoiceModel(): Promise<VoiceModelStatus | null>;
  openModelsDir(): Promise<void>;
  generateBrowserHistorySummary(input: GenerateBrowserHistorySummaryInput): Promise<BrowserHistorySummary>;
  exportBackup(): Promise<ExportBackupResult | null>;
  exportMarkdown(): Promise<ExportBackupResult | null>;
  importBackup(): Promise<ImportBackupResult | null>;
  chooseAutoBackupDir(): Promise<string | null>;
  onAutoBackupStatus(listener: (status: Pick<ActivitySettings, 'autoBackupDir' | 'lastAutoBackupAt' | 'autoBackupError'>) => void): () => void;
  getActivitySettings(): Promise<ActivitySettings>;
  getClueAutomationStatus(): Promise<ClueAutomationStatus>;
  updateActivitySettings(input: ActivitySettings): Promise<ActivitySettings>;
  getRecentActivitySessions(limit?: number): Promise<ActivitySession[]>;
  generateActivitySummary(input?: GenerateActivitySummaryInput): Promise<ActivitySummary>;
  onLogsChanged(listener: () => void): () => void;
  searchClues(input: SearchCluesInput): Promise<SearchCluesResult>;
  listClueProjects(): Promise<string[]>;
  listProjectRules(): Promise<ProjectRule[]>;
  saveProjectRule(input: SaveProjectRuleInput): Promise<ProjectRule>;
  deleteProjectRule(input: { id: number }): Promise<boolean>;
  assignClueProject(input: AssignClueProjectInput): Promise<number>;
  updateClue(input: UpdateClueInput): Promise<ActivityClue>;
  saveClueAsLog(input: { id: number }): Promise<LogEntry>;
  importBrowserClues(input: { date: string }): Promise<ImportBrowserCluesResult>;
  getDailyReview(input: { date: string }): Promise<DailyReview>;
  saveDailyReview(input: SaveDailyReviewInput): Promise<LogEntry>;
  exportDailyReview(input: SaveDailyReviewInput): Promise<{ filePath: string } | null>;
};
