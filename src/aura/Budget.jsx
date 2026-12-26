import { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.jsx';
import { monthISO } from '../utils/formatters.js';
import { suggestLimits } from '../utils/limitSuggest.js';
import { LimitSuggestions } from '../components/Budget/LimitSuggestions.jsx';
import { Money, hueOf, pctText, useMounted } from './common.jsx';
import { money, budgetOf } from './model.js';
import { Hero, Spectrum } from './Today.jsx';

/** Budget in Aura: what's left in your limits, the month as one bar, a line per category. */
export function Budget() {
  const { state, dispatch } = useFinance();
  const [month, setMonth] = useState(monthISO(new Date()));
  const [editing, setEditing] = useState(null);
  const b = useMemo(() => budgetOf(state, month), [state, month]);
  const suggestions = useMemo(() => suggestLimits(state), [state]);
  const suggested = useMemo(() => Object.fromEntries(suggestions.rows.map((r) => [r.name, r])), [suggestions]);

  const step = (dir) => {
    const [y, m] = month.split('-').map(Number);
    setMonth(monthISO(new Date(y, m - 1 + dir, 1)));
    setEditing(null);
  };
  const monthDate = new Date(`${month}-01T00:00:00`);
  const monthName = monthDate.toLocaleDateString('en-US', { month: 'long' });
  const save = (name, value) => {
    dispatch({ type: 'UPDATE_BUDGET_CATEGORY', payload: { name, limit: Math.max(0, parseFloat(value) || 0) } });
    setEditing(null);
  };

  const over = b.spentLimited > b.totalLimit + 0.005;
  const autoLimit = b.active.filter((c) => c.auto && c.limit > 0).reduce((sum, c) => sum + c.limit, 0);
  const spent = b.active.filter((c) => c.spent > 0).sort((a, c) => c.spent - a.spent);
  const day = b.isThisMonth ? ` on day ${new Date().getDate()} of ${b.daysInMonth}` : '';
  const [showQuiet, setShowQuiet] = useState(false);
  const quiet = b.quiet.filter((c) => c.editable && !(c.limit > 0));
  // Categories with nothing spent and no limit wait behind one row (unless they're all there is).
  const fold = b.active.length > 0 && quiet.length > 2;
  const rows = [...b.active, ...b.quiet.filter((c) => c.editable && !(fold && !showQuiet && quiet.includes(c)))];

  return (
    <div className="au au-bespoke" data-tone-local={b.overCats.length ? 'over' : 'ok'}>
      <Hero
        label={b.hasLimits ? (over ? `Over your ${monthName} limits by` : `Left in your ${monthName} limits`) : `Spent in ${monthName}`}
        say={b.hasLimits
          ? `${money(b.spentLimited)} of ${money(b.totalLimit)} used${day}.${autoLimit > 0 ? ` ${money(autoLimit)} of the limits is for debts, set for you.` : ''}${b.noLimitSpent > 0 ? ` ${money(b.noLimitSpent)} more has no limit.` : ''}`
          : 'No limits set yet. Tap Set limit on a category below, or use the suggested ones.'}
        foot={(
          <div className="au-stepper">
            <button onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
            <span>{monthDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
            <button onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} /></button>
          </div>
        )}
      >
        <Money value={b.hasLimits ? Math.abs(b.totalLimit - b.spentLimited) : b.spent} />
      </Hero>

      <div className="au-grid au-grid-one">
        {spent.length > 0 && (
          <section className="au-sec au-spectrum-sec">
            <Spectrum key={month} cats={spent} total={b.spent} big />
            <ul className="au-legend is-inline">
              {spent.slice(0, 6).map((c) => <li key={c.name} style={{ '--h': hueOf(c.name) }}><i /><span>{c.name}</span></li>)}
            </ul>
          </section>
        )}

        <section className="au-sec">
          <header><h2>Categories</h2><span>{b.overCats.length ? `${b.overCats.length} over` : b.hasLimits ? 'All within limits' : 'No limits yet'}</span></header>
          <ul className="au-cats">
            {rows.map((c, i) => (
              <Cat
                key={`${month}-${c.name}`} c={c} i={i} expected={b.expectedPct}
                editing={editing === c.name} suggestion={suggested[c.name]}
                onEdit={() => setEditing(c.name)} onCancel={() => setEditing(null)} onSave={(v) => save(c.name, v)}
              />
            ))}
          </ul>
          {fold && (
            <button type="button" className="ux-fold ux-more-cats" aria-expanded={showQuiet} onClick={() => setShowQuiet((v) => !v)}>
              <span>{showQuiet ? 'Hide' : 'Show'} {quiet.length} with nothing spent</span>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
          )}
        </section>

        <div className="au-classic-slot"><LimitSuggestions suggestions={suggestions} /></div>
      </div>
    </div>
  );
}

function Cat({ c, i, expected, editing, suggestion, onEdit, onCancel, onSave }) {
  const on = useMounted(200 + i * 40);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 0;
  const extra = c.auto && c.spent > c.limit + 0.005; // paid more than the debts need: good
  return (
    <li className={`${c.over ? 'is-over' : ''}${c.limit > 0 ? '' : ' is-open'}${c.spent === 0 && c.limit === 0 ? ' is-quiet' : ''}`} style={{ '--h': hueOf(c.name) }}>
      <div className="au-cat-head">
        <b>{c.name}</b>
        <span>{money(c.spent)}{c.limit > 0 && <small> / {money(c.limit)}</small>}</span>
      </div>
      {editing ? (
        <form className="au-limit" onSubmit={(e) => { e.preventDefault(); onSave(new FormData(e.currentTarget).get('limit')); }}>
          <label><span>$</span>
            <input name="limit" type="number" inputMode="decimal" min="0" step="5" defaultValue={c.own || ''} placeholder="0" autoFocus aria-label={`${c.name} monthly limit`}
              onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
          </label>
          {suggestion && suggestion.suggested !== c.own && (
            <button type="button" className="au-limit-use" title={suggestion.reason} onClick={() => onSave(suggestion.suggested)}>Use {money(suggestion.suggested)}</button>
          )}
          <button type="submit" className="au-limit-save">Save</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </form>
      ) : (
        <>
          <div className="au-track">
            {c.limit > 0 && <div className="au-fill" style={{ width: `${on ? fill : 0}%` }} />}
            {c.limit > 0 && !c.over && expected != null && <i style={{ left: `${expected}%` }} />}
          </div>
          <div className="au-cat-foot">
            <p>
              {c.limit === 0 ? (c.spent > 0 ? 'No limit' : 'Nothing spent')
                : c.over ? `${pctText(c.pct)} of the limit, ${money(c.spent - c.limit)} over`
                : extra ? `${money(c.spent - c.limit)} extra paid`
                : c.left < 0.5 ? 'All used' : `${money(c.left)} left`}{c.auto ? ', from your debts' : ''}
            </p>
            {c.editable && <button onClick={onEdit} aria-label={`${c.own > 0 ? 'Edit' : 'Set'} ${c.name} limit`}>{c.own > 0 ? 'Edit' : 'Set limit'}</button>}
          </div>
        </>
      )}
    </li>
  );
}
