import type { CalendarMonth } from '@life-logger/domain';
import { localDateKey } from '@life-logger/shared';

export function countActiveDates(input: CalendarMonth, timestamps: (start: string, end: string) => Iterable<{ created_at: string }>) {
  const { year, month } = input ?? {};
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('日历年月无效');
  }
  const start = new Date(year, month - 1, 1).toISOString();
  const end = new Date(year, month, 1).toISOString();
  const counts: Record<string, number> = {};
  for (const row of timestamps(start, end)) {
    const key = localDateKey(row.created_at);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
