import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  fmt,
  toISODate,
  todayISO,
  monthISO,
  addMonths,
  addDays,
  daysUntil,
  isSameMonth,
  getRecurringOccurrences,
  nextOccurrence,
  monthlyEquivalent,
  FREQ_DAYS,
} from '../formatters.js';

afterEach(() => vi.useRealTimers());

describe('toISODate / todayISO / monthISO (local calendar)', () => {
  it('formats local components with zero padding', () => {
    expect(toISODate(new Date(2024, 0, 5))).toBe('2024-01-05');
    expect(toISODate(new Date(2024, 11, 31))).toBe('2024-12-31');
  });

  it('does not shift near local midnight regardless of timezone', () => {
    expect(toISODate(new Date(2024, 5, 15, 0, 0, 1))).toBe('2024-06-15');
    expect(toISODate(new Date(2024, 5, 15, 23, 59, 59))).toBe('2024-06-15');
  });

  it('todayISO uses the local date late and early in the day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 0, 1, 23, 59, 30));
    expect(todayISO()).toBe('2024-01-01');
    vi.setSystemTime(new Date(2024, 0, 2, 0, 0, 30));
    expect(todayISO()).toBe('2024-01-02');
  });

  it('monthISO', () => {
    expect(monthISO(new Date(2024, 0, 31, 23, 59))).toBe('2024-01');
    expect(monthISO(new Date(2024, 1, 1, 0, 0))).toBe('2024-02');
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 8, 30, 23, 30));
    expect(monthISO()).toBe('2025-09');
  });
});

describe('addMonths', () => {
  it.each([
    ['2024-01-15', 1, '2024-02-15'],
    ['2024-01-31', 1, '2024-02-29'], // leap year
    ['2023-01-31', 1, '2023-02-28'],
    ['2024-03-31', 1, '2024-04-30'],
    ['2024-01-30', 1, '2024-02-29'],
    ['2024-01-31', 2, '2024-03-31'],
    ['2024-01-31', 3, '2024-04-30'],
    ['2024-11-30', 3, '2025-02-28'],
    ['2024-12-15', 1, '2025-01-15'],
    ['2024-02-29', 12, '2025-02-28'],
    ['2024-02-29', 48, '2028-02-29'],
    ['2024-03-15', -1, '2024-02-15'],
    ['2024-03-31', -1, '2024-02-29'],
    ['2024-01-15', -2, '2023-11-15'],
    ['2024-01-15', 0, '2024-01-15'],
    ['2100-01-31', 1, '2100-02-28'], // 2100 is not a leap year
    ['2000-01-31', 1, '2000-02-29'], // 2000 is
  ])('%s + %i months = %s', (iso, n, out) => {
    expect(addMonths(iso, n)).toBe(out);
  });

  it('does not accumulate clamping drift when applied from the original date', () => {
    expect(addMonths('2024-01-31', 12)).toBe('2025-01-31');
  });
});

describe('addDays', () => {
  it.each([
    ['2024-01-31', 1, '2024-02-01'],
    ['2024-02-28', 1, '2024-02-29'],
    ['2024-02-29', 1, '2024-03-01'],
    ['2023-02-28', 1, '2023-03-01'],
    ['2024-12-31', 1, '2025-01-01'],
    ['2024-01-01', -1, '2023-12-31'],
    ['2024-01-01', 0, '2024-01-01'],
    ['2024-01-01', 366, '2025-01-01'],
  ])('%s + %i days = %s', (iso, n, out) => {
    expect(addDays(iso, n)).toBe(out);
  });

  // Dates chosen around DST transitions in New_York, Berlin, Auckland and Sydney.
  it.each([
    ['2024-03-09', 1, '2024-03-10'],
    ['2024-03-09', 2, '2024-03-11'],
    ['2024-03-10', 1, '2024-03-11'],
    ['2024-11-02', 1, '2024-11-03'],
    ['2024-11-02', 2, '2024-11-04'],
    ['2024-11-03', 1, '2024-11-04'],
    ['2024-03-30', 1, '2024-03-31'],
    ['2024-03-30', 2, '2024-04-01'],
    ['2024-10-26', 1, '2024-10-27'],
    ['2024-10-26', 2, '2024-10-28'],
    ['2024-09-28', 1, '2024-09-29'],
    ['2024-09-28', 2, '2024-09-30'],
    ['2024-04-06', 1, '2024-04-07'],
    ['2024-04-06', 2, '2024-04-08'],
    ['2024-10-05', 1, '2024-10-06'],
    ['2024-10-05', 2, '2024-10-07'],
  ])('DST-safe: %s + %i = %s', (iso, n, out) => {
    expect(addDays(iso, n)).toBe(out);
  });

  it('walking day by day over a full year always advances exactly one calendar day', () => {
    let d = '2024-01-01';
    for (let i = 0; i < 366; i++) {
      const next = addDays(d, 1);
      expect(next > d).toBe(true);
      d = next;
    }
    expect(d).toBe('2025-01-01');
  });
});

describe('daysUntil', () => {
  it('counts calendar days from the local today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 5, 15, 23, 59));
    expect(daysUntil('2024-06-15')).toBe(0);
    expect(daysUntil('2024-06-16')).toBe(1);
    expect(daysUntil('2024-06-14')).toBe(-1);
    expect(daysUntil('2024-07-15')).toBe(30);
  });

  it.each([
    ['2024-03-09', '2024-03-11', 2], // US spring forward
    ['2024-11-02', '2024-11-04', 2], // US fall back
    ['2024-03-30', '2024-04-01', 2], // EU spring forward
    ['2024-10-26', '2024-10-28', 2], // EU fall back
    ['2024-09-28', '2024-09-30', 2], // NZ spring forward
    ['2024-04-06', '2024-04-08', 2], // NZ fall back
    ['2024-10-05', '2024-10-07', 2], // AU fall back / spring forward
  ])('is exact across DST: today %s, target %s -> %i', (today, target, expected) => {
    vi.useFakeTimers();
    const [y, m, d] = today.split('-').map(Number);
    vi.setSystemTime(new Date(y, m - 1, d, 12, 0));
    expect(daysUntil(target)).toBe(expected);
  });
});

describe('isSameMonth', () => {
  it('prefix match, tolerant of missing date', () => {
    expect(isSameMonth('2024-02-29', '2024-02')).toBe(true);
    expect(isSameMonth('2024-03-01', '2024-02')).toBe(false);
    expect(isSameMonth(undefined, '2024-02')).toBeUndefined();
  });
});

describe('nextOccurrence', () => {
  it.each([
    ['weekly', '2024-02-26', '2024-03-04'],
    ['biweekly', '2024-02-26', '2024-03-11'],
    ['monthly', '2024-01-31', '2024-02-29'],
    ['monthly', '2024-12-31', '2025-01-31'],
    ['quarterly', '2024-11-30', '2025-02-28'],
    ['yearly', '2024-02-29', '2025-02-28'],
    ['bogus', '2024-01-15', '2024-02-15'],
  ])('%s from %s -> %s', (frequency, nextDate, out) => {
    expect(nextOccurrence({ frequency, nextDate })).toBe(out);
  });

  it('weekly/biweekly steps over DST are exactly 7/14 days', () => {
    expect(nextOccurrence({ frequency: 'weekly', nextDate: '2024-03-06' })).toBe('2024-03-13');
    expect(nextOccurrence({ frequency: 'biweekly', nextDate: '2024-10-20' })).toBe('2024-11-03');
    expect(nextOccurrence({ frequency: 'biweekly', nextDate: '2024-03-24' })).toBe('2024-04-07');
  });

  it('monthly on the 31st resolves per-month from the original anchor, not by chaining', () => {
    // Chaining clamps permanently (31 -> 29 -> 29 ...); this documents the chained behaviour callers get.
    const feb = nextOccurrence({ frequency: 'monthly', nextDate: '2024-01-31' });
    expect(feb).toBe('2024-02-29');
    expect(nextOccurrence({ frequency: 'monthly', nextDate: feb })).toBe('2024-03-29');
  });
});

describe('getRecurringOccurrences', () => {
  const occ = (frequency, nextDate, ym) => getRecurringOccurrences({ frequency, nextDate }, ym);

  it('returns [] without nextDate', () => {
    expect(getRecurringOccurrences({ frequency: 'monthly' }, '2024-01')).toEqual([]);
    expect(getRecurringOccurrences(null, '2024-01')).toEqual([]);
  });

  describe('monthly', () => {
    it('keeps the same day-of-month', () => {
      expect(occ('monthly', '2024-01-15', '2024-01')).toEqual(['2024-01-15']);
      expect(occ('monthly', '2024-01-15', '2024-07')).toEqual(['2024-07-15']);
      expect(occ('monthly', '2024-01-15', '2025-03')).toEqual(['2025-03-15']);
    });

    it('clamps the 31st to month end every month, without drift', () => {
      const days = ['01','02','03','04','05','06','07','08','09','10','11','12'].map(
        (mm) => occ('monthly', '2024-01-31', `2024-${mm}`)[0]
      );
      expect(days).toEqual([
        '2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31', '2024-06-30',
        '2024-07-31', '2024-08-31', '2024-09-30', '2024-10-31', '2024-11-30', '2024-12-31',
      ]);
      expect(occ('monthly', '2024-01-31', '2025-02')).toEqual(['2025-02-28']);
    });

    it('includes months before the anchor (backwards)', () => {
      expect(occ('monthly', '2024-06-10', '2024-03')).toEqual(['2024-03-10']);
      expect(occ('monthly', '2024-06-10', '2023-12')).toEqual(['2023-12-10']);
    });
  });

  describe('quarterly / yearly', () => {
    it('quarterly hits only every third month', () => {
      expect(occ('quarterly', '2024-01-15', '2024-01')).toEqual(['2024-01-15']);
      expect(occ('quarterly', '2024-01-15', '2024-02')).toEqual([]);
      expect(occ('quarterly', '2024-01-15', '2024-03')).toEqual([]);
      expect(occ('quarterly', '2024-01-15', '2024-04')).toEqual(['2024-04-15']);
      expect(occ('quarterly', '2024-01-15', '2023-10')).toEqual(['2023-10-15']);
      expect(occ('quarterly', '2024-01-15', '2023-11')).toEqual([]);
    });

    it('quarterly clamps 31st', () => {
      expect(occ('quarterly', '2024-01-31', '2024-04')).toEqual(['2024-04-30']);
      expect(occ('quarterly', '2024-01-31', '2024-07')).toEqual(['2024-07-31']);
    });

    it('yearly only in the anniversary month, leap day clamps', () => {
      expect(occ('yearly', '2024-02-29', '2025-02')).toEqual(['2025-02-28']);
      expect(occ('yearly', '2024-02-29', '2028-02')).toEqual(['2028-02-29']);
      expect(occ('yearly', '2024-02-29', '2025-03')).toEqual([]);
      expect(occ('yearly', '2024-07-04', '2030-07')).toEqual(['2030-07-04']);
    });
  });

  describe('weekly / biweekly', () => {
    it('weekly lists every 7th day within the month', () => {
      expect(occ('weekly', '2024-01-03', '2024-01')).toEqual([
        '2024-01-03', '2024-01-10', '2024-01-17', '2024-01-24', '2024-01-31',
      ]);
      expect(occ('weekly', '2024-01-03', '2024-02')).toEqual([
        '2024-02-07', '2024-02-14', '2024-02-21', '2024-02-28',
      ]);
    });

    it('weekly works for months before the anchor', () => {
      expect(occ('weekly', '2024-03-20', '2024-02')).toEqual([
        '2024-02-07', '2024-02-14', '2024-02-21', '2024-02-28',
      ]);
    });

    it('includes the first and last day of the month when aligned', () => {
      expect(occ('weekly', '2024-01-01', '2024-01')[0]).toBe('2024-01-01');
      expect(occ('weekly', '2024-01-25', '2024-01').at(-1)).toBe('2024-01-25');
      expect(occ('weekly', '2024-01-03', '2024-01').at(-1)).toBe('2024-01-31');
    });

    it('biweekly steps exactly 14 days', () => {
      expect(occ('biweekly', '2024-01-05', '2024-01')).toEqual(['2024-01-05', '2024-01-19']);
      expect(occ('biweekly', '2024-01-05', '2024-02')).toEqual(['2024-02-02', '2024-02-16']);
      expect(occ('biweekly', '2024-01-05', '2024-03')).toEqual(['2024-03-01', '2024-03-15', '2024-03-29']);
    });

    it('stays aligned across DST boundaries in March/April/October/November', () => {
      const anchor = '2024-01-05';
      for (const ym of ['2024-03', '2024-04', '2024-10', '2024-11']) {
        const dates = occ('biweekly', anchor, ym);
        expect(dates.length).toBeGreaterThanOrEqual(2);
        for (const d of dates) {
          const [y, m, day] = d.split('-').map(Number);
          const a = Date.UTC(2024, 0, 5);
          const b = Date.UTC(y, m - 1, day);
          expect((b - a) / 86400000 % 14).toBe(0);
          expect(d.startsWith(ym)).toBe(true);
        }
      }
    });

    it('matches repeated nextOccurrence stepping for a full year', () => {
      for (const frequency of ['weekly', 'biweekly']) {
        const start = '2024-01-02';
        const stepped = [];
        let d = start;
        while (d < '2025-01-01') {
          stepped.push(d);
          d = nextOccurrence({ frequency, nextDate: d });
        }
        const viaMonths = [];
        for (let m = 1; m <= 12; m++) {
          viaMonths.push(...occ(frequency, start, `2024-${String(m).padStart(2, '0')}`));
        }
        expect(viaMonths).toEqual(stepped);
      }
    });
  });
});

describe('monthlyEquivalent / FREQ_DAYS', () => {
  it('converts to monthly cost', () => {
    expect(monthlyEquivalent(100, 'monthly')).toBe(100);
    expect(monthlyEquivalent(120, 'yearly')).toBeCloseTo(10);
    expect(monthlyEquivalent(300, 'quarterly')).toBeCloseTo(100);
    expect(monthlyEquivalent(12, 'weekly')).toBeCloseTo(52);
    expect(monthlyEquivalent(1200, 'biweekly')).toBeCloseTo(2600);
    expect(monthlyEquivalent(50, 'unknown')).toBe(50);
  });

  it('FREQ_DAYS has the expected keys', () => {
    expect(FREQ_DAYS.weekly).toBe(7);
    expect(FREQ_DAYS.biweekly).toBe(14);
  });
});

describe('fmt', () => {
  it('formats ISO dates as local calendar dates', () => {
    expect(fmt.date('2024-01-01')).toBe('Jan 1, 2024');
    expect(fmt.dateShort('2024-12-31')).toBe('Dec 31');
    expect(fmt.monthYear('2024-02-29')).toBe('February 2024');
    expect(fmt.monthShort('2024-02-29')).toBe('Feb 24');
  });

  it('currency and percent', () => {
    expect(fmt.currency(1234.5)).toBe('$1,235');
    expect(fmt.currencyExact(1234.5)).toBe('$1,234.50');
    expect(fmt.currency()).toBe('$0');
    expect(fmt.percent(12.6)).toBe('13%');
    expect(fmt.percent()).toBe('0%');
  });
});
