import { contextBridge, ipcRenderer } from 'electron';
import type { ActivitySettings, LifeLoggerApi } from '@life-logger/domain';
const api: LifeLoggerApi = {
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicense: key => ipcRenderer.invoke('license:activate', key),
  openExternal: url => ipcRenderer.invoke('app:openExternal', url),
  openDataDir: () => ipcRenderer.invoke('app:openDataDir'),
  exportDiagnostics: () => ipcRenderer.invoke('app:exportDiagnostics'),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  getAiSettings: () => ipcRenderer.invoke('ai:settings'),
  saveAiSettings: input => ipcRenderer.invoke('ai:saveSettings', input),
  removeAiKey: () => ipcRenderer.invoke('ai:removeKey'),
  testAiConnection: () => ipcRenderer.invoke('ai:test'),
  previewAiReview: input => ipcRenderer.invoke('ai:preview', input),
  platform: process.platform,
  appVersion: ipcRenderer.sendSync('app:getVersion') as string,
  setTheme: theme => ipcRenderer.invoke('app:setTheme', theme),
  onFocusComposer(listener) {
    const callback = () => listener();
    ipcRenderer.on('app:focusComposer', callback);
    return () => ipcRenderer.removeListener('app:focusComposer', callback);
  },
  searchClues: input => ipcRenderer.invoke('clues:search', input),
  listClueProjects: () => ipcRenderer.invoke('projects:list'),
  listProjectRules: () => ipcRenderer.invoke('projects:rules'),
  saveProjectRule: input => ipcRenderer.invoke('projects:saveRule', input),
  deleteProjectRule: input => ipcRenderer.invoke('projects:deleteRule', input),
  assignClueProject: input => ipcRenderer.invoke('projects:assign', input),
  getDailyReview: input => ipcRenderer.invoke('review:get', input),
  saveDailyReview: input => ipcRenderer.invoke('review:save', input),
  exportDailyReview: input => ipcRenderer.invoke('review:export', input),
  updateClue: input => ipcRenderer.invoke('clues:update', input),
  saveClueAsLog: input => ipcRenderer.invoke('clues:save', input),
  importBrowserClues: input => ipcRenderer.invoke('clues:importBrowser', input),
  createLog: input => ipcRenderer.invoke('logs:create', input),
  getLogsByDateRange: input => ipcRenderer.invoke('logs:listByRange', input),
  searchLogs: input => ipcRenderer.invoke('logs:search', input),
  getActiveDates: input => ipcRenderer.invoke('logs:activeDates', input),
  updateLog: input => ipcRenderer.invoke('logs:update', input),
  deleteLog: input => ipcRenderer.invoke('logs:delete', input),
  transcribeAudio: input => ipcRenderer.invoke('voice:transcribe', input),
  cancelTranscription: () => ipcRenderer.invoke('voice:cancel'),
  getVoiceModelStatus: () => ipcRenderer.invoke('voice:modelStatus'),
  importVoiceModel: () => ipcRenderer.invoke('voice:importModel'),
  openModelsDir: () => ipcRenderer.invoke('voice:openModelsDir'),
  generateBrowserHistorySummary: input => ipcRenderer.invoke('browser:generateSummary', input),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  exportMarkdown: () => ipcRenderer.invoke('backup:exportMarkdown'),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  chooseAutoBackupDir: () => ipcRenderer.invoke('backup:chooseDir'),
  onAutoBackupStatus(listener) {
    const callback = (_event: Electron.IpcRendererEvent, status: Pick<ActivitySettings, 'autoBackupDir' | 'lastAutoBackupAt' | 'autoBackupError'>) => listener(status);
    ipcRenderer.on('backup:status', callback);
    return () => ipcRenderer.removeListener('backup:status', callback);
  },
  getActivitySettings: () => ipcRenderer.invoke('activity:getSettings'),
  getClueAutomationStatus: () => ipcRenderer.invoke('clues:getAutomationStatus'),
  updateActivitySettings: input => ipcRenderer.invoke('activity:updateSettings', input),
  getRecentActivitySessions: limit => ipcRenderer.invoke('activity:getRecentSessions', limit),
  generateActivitySummary: input => ipcRenderer.invoke('activity:generateSummary', input),
  onLogsChanged(listener) {
    const callback = () => listener();
    ipcRenderer.on('logs:changed', callback);
    return () => ipcRenderer.removeListener('logs:changed', callback);
  }
};
contextBridge.exposeInMainWorld('lifeLogger', api);
