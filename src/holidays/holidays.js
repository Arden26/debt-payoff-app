import { DATED, OVERRIDES, EVENTS } from './dated.js';

/**
 * Holiday looks: which holiday (if any) is on today, for this person.
 *
 * Every date is worked out on the device, so it is right every year and offline:
 * fixed days, "nth weekday" rules, Easter, and the Hebrew, Islamic (Umm al-Qura) and Chinese
 * calendars that browsers ship in Intl. Diwali and Holi come from dated.js. Mother's Day,
 * Father's Day and Thanksgiving follow the person's country.
 *
 * Settings (synced): holidayLooks (false = all off; missing = on), holidayPicks { id: boolean }
 * (overrides a holiday's default), holidayCountry ('' or missing = from the device language).
 */

const DAY = 86400000;
/** A calendar day as a UTC midnight timestamp, so day maths never trips on daylight saving. */
export const dayOf = (y, m, d) => Date.UTC(y, m - 1, d);
const add = (t, days) => t + days * DAY;
/** Today (or a Date) in the person's own time zone, as a UTC-midnight day. */
export const localDay = (date = new Date()) => dayOf(date.getFullYear(), date.getMonth() + 1, date.getDate());
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
const parseIso = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return y && m && d ? dayOf(y, m, d) : null;
};

/** The nth weekday (0 = Sunday) of a month; n = -1 is the last one. */
export function nthWeekday(y, month, weekday, n) {
  if (n > 0) {
    const first = dayOf(y, month, 1);
    const shift = (weekday - new Date(first).getUTCDay() + 7) % 7;
    return add(first, shift + (n - 1) * 7);
  }
  const last = dayOf(y, month + 1, 0);
  const back = (new Date(last).getUTCDay() - weekday + 7) % 7;
  return add(last, -back);
}

/** Western Easter Sunday (anonymous Gregorian algorithm). */
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return dayOf(y, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
}

// ── Other calendars (Intl) ────────────────────────────────────────────────────

const calCache = new Map();
/**
 * Each day of a Gregorian year in another calendar: [{ t, month, day }]. month is a number for
 * the Islamic and Chinese calendars and the English month name for the Hebrew one.
 * Empty when the browser lacks that calendar (then those holidays are skipped).
 */
function yearIn(cal, y) {
  const key = `${cal}:${y}`;
  if (calCache.has(key)) return calCache.get(key);
  let out = [];
  try {
    const f = new Intl.DateTimeFormat(`en-u-ca-${cal}`, { timeZone: 'UTC', month: cal === 'hebrew' ? 'long' : 'numeric', day: 'numeric' });
    if (f.resolvedOptions().calendar !== cal) throw new Error('no calendar');
    for (let t = dayOf(y, 1, 1); t < dayOf(y + 1, 1, 1); t += DAY) {
      const parts = f.formatToParts(new Date(t));
      const month = parts.find((p) => p.type === 'month')?.value ?? '';
      const day = Number(parts.find((p) => p.type === 'day')?.value);
      out.push({ t, month: /^\d+$/.test(month) ? Number(month) : month, day });
    }
  } catch {
    out = [];
  }
  calCache.set(key, out);
  return out;
}
/** Every day in Gregorian year y that is `month`/`day` in calendar `cal`. */
const daysIn = (cal, y, month, day) => yearIn(cal, y).filter((d) => d.month === month && d.day === day).map((d) => d.t);

// ── Country rules ─────────────────────────────────────────────────────────────

const ARAB = ['AE', 'BH', 'DZ', 'EG', 'IQ', 'JO', 'KW', 'LB', 'LY', 'MA', 'OM', 'PS', 'QA', 'SA', 'SD', 'SY', 'TN', 'YE'];
/** Mother's Day, by country. Default: 2nd Sunday of May (US, Canada, Australia, most of the world). */
export function mothersDay(y, country) {
  if (['GB', 'IE', 'NG'].includes(country)) return add(easter(y), -21); // Mothering Sunday
  if (ARAB.includes(country)) return dayOf(y, 3, 21);
  if (['MX', 'GT', 'SV'].includes(country)) return dayOf(y, 5, 10);
  if (['ES', 'PT', 'HU', 'LT'].includes(country)) return nthWeekday(y, 5, 0, 1);
  if (country === 'FR') {
    const t = nthWeekday(y, 5, 0, -1);
    return t === add(easter(y), 49) ? add(t, 7) : t; // moves a week when it falls on Pentecost
  }
  if (country === 'PL') return dayOf(y, 5, 26);
  if (country === 'TH') return dayOf(y, 8, 12);
  if (country === 'KR') return dayOf(y, 5, 8);
  if (country === 'AR') return nthWeekday(y, 10, 0, 3);
  if (country === 'RU') return nthWeekday(y, 11, 0, -1);
  return nthWeekday(y, 5, 0, 2);
}
/** Father's Day, by country. Default: 3rd Sunday of June (US, UK, Canada, India and many more). */
export function fathersDay(y, country) {
  if (['AU', 'NZ', 'FJ', 'PG'].includes(country)) return nthWeekday(y, 9, 0, 1);
  if (country === 'DE') return add(easter(y), 39); // Ascension Day
  if (['IT', 'ES', 'PT', 'HR', 'BO'].includes(country)) return dayOf(y, 3, 19);
  if (country === 'BR') return nthWeekday(y, 8, 0, 2);
  if (['SE', 'NO', 'FI', 'EE', 'IS'].includes(country)) return nthWeekday(y, 11, 0, 2);
  if (country === 'TH') return dayOf(y, 12, 5);
  if (country === 'KR') return dayOf(y, 5, 8);
  if (ARAB.includes(country)) return dayOf(y, 6, 21);
  return nthWeekday(y, 6, 0, 3);
}
/** Thanksgiving: Canada's 2nd Monday of October, else the US 4th Thursday of November. */
export const thanksgiving = (y, country) => (country === 'CA' ? nthWeekday(y, 10, 1, 2) : nthWeekday(y, 11, 4, 4));

// ── The holidays ──────────────────────────────────────────────────────────────

/** How each look moves (holidays.css). */
export const EFFECTS = ['snow', 'lights', 'stars', 'hearts', 'leaves', 'petals', 'fireworks', 'lanterns', 'bats', 'colors', 'confetti'];

/**
 * span(peak, before, after) → [start, end, peak]. `when(y, country)` returns the spans that
 * START in Gregorian year y. `countries` = where it's on by default (others can still turn it on).
 */
const span = (peak, before = 0, after = 0) => [add(peak, -before), add(peak, after), peak];
const dated = (id, y) => {
  const t = parseIso(DATED[id]?.[y]);
  return t == null ? [] : [t];
};
const override = (id, y, calculated) => {
  const t = parseIso(OVERRIDES[id]?.[y]);
  return t == null ? calculated : [t];
};

export const HOLIDAYS = [
  { id: 'new-year', name: 'New Year', greet: 'Happy New Year', effect: 'fireworks', icon: 'party', colors: ['#FFC94D', '#A58BFF'], when: (y) => [span(dayOf(y, 12, 31), 0, 1)] },
  { id: 'lunar-new-year', name: 'Lunar New Year', greet: 'Happy Lunar New Year', effect: 'lanterns', icon: 'lantern', colors: ['#F0443A', '#FFB84D'], when: (y) => override('lunar-new-year', y, daysIn('chinese', y, 1, 1)).map((t) => span(t, 1, 3)) },
  { id: 'valentines', name: 'Valentine’s Day', greet: 'Happy Valentine’s Day', effect: 'hearts', icon: 'heart', colors: ['#FF5C8A', '#FFB3C7'], when: (y) => [span(dayOf(y, 2, 14), 1, 0)] },
  { id: 'womens-day', name: 'Women’s Day', greet: 'Happy International Women’s Day', effect: 'petals', icon: 'flower', colors: ['#A35CFF', '#FF9AD5'], when: (y) => [span(dayOf(y, 3, 8))] },
  { id: 'ramadan', name: 'Ramadan', greet: 'Ramadan Mubarak', effect: 'stars', icon: 'moon', colors: ['#4B5BD6', '#E8C66A'], when: (y) => override('ramadan', y, daysIn('islamic-umalqura', y, 9, 1)).map((t) => span(t, 0, 28)) },
  { id: 'eid-al-fitr', name: 'Eid al-Fitr', greet: 'Eid Mubarak', effect: 'lanterns', icon: 'moon', colors: ['#E8B84A', '#2FAF85'], when: (y) => override('eid-al-fitr', y, daysIn('islamic-umalqura', y, 10, 1)).map((t) => span(t, 1, 2)) },
  { id: 'holi', name: 'Holi', greet: 'Happy Holi', effect: 'colors', icon: 'palette', colors: ['#FF4FA3', '#FFC233'], when: (y) => dated('holi', y).map((t) => span(t, 1, 0)) },
  { id: 'easter', name: 'Easter', greet: 'Happy Easter', effect: 'petals', icon: 'egg', colors: ['#F7B4D2', '#9FD9B8'], when: (y) => [span(easter(y), 2, 1)] },
  { id: 'earth-day', name: 'Earth Day', greet: 'Happy Earth Day', effect: 'leaves', icon: 'globe', colors: ['#38B26B', '#4AA3E8'], leaf: 'green', when: (y) => [span(dayOf(y, 4, 22))] },
  { id: 'mothers-day', name: 'Mother’s Day', greet: 'Happy Mother’s Day', effect: 'petals', icon: 'flower', colors: ['#FF7FA8', '#FFC4A3'], when: (y, c) => [span(mothersDay(y, c), 1, 0)] },
  { id: 'eid-al-adha', name: 'Eid al-Adha', greet: 'Eid al-Adha Mubarak', effect: 'stars', icon: 'moon', colors: ['#E8B84A', '#2FAF85'], when: (y) => override('eid-al-adha', y, daysIn('islamic-umalqura', y, 12, 10)).map((t) => span(t, 1, 3)) },
  { id: 'fathers-day', name: 'Father’s Day', greet: 'Happy Father’s Day', effect: 'confetti', icon: 'gift', colors: ['#3E7BFA', '#5ED1C4'], when: (y, c) => [span(fathersDay(y, c), 1, 0)] },
  { id: 'july-4', name: 'Fourth of July', greet: 'Happy Fourth of July', effect: 'fireworks', icon: 'flag', colors: ['#E8414B', '#3E6BFA'], countries: ['US'], when: (y) => [span(dayOf(y, 7, 4), 1, 0)] },
  { id: 'diwali', name: 'Diwali', greet: 'Happy Diwali', effect: 'lights', icon: 'flame', colors: ['#FF9A2E', '#FFD15C'], when: (y) => dated('diwali', y).map((t) => span(t, 2, 2)) },
  { id: 'halloween', name: 'Halloween', greet: 'Happy Halloween', effect: 'bats', icon: 'ghost', colors: ['#FF7A1A', '#8E4BFF'], when: (y) => [span(dayOf(y, 10, 31), 2, 0)] },
  { id: 'thanksgiving', name: 'Thanksgiving', greet: 'Happy Thanksgiving', effect: 'leaves', icon: 'leaf', colors: ['#E3762B', '#B5452B'], countries: ['US', 'CA'], when: (y, c) => [span(thanksgiving(y, c), 1, c === 'CA' ? 0 : 1)] },
  { id: 'hanukkah', name: 'Hanukkah', greet: 'Happy Hanukkah', effect: 'lights', icon: 'menorah', colors: ['#3F7BE8', '#BFD3FF'], light: 'blue', when: (y) => daysIn('hebrew', y, 'Kislev', 25).map((t) => [add(t, -1), add(t, 7), add(t, -1)]) },
  { id: 'christmas', name: 'Christmas', greet: 'Merry Christmas', effect: 'snow', icon: 'tree', colors: ['#E0464F', '#2F9E6B'], when: (y) => [span(dayOf(y, 12, 25), 5, 1)] },
];

/** One-off events from dated.js, in the same shape. */
const events = () => EVENTS.flatMap((e) => {
  const start = parseIso(e.start), end = parseIso(e.end ?? e.start);
  if (start == null || end == null || !EFFECTS.includes(e.effect)) return [];
  return [{ ...e, event: true, when: (y) => (new Date(start).getUTCFullYear() === y ? [[start, end, start]] : []) }];
});

export const allHolidays = () => [...HOLIDAYS, ...events()];
export const holidayById = (id) => allHolidays().find((h) => h.id === id) ?? null;

// ── The person's choices ──────────────────────────────────────────────────────

/** Two-letter country from the device language ("en-GB" → GB), US when it can't tell. */
export function deviceCountry() {
  try {
    const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
    for (const l of langs) {
      const region = new Intl.Locale(l).maximize().region;
      if (region && /^[A-Z]{2}$/.test(region)) return region;
    }
  } catch { /* old browser */ }
  return 'US';
}

/** { on, picks, country } from synced settings. */
export function holidayPrefs(settings = {}) {
  return {
    on: settings.holidayLooks !== false,
    picks: settings.holidayPicks && typeof settings.holidayPicks === 'object' ? settings.holidayPicks : {},
    country: /^[A-Z]{2}$/.test(settings.holidayCountry ?? '') ? settings.holidayCountry : deviceCountry(),
  };
}

/** Is this holiday turned on for this person? */
export function isPicked(h, { picks = {}, country = 'US' } = {}) {
  if (typeof picks[h.id] === 'boolean') return picks[h.id];
  return !h.countries || h.countries.includes(country);
}

/** Every [start, end, peak] of a holiday that touches year y (spans can cross New Year). */
function spansAround(h, y, country) {
  return [y - 1, y, y + 1].flatMap((yy) => h.when(yy, country));
}

/**
 * The holiday showing on a day, or null. When two overlap (Hanukkah and Christmas), the one
 * whose main day is closest wins.
 * @returns {null | (typeof HOLIDAYS[number] & { start: number, end: number, peak: number })}
 */
export function activeHoliday(date = new Date(), prefs = {}) {
  const { on = true, country = 'US' } = prefs;
  if (!on) return null;
  const t = localDay(date);
  let best = null;
  for (const h of allHolidays()) {
    if (!isPicked(h, prefs)) continue;
    for (const [start, end, peak] of spansAround(h, new Date(t).getUTCFullYear(), country)) {
      if (t < start || t > end) continue;
      if (!best || Math.abs(t - peak) < Math.abs(t - best.peak)) best = { ...h, start, end, peak };
    }
  }
  return best;
}

/** The next time each holiday shows (from today), soonest first: [{ ...holiday, start, end, peak }]. */
export function upcomingHolidays(date = new Date(), country = 'US') {
  const t = localDay(date);
  const y = new Date(t).getUTCFullYear();
  return allHolidays().flatMap((h) => {
    const next = [y, y + 1].flatMap((yy) => h.when(yy, country)).filter(([, end]) => end >= t).sort((a, b) => a[0] - b[0])[0];
    return next ? [{ ...h, start: next[0], end: next[1], peak: next[2] }] : [];
  }).sort((a, b) => a.start - b.start);
}
