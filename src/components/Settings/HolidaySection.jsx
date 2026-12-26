import { useMemo } from 'react';
import { Eye, Sparkles } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { ICONS, previewHoliday } from '../../holidays/HolidayLayer.jsx';
import { upcomingHolidays, holidayPrefs, isPicked, deviceCountry } from '../../holidays/holidays.js';
import { Switch } from './Switch.jsx';
import { FoldRow } from './FoldRow.jsx';

/** Countries whose Mother's Day, Father's Day or Thanksgiving fall on a different day. */
const COUNTRIES = [
  ['US', 'United States'], ['CA', 'Canada'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['AU', 'Australia'],
  ['NZ', 'New Zealand'], ['IN', 'India'], ['MX', 'Mexico'], ['BR', 'Brazil'], ['AR', 'Argentina'], ['FR', 'France'],
  ['DE', 'Germany'], ['IT', 'Italy'], ['ES', 'Spain'], ['PT', 'Portugal'], ['PL', 'Poland'], ['SE', 'Sweden'],
  ['NO', 'Norway'], ['FI', 'Finland'], ['RU', 'Russia'], ['AE', 'UAE'], ['SA', 'Saudi Arabia'], ['EG', 'Egypt'],
  ['NG', 'Nigeria'], ['ZA', 'South Africa'], ['TH', 'Thailand'], ['KR', 'South Korea'], ['JP', 'Japan'],
];
const NAME = Object.fromEntries(COUNTRIES);

const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
function when(h) {
  if (h.start === h.end) return fmt.format(h.start);
  return fmt.formatRange ? fmt.formatRange(h.start, h.end) : `${fmt.format(h.start)} – ${fmt.format(h.end)}`;
}

/**
 * Settings → Holiday looks: all on or off, one switch per holiday (soonest first, with its
 * dates and a preview), and which country's Mother's Day, Father's Day and Thanksgiving to use.
 */
export function HolidaySection() {
  const { state, dispatch } = useFinance();
  const prefs = holidayPrefs(state.settings);
  const list = useMemo(() => upcomingHolidays(new Date(), prefs.country), [prefs.country]);
  const set = (payload) => dispatch({ type: 'UPDATE_SETTINGS', payload });
  const pick = (id, on) => set({ holidayPicks: { ...prefs.picks, [id]: on } });
  const auto = deviceCountry();

  return (
    <section className="space-y-3" aria-labelledby="holiday-looks">
      <h2 id="holiday-looks" className="eyebrow !font-mono px-1">Holiday looks</h2>
      <div className="card p-4 space-y-4">
        <div className="flex items-start gap-4">
          <Sparkles className="w-5 h-5 text-attention shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-foreground">Celebrate with the app</p>
            <p className="text-xs text-muted-foreground mt-1">
              Seasonal touches around each holiday. Off with Reduce Motion.
            </p>
          </div>
          <Switch checked={prefs.on} label="Holiday looks" onChange={(v) => set({ holidayLooks: v })} />
        </div>

        {prefs.on && (
          <FoldRow className="border-t border-border pt-2 -mb-2" title="Choose holidays" value={`${list.filter((h) => isPicked(h, prefs)).length} of ${list.length} on`}>
            <ul className="divide-y divide-border border-y border-border -mx-4" aria-label="Holidays">
              {list.map((h) => {
                const Icon = ICONS[h.icon] ?? Sparkles;
                const on = isPicked(h, prefs);
                return (
                  <li key={h.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="w-8 h-8 rounded-full grid place-items-center shrink-0" style={{ color: h.colors[0], background: `color-mix(in srgb, ${h.colors[0]} 14%, transparent)` }}>
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">{h.name}</div>
                      <div className="text-xs text-muted-foreground">{when(h)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => previewHoliday(h.id)}
                      className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted"
                      aria-label={`Preview ${h.name}`}
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </button>
                    <Switch checked={on} label={h.name} onChange={(v) => pick(h.id, v)} />
                  </li>
                );
              })}
            </ul>

            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="text-foreground">
                Dates for
                <span className="block text-xs text-muted-foreground">Mother’s Day, Father’s Day and Thanksgiving differ by country.</span>
              </span>
              <select
                className="rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground max-w-[45%]"
                value={state.settings.holidayCountry ?? ''}
                onChange={(e) => set({ holidayCountry: e.target.value })}
              >
                <option value="">Automatic ({NAME[auto] ?? auto})</option>
                {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
          </FoldRow>
        )}
      </div>
    </section>
  );
}
