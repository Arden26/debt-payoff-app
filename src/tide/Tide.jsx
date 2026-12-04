import { useMemo, useState } from 'react';
import { Plus, ArrowDownLeft, ArrowUpRight, ChevronRight, ChevronLeft, CalendarClock } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.jsx';
import { monthISO } from '../utils/formatters.js';
import { suggestLimits } from '../utils/limitSuggest.js';
import { LimitSuggestions } from '../components/Budget/LimitSuggestions.jsx';
import { DebtHealthCard } from '../components/Split/IncomePlan.jsx';
import { Money, CatIcon, hueOf, pctText, useMounted, smoothPath, sample } from '../aura/common.jsx';
import { money, compact, budgetOf } from '../aura/model.js';

/**
 * Tide. The month is a tank of water: what went out rises towards the line that marks what
 * came in. Under the line is calm; over it, the water turns warm. Everything else is glass
 * floating over that water. The frame (dock, sidebar) is in TideShell.jsx.
 */

const WAVE = 'M0 14 Q75 0 150 14 T300 14 T450 14 T600 14 T750 14 T900 14 T1050 14 T1200 14 V60 H0Z';

/** The large page title that every Tide page opens with. */
export function Title({ title, sub, children }) {
  return (
    <div className="td-title">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children}
    </div>
  );
}

// ─── The tank ─────────────────────────────────────────────────────────────────

function Tank({ model }) {
  const on = useMounted(120);
  const { monthIn, monthOut, left, status } = model;
  const LINE = 36; // the "came in" line, % of the tank's height from the bottom
  const ratio = monthIn > 0 ? monthOut / monthIn : monthOut > 0 ? 9 : 0;
  const level = ratio <= 1 ? Math.max(ratio * LINE, monthOut > 0 ? 9 : 4) : Math.min(72, LINE + 12 + Math.min(1, (ratio - 1) / 2) * 22);
  const over = status === 'over';

  return (
    <section className={`td-tank${over ? ' is-over' : ''}`} style={{ '--level': `${on ? level : 0}%`, '--line': `${LINE}%` }}>
      <div className="td-water" aria-hidden="true">
        <svg className="td-wave td-wave-b" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d={WAVE} /></svg>
        <svg className="td-wave td-wave-a" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d={WAVE} /></svg>
        <div className="td-water-body" />
      </div>
      <div className="td-line" aria-hidden="true"><span>Came in {money(monthIn)}</span></div>

      <div className="td-tank-text">
        <p className="td-tank-label">{over ? `Over in ${model.monthName}` : `Left in ${model.monthName}`}</p>
        <p className="td-tank-num"><Money value={over ? -left : left} /></p>
        <p className="td-tank-say">
          {status === 'empty' ? model.detail
            : over ? `More went out than came in. ${model.detail}`
            : model.detail}
        </p>
      </div>
      <div className="td-tank-foot">
        <div><ArrowDownLeft size={16} /><span>In</span><b>{money(monthIn)}</b></div>
        <div><ArrowUpRight size={16} /><span>Out</span><b>{money(monthOut)}</b></div>
      </div>
    </section>
  );
}

// ─── Today ────────────────────────────────────────────────────────────────────

export function Today({ model, go, onAdd }) {
  const { upcoming, needs, budget, debt, recent, goals } = model;
  const top = budget.active.slice(0, 4);
  return (
    <div className="au td">
    <Title title={model.greeting} sub={model.dateLong} />
    <div className="td-grid td-grid-today">
      <Tank model={model} />

      <section className="td-block td-up">
        <header><h2>Coming up</h2>{upcoming.length > 0 && <span>{money(model.dueSoonTotal)} in 2 weeks</span>}</header>
        {model.safe.status !== 'none' && (
          <button className={`td-safe is-${model.safe.status}`} onClick={() => go('plan')}>
            <span><small>Safe to spend today</small><b>{money(model.safe.perDay)}</b></span>
            <span className="td-safe-when">{model.safe.payday ? `until payday, ${new Date(`${model.safe.payday.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}` : `for ${model.safe.days} days`}</span>
            <ChevronRight size={16} />
          </button>
        )}
        {upcoming.length === 0 ? (
          <p className="td-empty"><CalendarClock size={18} />Nothing due in the next two weeks.</p>
        ) : (
          <ol className="td-dates">
            {upcoming.map((r) => (
              <li key={r.id} className={r.days <= 3 ? 'is-soon' : ''}>
                <div className="td-date"><b>{r.dateNum}</b><span>{r.weekday}</span></div>
                <p className="td-date-name">{r.name}</p>
                <p className="td-date-amt">{r.amount != null ? money(r.amount) : ''}</p>
                <p className="td-date-when">{r.when}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      {needs.length > 0 && (
        <section className="td-block td-needs">
          <header><h2>Needs a look</h2><span>{needs.length}</span></header>
          <ul className="td-list">
            {needs.map((n) => (
              <li key={n.key}>
                <button onClick={() => n.go && go(n.go)} disabled={!n.go}>
                  <span className={`td-dot is-${n.tone}`} />
                  <span className="td-list-main"><b>{n.title}</b><small>{n.detail}</small></span>
                  <span className={`td-tag is-${n.tone}`}>{n.tag}</span>
                  {n.go && <ChevronRight size={16} className="td-chev" />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="td-block td-glance-budget">
        <header><h2>Budget</h2><button onClick={() => go('budget')}>See all<ChevronRight size={15} /></button></header>
        {top.length === 0 ? <p className="td-empty">No spending yet this month.</p> : (
          <div className="td-vials">
            {top.map((c) => <Vial key={c.name} c={c} expected={budget.expectedPct} />)}
          </div>
        )}
      </section>

      {debt.has && (
        <section className="td-block td-glance-debt">
          <header><h2>Debt</h2><button onClick={() => go('debt')}>Plan<ChevronRight size={15} /></button></header>
          <div className="td-debt-mini">
            <div>
              <p className="td-mini-num">{money(debt.total)}</p>
              <p className="td-mini-sub">{debt.freeDate ? `Debt-free ${debt.freeDate}, in ${debt.freeIn}` : 'Payments don’t cover the interest yet'}</p>
            </div>
            <Curve curve={debt.curve} height={64} />
          </div>
        </section>
      )}

      <section className="td-block td-recent">
        <header><h2>Latest</h2><button onClick={() => go('transactions')}>All<ChevronRight size={15} /></button></header>
        {recent.length === 0 ? <p className="td-empty">Your transactions show up here. Use the plus button to log the first one.</p> : (
          <ul className="td-list">
            {recent.map((t) => (
              <li key={t.id}>
                <div className="td-row">
                  <span className="td-ico" style={{ '--h': hueOf(t.category) }}><CatIcon name={t.category} type={t.type} size={17} /></span>
                  <span className="td-list-main"><b>{t.name}</b><small>{t.category}, {t.when}</small></span>
                  <span className={`td-amt${t.type === 'income' ? ' is-in' : ''}`}>{t.type === 'income' ? '+' : ''}{money(t.amount, { cents: t.amount % 1 !== 0 })}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SixMonths months={model.sixMonths} />

      {goals.length > 0 && (
        <section className="td-block td-goals">
          <header><h2>Savings</h2><button onClick={() => go('savings')}>Goals<ChevronRight size={15} /></button></header>
          <div className="td-vials">
            {goals.slice(0, 3).map((g) => (
              <div key={g.id} className="td-vial is-goal">
                <div className="td-vial-main">
                  <div className="td-vial-head"><b>{g.name}</b><span>{money(g.saved)}<i> of {money(g.target)}</i></span></div>
                  <div className="td-tube"><div className="td-tube-fill" style={{ width: `${Math.max(3, Math.min(100, g.pct))}%` }} /></div>
                  <p className="td-vial-note">{g.pct >= 100 ? 'Reached' : `${money(g.target - g.saved)} to go`}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>

    <div className="td-classic-row">
      <DebtHealthCard />
    </div>
    </div>
  );
}

/** Six months as pairs of water columns: what came in beside what went out. */
function SixMonths({ months }) {
  const on = useMounted(300);
  const max = Math.max(1, ...months.flatMap((m) => [m.in, m.out]));
  if (!months.some((m) => m.in > 0 || m.out > 0)) return null;
  return (
    <section className="td-block td-six">
      <header><h2>Six months</h2><span className="td-key"><i className="is-in" />In<i className="is-out" />Out</span></header>
      <ol className={on ? 'is-on' : ''}>
        {months.map((m, i) => (
          <li key={m.key} className={m.now ? 'is-now' : ''} style={{ '--i': i }} title={`${m.label}: ${money(m.in)} in, ${money(m.out)} out`}>
            <div className="td-six-bars">
              <span className="is-in" style={{ '--h': `${(m.in / max) * 100}%` }} />
              <span className="is-out" style={{ '--h': `${(m.out / max) * 100}%` }} />
            </div>
            <em>{m.label}</em>
            <small className={m.in - m.out < 0 ? 'is-neg' : ''}>{compact(m.in - m.out, 1000)}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─── Budget ───────────────────────────────────────────────────────────────────

function Tube({ c, expected, delay = 150 }) {
  const on = useMounted(delay);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : c.spent > 0 ? 100 : 0;
  return (
    <div className="td-tube">
      {fill > 0 && <div className="td-tube-fill" style={{ width: `${on ? fill : 0}%` }} />}
      {c.limit > 0 && !c.over && expected != null && <span className="td-tube-now" style={{ left: `${expected}%` }} title="Where an even month would be today" />}
    </div>
  );
}

/** One category on Today: icon, name, amount, tube. */
function Vial({ c, expected }) {
  return (
    <div className={`td-vial is-compact${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}`} style={{ '--h': hueOf(c.name) }}>
      <span className="td-ico"><CatIcon name={c.name} size={17} /></span>
      <div className="td-vial-main">
        <div className="td-vial-head">
          <b>{c.name}</b>
          <span>{money(c.spent)}{c.limit > 0 && <i> of {money(c.limit)}</i>}</span>
        </div>
        <Tube c={c} expected={expected} />
      </div>
      {c.limit > 0 && <span className={`td-tag${c.over ? ' is-bad' : ''}`}>{pctText(c.pct)}</span>}
    </div>
  );
}

/** One category on Budget, with its limit editable in place. */
function Row({ c, i, expected, editing, suggestion, onEdit, onCancel, onSave }) {
  const extra = c.auto && c.spent > c.limit + 0.005; // paid more than the debts need: good
  return (
    <div className={`td-vial${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}${c.spent === 0 && c.limit === 0 ? ' is-quiet' : ''}`} style={{ '--h': hueOf(c.name) }}>
      <span className="td-ico"><CatIcon name={c.name} size={17} /></span>
      <div className="td-vial-main">
        <div className="td-vial-head">
          <b>{c.name}</b>
          <span>{money(c.spent)}{c.limit > 0 && <i> of {money(c.limit)}</i>}</span>
        </div>
        {editing ? (
          <form className="td-limit" onSubmit={(e) => { e.preventDefault(); onSave(new FormData(e.currentTarget).get('limit')); }}>
            <label><span>$</span>
              <input name="limit" type="number" inputMode="decimal" min="0" step="5" defaultValue={c.own || ''} placeholder="0" autoFocus aria-label={`${c.name} monthly limit`}
                onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
            </label>
            {suggestion && suggestion.suggested !== c.own && (
              <button type="button" className="td-limit-use" title={suggestion.reason} onClick={() => onSave(suggestion.suggested)}>Use {money(suggestion.suggested)}</button>
            )}
            <button type="submit" className="td-limit-save">Save</button>
            <button type="button" onClick={onCancel}>Cancel</button>
          </form>
        ) : (
          <>
            <Tube c={c} expected={expected} delay={150 + i * 40} />
            <div className="td-vial-foot">
              <p className="td-vial-note">
                {c.limit === 0 ? (c.spent > 0 ? 'No limit set' : 'Nothing spent')
                  : c.over ? <><strong>{pctText(c.pct)} of the limit.</strong> {money(c.spent - c.limit)} over</>
                  : extra ? `${money(c.spent - c.limit)} extra paid`
                  : c.left < 0.5 ? 'All used' : `${money(c.left)} left, ${Math.round(c.pct)}% used`}{c.auto ? ', from your debts' : ''}
              </p>
              {c.editable && <button onClick={onEdit} aria-label={`${c.own > 0 ? 'Edit' : 'Set'} ${c.name} limit`}>{c.own > 0 ? 'Edit' : 'Set limit'}</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Budget() {
  const { state, dispatch } = useFinance();
  const [month, setMonth] = useState(monthISO(new Date()));
  const [editing, setEditing] = useState(null);
  const b = useMemo(() => budgetOf(state, month), [state, month]);
  const suggestions = useMemo(() => suggestLimits(state), [state]);
  const suggested = useMemo(() => Object.fromEntries(suggestions.rows.map((r) => [r.name, r])), [suggestions]);
  const on = useMounted(120);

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

  const pct = b.totalLimit > 0 ? (b.spentLimited / b.totalLimit) * 100 : 0;
  const over = b.spentLimited > b.totalLimit + 0.005;
  const rows = [...b.active, ...b.quiet.filter((c) => c.editable)];

  return (
    <div className="au td">
      <Title title="Budget" sub={b.isThisMonth ? `${monthName}, day ${new Date().getDate()} of ${b.daysInMonth}` : monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}>
        <div className="td-stepper">
          <button onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
          <span>{monthDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
          <button onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} /></button>
        </div>
      </Title>
      <div className="td-grid td-grid-budget">
        <div className="td-budget-side">
          <section className={`td-block td-budget-sum${over ? ' is-over' : ''}`}>
            {b.hasLimits ? (
              <>
                <p className="td-sum-label">{over ? 'Over your limits by' : 'Left in your limits'}</p>
                <p className="td-sum-num"><Money value={Math.abs(b.totalLimit - b.spentLimited)} /></p>
                <div className="td-tube is-big">
                  <div className="td-tube-fill" style={{ width: `${on ? Math.min(100, pct) : 0}%` }} />
                  {!over && b.expectedPct != null && <span className="td-tube-now" style={{ left: `${b.expectedPct}%` }} />}
                </div>
                <div className="td-sum-foot">
                  <span>{money(b.spentLimited)} of {money(b.totalLimit)}</span>
                  <span>{over ? `${pctText(pct)} used` : `${Math.round(pct)}% used`}</span>
                </div>
              </>
            ) : (
              <>
                <p className="td-sum-label">Spent in {monthName}</p>
                <p className="td-sum-num"><Money value={b.spent} /></p>
                <p className="td-vial-note">No limits set yet. Tap Set limit on a category, or use the suggested ones.</p>
              </>
            )}
            {b.noLimitSpent > 0 && b.hasLimits && (
              <p className="td-sum-extra">Plus {money(b.noLimitSpent)} in categories with no limit.</p>
            )}
          </section>
          <div className="td-classic-slot"><LimitSuggestions suggestions={suggestions} /></div>
        </div>

        <section className="td-block td-budget-list">
          <header><h2>Categories</h2><span>{b.overCats.length > 0 ? `${b.overCats.length} over` : b.hasLimits ? 'All within limits' : 'No limits yet'}</span></header>
          <div className="td-vials is-full">
            {rows.map((c, i) => (
              <Row
                key={`${month}-${c.name}`} c={c} i={i} expected={b.expectedPct}
                editing={editing === c.name} suggestion={suggested[c.name]}
                onEdit={() => setEditing(c.name)} onCancel={() => setEditing(null)} onSave={(v) => save(c.name, v)}
              />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

// ─── Debt ─────────────────────────────────────────────────────────────────────

function Curve({ curve, height = 150, labels }) {
  const on = useMounted(200);
  if (!curve || curve.length < 2) return null;
  const W = 600;
  const H = height;
  const max = Math.max(...curve);
  const pts = sample(curve, 28).map((v, i, a) => [Math.round((i / (a.length - 1)) * W), Math.round(H - 6 - (v / max) * (H - 18))]);
  const line = smoothPath(pts);
  return (
    <svg className={`td-curve${on ? ' is-on' : ''}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} role="img" aria-label="Your balance falling to zero">
      <defs>
        <linearGradient id="td-curve-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--td-tide)" stopOpacity=".5" />
          <stop offset="1" stopColor="var(--td-tide)" stopOpacity=".04" />
        </linearGradient>
      </defs>
      <path className="td-curve-area" d={`${line} L${W},${H} L0,${H}Z`} fill="url(#td-curve-fill)" />
      <path className="td-curve-line" d={line} fill="none" pathLength="1" vectorEffect="non-scaling-stroke" />
      {labels}
    </svg>
  );
}

/** The top of Debt payoff in Tide: the date you're free, and the balance draining to zero. */
export function DebtHero({ model, onAddDebt }) {
  const d = model.debt;
  const sub = d.has ? `${d.debts.length} debt${d.debts.length === 1 ? '' : 's'}, ${d.strategyLabel.toLowerCase()}` : 'Nothing owed';
  const add = <button className="td-pill" onClick={onAddDebt}><Plus size={16} strokeWidth={2.4} />Add debt</button>;
  if (!d.has) {
    return (
      <div className="au td td-debt-hero">
        <Title title="Debt payoff" sub={sub}>{add}</Title>
        <section className="td-block td-free">
          <p className="td-sum-label">Owed</p>
          <p className="td-sum-num">$0</p>
          <p className="td-free-sub">Nothing owed here. Add a debt to see the fastest, cheapest way out of it.</p>
        </section>
      </div>
    );
  }
  return (
    <div className="au td td-debt-hero">
      <Title title="Debt payoff" sub={sub}>{add}</Title>
      <div className="td-grid td-grid-debt">
        <section className="td-block td-free">
          <p className="td-sum-label">{d.freeDate ? 'Debt-free by' : 'Not shrinking yet'}</p>
          <p className="td-sum-num">{d.freeDate ?? money(d.total)}</p>
          <p className="td-free-sub">
            {d.freeDate
              ? <>That’s {d.freeIn} from now, paying {money(d.budget)} a month. Interest along the way: {money(d.interest)}.</>
              : <>At {money(d.budget)} a month the payments don’t cover the interest. Raising the monthly amount turns the tide.</>}
          </p>
          <Curve curve={d.curve} />
          {d.freeDate && <div className="td-curve-ends"><span>Today, {money(d.total)}</span><span>{d.freeDate}, $0</span></div>}
        </section>
        <section className="td-block td-debt-stats">
          <div><span>Owed</span><b><Money value={d.total} /></b></div>
          <div><span>Paid this month</span><b>{money(d.paidThisMonth)}</b></div>
          <div><span>Interest a month</span><b>{money(d.monthlyInterest)}</b></div>
        </section>
      </div>
    </div>
  );
}
