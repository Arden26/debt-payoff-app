import { describe, it, expect } from 'vitest';
import { activeHoliday, upcomingHolidays, holidayPrefs, isPicked, easter, mothersDay, fathersDay, thanksgiving, isoDay, HOLIDAYS, EFFECTS } from '../holidays.js';
import { DATED, OVERRIDES, EVENTS } from '../dated.js';
import { ICONS } from '../HolidayLayer.jsx';

const on = (y, m, d, prefs = {}) => activeHoliday(new Date(y, m - 1, d, 12), prefs)?.id ?? null;
const peakOf = (id, y, country = 'US') => {
  const h = HOLIDAYS.find((x) => x.id === id);
  return h.when(y, country).map(([, , p]) => isoDay(p));
};

describe('holiday dates', () => {
  it('works out Easter', () => {
    expect(isoDay(easter(2026))).toBe('2026-04-05');
    expect(isoDay(easter(2027))).toBe('2027-03-28');
    expect(isoDay(easter(2028))).toBe('2028-04-16');
  });

  it('reads the Hebrew, Islamic and Chinese calendars', () => {
    expect(peakOf('hanukkah', 2026)).toEqual(['2026-12-04']); // first candle the evening of Dec 4
    expect(peakOf('hanukkah', 2027)).toEqual(['2027-12-24']);
    expect(peakOf('ramadan', 2027)).toEqual(['2027-02-08']);
    expect(peakOf('eid-al-fitr', 2027)).toEqual(['2027-03-09']);
    expect(peakOf('eid-al-adha', 2027)).toEqual(['2027-05-16']);
    expect(peakOf('lunar-new-year', 2027)).toEqual(['2027-02-06']);
    expect(peakOf('lunar-new-year', 2028)).toEqual(['2028-01-26']);
  });

  it('follows the country for Mother’s Day, Father’s Day and Thanksgiving', () => {
    expect(isoDay(mothersDay(2027, 'US'))).toBe('2027-05-09');
    expect(isoDay(mothersDay(2027, 'GB'))).toBe('2027-03-07');
    expect(isoDay(mothersDay(2027, 'MX'))).toBe('2027-05-10');
    expect(isoDay(fathersDay(2027, 'US'))).toBe('2027-06-20');
    expect(isoDay(fathersDay(2027, 'AU'))).toBe('2027-09-05');
    expect(isoDay(thanksgiving(2026, 'US'))).toBe('2026-11-26');
    expect(isoDay(thanksgiving(2026, 'CA'))).toBe('2026-10-12');
  });
});

describe('which look shows', () => {
  it('shows Christmas for the days around it and New Year across the year change', () => {
    expect(on(2026, 12, 19)).toBe(null);
    expect(on(2026, 12, 24)).toBe('christmas');
    expect(on(2026, 12, 31)).toBe('new-year');
    expect(on(2027, 1, 1)).toBe('new-year');
    expect(on(2027, 1, 3)).toBe(null);
  });

  it('picks the closer holiday when two overlap (Hanukkah 2027 over Christmas)', () => {
    expect(on(2027, 12, 25)).toBe('christmas');
    expect(on(2027, 12, 28)).toBe('hanukkah');
  });

  it('respects the switch and each pick', () => {
    expect(on(2026, 12, 24, { on: false })).toBe(null);
    expect(on(2026, 12, 24, { picks: { christmas: false } })).toBe(null);
    // Fourth of July is on by default only in the US
    expect(on(2027, 7, 4, { country: 'GB' })).toBe(null);
    expect(on(2027, 7, 4, { country: 'GB', picks: { 'july-4': true } })).toBe('july-4');
    expect(on(2027, 7, 4, { country: 'US' })).toBe('july-4');
  });

  it('reads settings, defaulting to on', () => {
    const p = holidayPrefs({ holidayCountry: 'CA' });
    expect(p.on).toBe(true);
    expect(p.country).toBe('CA');
    expect(holidayPrefs({ holidayLooks: false }).on).toBe(false);
    expect(isPicked(HOLIDAYS.find((h) => h.id === 'thanksgiving'), p)).toBe(true);
  });

  it('lists every holiday once, soonest first', () => {
    const list = upcomingHolidays(new Date(2026, 11, 24), 'US');
    expect(list[0].id).toBe('christmas');
    expect(new Set(list.map((h) => h.id)).size).toBe(list.length);
    for (let i = 1; i < list.length; i++) expect(list[i].start).toBeGreaterThanOrEqual(list[i - 1].start);
  });
});

describe('holiday data', () => {
  it('every holiday has a known look, icon and two colours', () => {
    for (const h of [...HOLIDAYS, ...EVENTS]) {
      expect(EFFECTS, h.id).toContain(h.effect);
      expect(ICONS[h.icon], h.id).toBeTruthy();
      expect(h.colors, h.id).toHaveLength(2);
    }
  });

  it('dated.js dates are real YYYY-MM-DD days in the year they are filed under', () => {
    for (const table of [DATED, OVERRIDES]) {
      for (const [id, years] of Object.entries(table)) {
        expect(HOLIDAYS.some((h) => h.id === id), id).toBe(true);
        for (const [y, d] of Object.entries(years)) {
          expect(d, `${id} ${y}`).toMatch(new RegExp(`^${y}-\\d\\d-\\d\\d$`));
          expect(isoDay(Date.parse(`${d}T00:00:00Z`))).toBe(d);
        }
      }
    }
    for (const e of EVENTS) expect(e.start <= (e.end ?? e.start), e.id).toBe(true);
  });
});
