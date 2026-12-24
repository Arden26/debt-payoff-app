/**
 * Holiday dates that can't be worked out on the device, plus one-off world events.
 *
 * Most holidays are calculated in holidays.js (fixed days, "2nd Sunday of May", Easter, and the
 * Hebrew, Islamic and Chinese calendars built into every browser). The few left here follow the
 * Hindu lunar calendar, which browsers don't ship. A monthly Claude routine checks these against
 * current sources and opens a pull request when something needs adding or fixing
 * (docs/HOLIDAYS.md). A holiday with no date for a year is simply skipped that year.
 */

/** When a person or the routine last checked this file against sources (YYYY-MM-DD). */
export const CHECKED = '2026-12-24';

/** Main day of holidays from calendars browsers don't have, by year. */
export const DATED = {
  diwali: { 2026: '2026-11-08', 2027: '2027-10-29', 2028: '2028-10-17' },
  holi: { 2026: '2026-03-04', 2027: '2027-03-22', 2028: '2028-03-11' },
};

/**
 * Corrections for holidays the device calculates (lunar-new-year, ramadan, eid-al-fitr,
 * eid-al-adha). Eid and Ramadan are set by a moon sighting, and browsers' Chinese calendar can
 * be a day off when the new moon is near midnight in Beijing. Only add a date that differs from
 * the calculated one. Shape: { 'eid-al-fitr': { 2027: '2027-03-10' } }
 */
export const OVERRIDES = {
  // Browsers are a day late in 2027 (new moon 23:56 Beijing time) and a day early in 2030.
  'lunar-new-year': { 2027: '2027-02-06', 2030: '2030-02-03' },
};

/**
 * One-off major events around the world (a World Cup, an Olympics opening...). Each shows only
 * between its start and end. Same fields as a holiday in holidays.js, with dates instead of rules:
 * { id, name, greet, effect, icon, colors: [a, b], start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }
 * effect is one of EFFECTS in holidays.js; icon is a key of ICONS in HolidayLayer.jsx.
 */
export const EVENTS = [];
