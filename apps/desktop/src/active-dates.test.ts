import { describe, expect, it } from 'vitest';
import { countActiveDates } from '../../../packages/storage/src/active-dates';

describe('active dates by local calendar month', () => {
  it('counts multiple records on a day and uses a half-open range across New Year', () => {
    const stamps = [
      new Date(2024, 10, 30, 23, 59), new Date(2024, 11, 1), new Date(2024, 11, 1, 23, 59),
      new Date(2024, 11, 31, 23, 59, 59, 999), new Date(2025, 0, 1)
    ].map(date => ({ created_at: date.toISOString() }));
    const counts = countActiveDates({ year: 2024, month: 12 }, (start, end) => {
      expect(start).toBe(new Date(2024, 11, 1).toISOString());
      expect(end).toBe(new Date(2025, 0, 1).toISOString());
      return stamps.filter(row => row.created_at >= start && row.created_at < end);
    });
    expect(counts).toEqual({ '2024-12-01': 2, '2024-12-31': 1 });
  });

  it('accepts empty leap months and rejects invalid IPC arguments', () => {
    expect(countActiveDates({ year: 2024, month: 2 }, (_start, end) => {
      expect(end).toBe(new Date(2024, 2, 1).toISOString());
      return [];
    })).toEqual({});
    for (const month of [0, 1.5, 13, NaN]) {
      expect(() => countActiveDates({ year: 2026, month }, () => [])).toThrow('年月无效');
    }
  });
});
