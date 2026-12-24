# Holiday looks

Seasonal touches layered on Aura and Pulse for a few days around each holiday: a light particle
layer (snow, lights, lanterns...), the style's glow tinted in the holiday's colours, a small icon
in the top bar and a one-time hello. People turn it all off or pick holidays in Settings → Holiday
looks (synced settings `holidayLooks`, `holidayPicks`, `holidayCountry`). Reduce Motion hides the
moving layer.

## Code

- `src/holidays/holidays.js`: the holiday list, date rules and `activeHoliday()`. Fixed days,
  nth-weekday rules, Easter, and the Hebrew, Islamic (Umm al-Qura) and Chinese calendars from
  `Intl`, so most dates are right every year with no updates. Mother's Day, Father's Day and
  Thanksgiving follow the person's country.
- `src/holidays/dated.js`: what the device can't calculate. `DATED` (Diwali, Holi by year),
  `OVERRIDES` (moon-sighting corrections, Chinese-calendar off-by-one years) and `EVENTS` (one-off
  world events with start/end). A missing year just means the holiday is skipped that year.
- `src/holidays/HolidayLayer.jsx` + `holidays.css`: the layer, top-bar badge, preview.
- `src/components/Settings/HolidaySection.jsx`: the Settings section.

## Keeping the list current

A monthly Claude Code routine (scheduled on Arden's account, "FinanceOS holiday list") checks
`dated.js` against current sources and opens a PR for Arden to review when needed:

1. `DATED` has the current and next year for every entry (add years ahead from a reliable
   panchang/calendar source, two sources agreeing).
2. Announced Ramadan/Eid dates (moon sighting) and Lunar New Year: compare with what `Intl`
   calculates (`upcomingHolidays()` in a quick node script) and add an `OVERRIDES` entry only
   where they differ.
3. Big world events in the next three months that most people would recognise (a World Cup,
   the Olympics) go in `EVENTS` with an existing effect and icon.
4. Bump the patch version + changelog only if something a person would notice changed; run
   `npm run verify`; follow the CI cost rules.
