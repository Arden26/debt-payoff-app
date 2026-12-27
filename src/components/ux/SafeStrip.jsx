import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { money } from '../../aura/model.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { todaySpend, dailyHistory, withDayLimit } from '../../utils/dailySpend.js';

const dayName = (date, opts) => new Date(`${date}T00:00:00`).toLocaleDateString('en-US', opts);

/**
 * Safe to spend, pinned right under Today's headline in every style: it is the number you can
 * act on, so it shouldn't sit halfway down the page under the month total. Under it: today's
 * spending against today's limit, and the same for the days before (utils/dailySpend.js).
 */
export function SafeStrip({ model, go, className = '' }) {
  const { state, dispatch, synced } = useFinance();
  const { safe, todayIso } = model;
  const shown = Boolean(safe) && safe.status !== 'none';
  const now = useMemo(() => (shown ? todaySpend(state, { today: todayIso }) : null), [state, todayIso, shown]);
  const limit = now?.limit ?? null;
  const days = useMemo(() => dailyHistory(state, { today: todayIso, limit }), [state, todayIso, limit]);

  // Keep today's limit so this day can be judged later. Only once the cloud copy is in.
  useEffect(() => {
    if (!synced) return;
    const dayLimits = withDayLimit(state.settings?.dayLimits, todayIso, limit);
    if (dayLimits) dispatch({ type: 'UPDATE_SETTINGS', payload: { dayLimits } });
  }, [synced, state.settings?.dayLimits, todayIso, limit, dispatch]);

  if (!shown) return null;
  const day = safe.payday ? dayName(safe.payday.date, { weekday: 'short' }) : null;
  const cap = limit ?? safe.perDay;
  const spent = days.at(-1)?.spent ?? 0;
  const over = spent > cap + 0.005;
  const pct = cap > 0 ? Math.round((spent / cap) * 100) : 0;
  return (
    <div className={`ux-safe is-${safe.status} ${className}`}>
      <button type="button" className="ux-safe-head" onClick={() => go('plan')}>
        <span className="ux-safe-l"><small>{now.safe.label || safe.label}</small><b>{money(cap)}<em> today</em></b></span>
        <span className="ux-safe-r">{day ? `until payday, ${day}` : `for the next ${safe.days} day${safe.days === 1 ? '' : 's'}`}</span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>

      <div className={`ux-day-bar${over ? ' is-over' : ''}`} role="progressbar" aria-label="Spent today"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)} aria-valuetext={`${money(spent)} of ${money(cap)}, ${pct}%`}>
        <i style={{ width: `${over ? 100 : Math.min(100, pct)}%`, '--at': over ? `${(cap / spent) * 100}%` : '100%' }} />
        {over && <span style={{ left: `${(cap / spent) * 100}%` }} title={`Limit ${money(cap)}`} />}
      </div>
      <p className="ux-day-sum">
        <span><b>{money(spent)}</b> spent · {pct}%</span>
        <span className={over ? 'is-over' : ''}>{over ? `${money(spent - cap)} over` : `${money(cap - spent)} left`}</span>
      </p>

      {days.length > 1 && <DayChart days={days} />}
    </div>
  );
}

function says(d, today) {
  const when = d.date === today ? 'Today' : dayName(d.date, { weekday: 'short', month: 'short', day: 'numeric' });
  if (d.limit == null) return `${when}: ${money(d.spent)} spent. No limit saved that day.`;
  return `${when}: ${money(d.spent)} of ${money(d.limit)}, ${d.over ? `${money(d.spent - d.limit)} over` : 'in range'}`;
}

/** A bar a day: how much was spent, coloured by whether it stayed under that day's limit. */
function DayChart({ days }) {
  const [picked, setPicked] = useState(null);
  const today = days.at(-1).date;
  const caps = days.map((d) => d.limit ?? 0);
  // One big purchase shouldn't flatten every other day.
  const top = Math.max(1, ...caps, Math.min(Math.max(...days.map((d) => d.spent)), 3 * Math.max(...caps) || Infinity));
  const height = (n) => `${Math.min(100, (n / top) * 100)}%`;
  const judged = days.filter((d) => d.limit != null);
  const sel = days.find((d) => d.date === picked);
  const summary = judged.length > 1
    ? `In range ${judged.filter((d) => !d.over).length} of ${judged.length} days${judged.length < days.length ? ' · grey: no limit saved' : ''}`
    : 'Each day’s limit is saved from now on. Grey days have none.';
  return (
    <div className="ux-day-chart">
      <ol>
        {days.map((d) => (
          <li key={d.date}>
            <button type="button" aria-label={says(d, today)} aria-pressed={picked === d.date}
              className={d.over == null ? 'is-unknown' : d.over ? 'is-over' : 'is-in'}
              onClick={() => setPicked(picked === d.date ? null : d.date)}>
              <span className="ux-day-col">
                <i style={{ height: d.spent > 0 ? height(d.spent) : '2px' }} />
                {d.limit != null && <u style={{ bottom: height(d.limit) }} />}
              </span>
              <small>{d.date === today ? '•' : dayName(d.date, { weekday: 'narrow' })}</small>
            </button>
          </li>
        ))}
      </ol>
      <p aria-live="polite">{sel ? says(sel, today) : summary}</p>
    </div>
  );
}
