import type { LifeLoggerApi } from '@life-logger/domain';
export { sourceLabels } from '@life-logger/domain';
declare global { interface Window { lifeLogger: LifeLoggerApi } }
export const api = window.lifeLogger;
export type Notify = (text: string, kind?: 'success' | 'error') => void;
export const errorText = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '操作失败，请重试';
export const durationLabel = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分` : minutes > 0 ? `${minutes} 分钟` : `${Math.round(seconds)} 秒`;
};
