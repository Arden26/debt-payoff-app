import { isSpending } from '../utils/spending.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, ArrowDownLeft, ArrowUpRight, ChevronRight, ChevronLeft, CalendarClock, TrendingUp, TrendingDown,
  Sparkles, AlertTriangle, Zap, Info, ChevronDown,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.jsx';
import { todayLimit } from '../utils/dailySpend.js';
import { monthISO, addDays } from '../utils/formatters.js';
import { suggestLimits } from '../utils/limitSuggest.js';
import { simulatePayoff } from '../utils/debtCalc.js';
import { LimitSuggestions } from '../components/Budget/LimitSuggestions.jsx';
import { reducedMotion } from '../lib/motion.js';
import { haptic } from '../lib/native.js';
import { CatIcon, hueOf, pctText, useMounted, smoothPath, sample } from '../aura/common.jsx';
import { money, budgetOf } from '../aura/model.js';
import { SafeStrip } from '../components/ux/SafeStrip.jsx';
import { PayLink } from '../components/Shared/PayLink.jsx';
import { DebtPayments } from '../components/ux/DebtPayments.jsx';
import { PayCheck } from '../components/ux/PayCheck.jsx';
import { SetupCard } from '../components/ux/SetupCard.jsx';
import { useMore } from '../components/ux/useMore.jsx';

/**
 * Pulse. Built like a modern savings app: one large balance that rolls into place digit by
 * digit, a small status pill under it, two clear actions, then quiet white cards. Numbers that
 * grow with time (interest) tick live, and every chart can be scrubbed with a finger to read
 * any day. The frame (tab capsule, sidebar) is in PulseShell.jsx.
 */

// ─── Numbers that move ────────────────────────────────────────────────────────

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * A dollar amount whose digits roll into place like a counter, the cents set smaller.
 * Re-rolls when the value changes. Screen readers get the plain amount.
 */
export function Roll({ value, cents = true, negative = false, className = '' }) {
  const on = useMounted(90);
  const still = reducedMotion();
  const text = money(Math.abs(Number(value) || 0), { cents });
  const [whole, dec] = text.split('.');
  const label = `${negative ? '−' : ''}${text}`;
  let k = 0;
  const chars = (str, small) => [...str].map((ch, i) => {
    if (!/\d/.test(ch)) return <span key={`${small ? 'd' : 'w'}${i}`} className="ps-roll-sym">{ch}</span>;
    k += 1;
    return (
      <span key={`${small ? 'd' : 'w'}${i}`} className="ps-roll-col" style={{ '--d': on || still ? Number(ch) : 0, '--k': k }}>
        <span>{DIGITS.map((d) => <span key={d}>{d}</span>)}</span>
      </span>
    );
  });
  return (
    <span className={`ps-roll ${className}`} role="text" aria-label={label}>
      <span aria-hidden="true" className="ps-roll-inner">
        {negative && <span className="ps-roll-sym">−</span>}
        {chars(whole, false)}
        {dec != null && <span className="ps-roll-dec">.{chars(dec, true)}</span>}
      </span>
    </span>
  );
}

/** A value that keeps growing every moment: `base` now, plus `perSecond` for each second that passes. */
function useLive(base, perSecond) {
  const [now, setNow] = useState(() => Date.now());
  const start = useRef(Date.now());
  useEffect(() => {
    if (!(perSecond > 0)) return undefined;
    if (reducedMotion()) return undefined; // hold still rather than tick
    const id = setInterval(() => setNow(Date.now()), 80);
    return () => clearInterval(id);
  }, [perSecond]);
  return base + perSecond * ((now - start.current) / 1000);
}

/** Interest piling up on your debts today, to six decimals, ticking as you watch. */
function InterestTicker({ monthlyInterest, daysInMonth }) {
  const perDay = monthlyInterest / Math.max(28, daysInMonth || 30);
  const d = new Date();
  const secondsToday = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  const v = useLive((perDay * secondsToday) / 86400, perDay / 86400);
  const [w, f = ''] = v.toFixed(6).split('.');
  return (
    <span className="ps-tick" role="text" aria-label={`${money(v, { cents: true })} so far today`}>
      <span aria-hidden="true">${Number(w).toLocaleString('en-US')}.<b>{f.slice(0, 2)}</b><i>{f.slice(2)}</i></span>
    </span>
  );
}

// ─── A chart you can scrub ────────────────────────────────────────────────────

/**
 * A smooth line over `length` slots, with a soft fill under it. Drag a finger (or move the
 * pointer) across it to read any point: onScrub gets the index, or null when you let go.
 * - series: values for the first slots (the rest stay empty, for "so far this month").
 * - ghost: a second, dashed line (a projection, or the plan before a change).
 * - line: a level drawn across (what came in).
 */
function ScrubChart({ series, ghost, length, line, height = 150, onScrub, label, id }) {
  const on = useMounted(220);
  const ref = useRef(null);
  const [at, setAt] = useState(null);
  const W = 600;
  const H = height;
  const n = Math.max(2, length || series.length);
  const max = Math.max(1, line || 0, ...series, ...(ghost || [])) * 1.08;
  const x = (i) => 10 + (i / (n - 1)) * (W - 20);
  const y = (v) => Math.round(H - 8 - (v / max) * (H - 20));
  const pts = series.map((v, i) => [Math.round(x(i)), y(v)]);
  const path = smoothPath(pts.length > 60 ? sample(pts, 60) : pts);
  const ghostPts = ghost ? ghost.map((v, i) => (v == null ? null : [Math.round(x(i)), y(v)])).filter(Boolean) : [];
  const ghostPath = ghostPts.length > 1 ? smoothPath(ghostPts.length > 60 ? sample(ghostPts, 60) : ghostPts) : '';
  const last = pts[pts.length - 1];

  const pick = (e) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.max(0, Math.min(series.length - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))));
    if (i !== at) { setAt(i); onScrub?.(i); if (e.pointerType === 'touch') haptic(); }
  };
  const leave = () => { setAt(null); onScrub?.(null); };
  const p = at != null ? pts[at] : null;

  if (series.length < 1) return null;
  return (
    <div
      ref={ref}
      className={`ps-chart${on ? ' is-on' : ''}${p ? ' is-scrub' : ''}`}
      style={{ height }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); pick(e); }}
      onPointerMove={(e) => { if (e.pointerType !== 'touch' || e.buttons) pick(e); }}
      onPointerUp={(e) => { if (e.pointerType === 'touch') leave(); }}
      onPointerLeave={leave}
      onPointerCancel={leave}
      role="img"
      aria-label={label}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--ps-accent)" stopOpacity=".28" />
            <stop offset="1" stopColor="var(--ps-accent)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}-line`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--ps-line-a)" />
            <stop offset=".6" stopColor="var(--ps-line-b)" />
            <stop offset="1" stopColor="var(--ps-line-c)" />
          </linearGradient>
        </defs>
        {line > 0 && <line className="ps-chart-level" x1="0" x2={W} y1={y(line)} y2={y(line)} vectorEffect="non-scaling-stroke" />}
        {ghostPath && <path className="ps-chart-ghost" d={ghostPath} fill="none" vectorEffect="non-scaling-stroke" />}
        {pts.length > 1 && <path className="ps-chart-area" d={`${path} L${last[0]},${H} L${pts[0][0]},${H}Z`} fill={`url(#${id}-fill)`} />}
        {pts.length > 1 && <path className="ps-chart-line" d={path} fill="none" stroke={`url(#${id}-line)`} pathLength="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {line > 0 && <span className="ps-chart-level-label" style={{ top: `${(y(line) / H) * 100}%` }}>Came in</span>}
      {!p && last && <span className="ps-chart-dot is-end" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%` }} />}
      {p && (
        <>
          <span className="ps-chart-hair" style={{ left: `${(p[0] / W) * 100}%` }} />
          <span className="ps-chart-dot" style={{ left: `${(p[0] / W) * 100}%`, top: `${(p[1] / H) * 100}%` }} />
        </>
      )}
    </div>
  );
}

/** A pill switch whose highlight slides between options. */
function Segmented({ options, value, onChange, label }) {
  const i = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div className="ps-seg" role="tablist" aria-label={label} style={{ '--i': i, '--n': options.length }}>
      <span className="ps-seg-ind" aria-hidden="true" />
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} onClick={() => { onChange(o.id); haptic(); }}>{o.label}</button>
      ))}
    </div>
  );
}

// ─── Today ────────────────────────────────────────────────────────────────────

function statusPill(model) {
  const { status, monthIn, monthOut, perDay, left } = model;
  if (status === 'empty') return { tone: 'calm', Icon: Sparkles, text: 'Log your first one to start' };
  if (status === 'over') return { tone: 'bad', Icon: TrendingDown, text: `${money(-left)} more out than in` };
  const share = monthIn > 0 ? Math.round((monthOut / monthIn) * 100) : 0;
  if (status === 'tight') return { tone: 'warn', Icon: AlertTriangle, text: `${share}% of income spent` };
  return { tone: 'good', Icon: TrendingUp, text: `About ${money(perDay)} a day to spend` };
}

function Hero({ model, onAdd }) {
  const { status, left, monthName } = model;
  const pill = statusPill(model);
  const over = status === 'over';
  return (
    <section className="ps-hero">
      <p className="ps-hero-label">{over ? `Over in ${monthName}` : `Left in ${monthName}`}</p>
      <Roll value={left} negative={over} className="ps-hero-num" />
      <p className={`ps-pill is-${pill.tone}`}><pill.Icon size={15} strokeWidth={2.4} />{pill.text}</p>
      <div className="ps-actions">
        <button className="ps-btn is-solid" onClick={() => onAdd({ type: 'expense' })}><ArrowUpRight size={18} strokeWidth={2.4} />Log spending</button>
        <button className="ps-btn" onClick={() => onAdd({ type: 'income' })}><ArrowDownLeft size={18} strokeWidth={2.4} />Add income</button>
      </div>
    </section>
  );
}

/** What went out today, this week and this month, with the month as a chart you can scrub. */
function SpendCard({ model }) {
  const { state } = useFinance();
  const [range, setRange] = useState('month');
  const [at, setAt] = useState(null);
  const today = model.todayIso;
  const out = useMemo(() => {
    const exp = state.transactions.filter(isSpending);
    const since = addDays(today, -6);
    const sum = (f) => exp.filter(f).reduce((s, t) => s + (t.amount || 0), 0);
    return { today: sum((t) => t.date === today), week: sum((t) => t.date >= since && t.date <= today), month: model.monthOut };
  }, [state.transactions, today, model.monthOut]);

  // The month so far, day by day.
  const day = model.dayOfMonth;
  const cum = [];
  let run = 0;
  for (let i = 0; i < day; i++) { run += model.byDay[i]?.out || 0; cum.push(run); }
  const labels = { today: 'Spent today', week: 'Spent in the last 7 days', month: `Spent in ${model.monthName}` };
  const scrubbing = at != null && range === 'month';
  const shown = scrubbing ? cum[at] : out[range];
  const when = scrubbing ? `By ${model.monthName.slice(0, 3)} ${at + 1}` : labels[range];

  return (
    <section className="ps-card ps-spend">
      <Segmented
        label="Period"
        value={range}
        onChange={(v) => { setRange(v); setAt(null); }}
        options={[{ id: 'today', label: 'Today' }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }]}
      />
      <p className="ps-spend-label">{when}</p>
      <p className="ps-spend-num">{money(shown, { cents: true })}</p>
      {range === 'month' && !scrubbing && model.spendNote && <p className="ps-spend-note">{model.spendNote}</p>}
      {range === 'month' && run === 0 ? (
        <p className="ps-spend-note">Nothing spent in {model.monthName} yet. Your month draws itself here as you log.</p>
      ) : range === 'month' ? (
        <>
          <ScrubChart
            id="ps-month" series={cum} length={model.daysInMonth}
            line={model.monthIn} height={140} onScrub={setAt}
            label={`Spending through ${model.monthName}, ${money(run)} so far`}
          />
          <div className="ps-chart-ends"><span>{model.monthName.slice(0, 3)} 1</span><span>{scrubbing ? `${money(model.byDay[at]?.out || 0, { cents: true })} that day` : 'Drag across to read a day'}</span><span>{model.monthName.slice(0, 3)} {model.daysInMonth}</span></div>
        </>
      ) : (
        <p className="ps-spend-note">
          {range === 'today'
            ? (model.safe.status !== 'none' ? `${model.safe.label}: ${money(todayLimit(state, { today }) ?? model.safe.perDay)}.` : 'Nothing else to show for today.')
            : `About ${money(out.week / 7)} a day.`}
        </p>
      )}
    </section>
  );
}

function Group({ title, action, onAction, children, className = '' }) {
  return (
    <section className={`ps-group ${className}`}>
      <header><h2>{title}</h2>{action && <button onClick={onAction}>{action}<ChevronRight size={15} /></button>}</header>
      <div className="ps-card is-list">{children}</div>
    </section>
  );
}

export function Today({ model, go, onAdd }) {
  const { upcoming, needs, budget, debt, recent, goals } = model;
  const [nextRows, moreNext] = useMore(upcoming, 3);
  const [needRows, moreNeeds] = useMore(needs, 4);
  const top = budget.active.slice(0, 4);
  return (
    <div className="au ps">
      <p className="ps-greet">{model.greeting}<span>{model.dateLong}</span></p>
      <div className="ps-grid ps-grid-today">
        <div className="ps-col">
          <Hero model={model} onAdd={onAdd} />
          <SafeStrip model={model} go={go} className="ux-safe-pulse" />
          <PayCheck />
          <DebtPayments model={model} go={go} className="ux-pay-pulse" />
          <SetupCard go={go} onAdd={onAdd} />
          <SpendCard model={model} />

          {debt.has && (
            <button className="ps-card ps-debt-mini" onClick={() => go('debt')}>
              <span className="ps-mini-head"><span>Debt</span><ChevronRight size={16} /></span>
              <span className="ps-mini-num">{money(debt.total)}</span>
              <span className="ps-mini-sub">{debt.freeDate ? `Debt-free ${debt.freeDate}` : 'Payments don’t cover the interest yet'}</span>
              {debt.monthlyInterest > 0 && (
                <span className="ps-mini-tick"><Zap size={14} />Interest today <InterestTicker monthlyInterest={debt.monthlyInterest} daysInMonth={model.daysInMonth} /></span>
              )}
            </button>
          )}

          <Group title="Latest" className="ps-latest" action="All" onAction={() => go('transactions')}>
            {recent.length === 0 ? <p className="ps-empty">Your transactions show up here. Use the plus button to log the first one.</p> : recent.map((t) => (
              <div key={t.id} className="ps-row">
                <span className="ps-ico" style={{ '--h': hueOf(t.category) }}><CatIcon name={t.category} type={t.type} size={17} /></span>
                <span className="ps-row-main"><b>{t.name}</b><small>{t.category} · {t.when}</small></span>
                <span className={`ps-amt${t.type === 'income' ? ' is-in' : ''}`}>{t.type === 'income' ? '+' : '−'}{money(t.amount, { cents: t.amount % 1 !== 0 })}</span>
              </div>
            ))}
          </Group>
        </div>

        <div className="ps-col">
          {needs.length > 0 && (
            <Group title="Needs a look">
              {needRows.map((n) => (
                <button key={n.key} className="ps-row" onClick={() => n.go && go(n.go)} disabled={!n.go}>
                  <span className={`ps-dot is-${n.tone}`} />
                  <span className="ps-row-main"><b>{n.title}</b><small>{n.detail}</small></span>
                  <span className={`ps-tag is-${n.tone}`}>{n.tag}</span>
                </button>
              ))}
              {moreNeeds}
            </Group>
          )}

          <Group title="Coming up" action={upcoming.length ? 'Recurring' : null} onAction={() => go('subscriptions')}>
            {upcoming.length === 0 ? (
              <p className="ps-empty"><CalendarClock size={18} />Nothing due in the next two weeks.</p>
            ) : nextRows.map((r) => (
              <div key={r.id} className={`ps-row${r.days <= 3 ? ' is-soon' : ''}`}>
                <span className="ps-date"><b>{r.dateNum}</b><small>{r.monthShort}</small></span>
                <span className="ps-row-main"><b>{r.name}</b><small>{r.when}</small></span>
                <span className="ps-amt">{r.amount != null ? money(r.amount) : ''}</span>
                <PayLink recurringId={r.recurringId} debtId={r.debtId} name={r.name} label="Pay" />
              </div>
            ))}
            {moreNext}
          </Group>

          {goals.length > 0 && (
            <section className="ps-group">
              <header><h2>Savings</h2><button onClick={() => go('savings')}>Goals<ChevronRight size={15} /></button></header>
              <div className="ps-carousel">
                {goals.map((g, i) => (
                  <button key={g.id} className="ps-card ps-goal" onClick={() => go('savings')} style={{ '--k': i }}>
                    <Ring pct={g.pct} />
                    <b>{g.name}</b>
                    <span>{money(g.saved)}<i> of {money(g.target)}</i></span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <Group title="Budget" action="See all" onAction={() => go('budget')}>
            {top.length === 0 ? <p className="ps-empty">No spending yet this month.</p> : top.map((c, i) => (
              <CatRow key={c.name} c={c} i={i} expected={budget.expectedPct} />
            ))}
          </Group>

        </div>
      </div>

    </div>
  );
}

function Ring({ pct }) {
  const on = useMounted(250);
  const r = 18;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct));
  return (
    <span className="ps-ring">
      <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r={r} className="ps-ring-track" /><circle cx="22" cy="22" r={r} className="ps-ring-arc" strokeDasharray={c} strokeDashoffset={on ? c * (1 - v / 100) : c} /></svg>
      <small>{Math.round(v)}%</small>
    </span>
  );
}

// ─── Budget ───────────────────────────────────────────────────────────────────

function Bar({ c, expected, delay = 150 }) {
  const on = useMounted(delay);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 0;
  return (
    <span className="ps-bar">
      {fill > 0 && <span className="ps-bar-fill" style={{ width: `${on ? fill : 0}%` }} />}
      {c.limit > 0 && !c.over && expected != null && <span className="ps-bar-now" style={{ left: `${expected}%` }} title="Where an even month would be today" />}
    </span>
  );
}

function CatRow({ c, i, expected }) {
  return (
    <div className={`ps-row ps-cat${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}`} style={{ '--h': hueOf(c.name) }}>
      <span className="ps-ico"><CatIcon name={c.name} size={17} /></span>
      <span className="ps-row-main">
        <span className="ps-cat-head"><b>{c.name}</b><span>{money(c.spent)}{c.limit > 0 && <i> / {money(c.limit)}</i>}</span></span>
        <Bar c={c} expected={expected} delay={180 + i * 50} />
      </span>
    </div>
  );
}

/** One category on Budget, with its limit editable in place. */
function LimitRow({ c, i, expected, editing, suggestion, onEdit, onCancel, onSave }) {
  const open = c.limit === 0; // no limit: just the name, what was spent and a way to set one
  const setButton = <button onClick={onEdit} aria-label={`${c.own > 0 ? 'Edit' : 'Set'} ${c.name} limit`}>{c.own > 0 ? 'Edit' : 'Set limit'}</button>;
  const extra = c.auto && c.spent > c.limit + 0.005;
  return (
    <div className={`ps-row ps-cat is-big${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}${c.spent === 0 && c.limit === 0 ? ' is-quiet' : ''}`} style={{ '--h': hueOf(c.name) }}>
      <span className="ps-ico"><CatIcon name={c.name} size={17} /></span>
      <span className="ps-row-main">
        <span className="ps-cat-head"><b>{c.name}</b>{open && !editing && c.editable && setButton}<span>{money(c.spent)}{c.limit > 0 && <i> / {money(c.limit)}</i>}</span></span>
        {editing ? (
          <form className="ps-limit" onSubmit={(e) => { e.preventDefault(); onSave(new FormData(e.currentTarget).get('limit')); }}>
            <label><span>$</span>
              <input name="limit" type="number" inputMode="decimal" min="0" step="5" defaultValue={c.own || ''} placeholder="0" autoFocus aria-label={`${c.name} monthly limit`}
                onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
            </label>
            {suggestion && suggestion.suggested !== c.own && (
              <button type="button" className="ps-limit-use" title={suggestion.reason} onClick={() => onSave(suggestion.suggested)}>Use {money(suggestion.suggested)}</button>
            )}
            <button type="submit" className="ps-limit-save">Save</button>
            <button type="button" className="ps-limit-cancel" onClick={onCancel}>Cancel</button>
          </form>
        ) : !open && (
          <>
            <Bar c={c} expected={expected} delay={150 + i * 40} />
            <span className="ps-cat-foot">
              <small>
                {c.over ? <><strong>{pctText(c.pct)} of the limit.</strong> {money(c.spent - c.limit)} over</>
                  : extra ? `${money(c.spent - c.limit)} extra paid`
                  : c.left < 0.5 ? 'All used' : `${money(c.left)} left · ${Math.round(c.pct)}%`}{c.auto ? ', from your debts' : ''}
              </small>
              {c.editable && setButton}
            </span>
          </>
        )}
      </span>
    </div>
  );
}

export function Budget() {
  const { state, dispatch } = useFinance();
  const [month, setMonth] = useState(monthISO(new Date()));
  const [editing, setEditing] = useState(null);
  const [showQuiet, setShowQuiet] = useState(false);
  const b = useMemo(() => budgetOf(state, month), [state, month]);
  const suggestions = useMemo(() => suggestLimits(state), [state]);
  const suggested = useMemo(() => Object.fromEntries(suggestions.rows.map((r) => [r.name, r])), [suggestions]);
  const on = useMounted(140);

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
  // Categories with nothing spent and no limit wait behind one row (unless they're all there is).
  const quiet = b.quiet.filter((c) => c.editable && !(c.limit > 0));
  const fold = b.active.length > 0 && quiet.length > 2;
  const rows = [...b.active, ...b.quiet.filter((c) => c.editable && !(fold && !showQuiet && quiet.includes(c)))];

  return (
    <div className="au ps">
      <div className="ps-head">
        <h1>Budget</h1>
        <div className="ps-stepper">
          <button onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
          <span>{monthDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
          <button onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="ps-grid ps-grid-budget">
        <div className="ps-col">
          <section className="ps-hero is-page">
            {b.hasLimits ? (
              <>
                <p className="ps-hero-label">{over ? 'Over your limits by' : `Left in your ${monthName} limits`}</p>
                <Roll key={month} value={Math.abs(b.totalLimit - b.spentLimited)} negative={over} className="ps-hero-num" />
                <p className={`ps-pill is-${over ? 'bad' : pct > 85 ? 'warn' : 'good'}`}>
                  {over ? <TrendingDown size={15} strokeWidth={2.4} /> : <TrendingUp size={15} strokeWidth={2.4} />}
                  {money(b.spentLimited)} of {money(b.totalLimit)} · {over ? pctText(pct) : `${Math.round(pct)}%`}
                </p>
                <div className="ps-meter">
                  <span className="ps-meter-fill" style={{ width: `${on ? Math.min(100, pct) : 0}%` }} />
                  {!over && b.expectedPct != null && <span className="ps-bar-now" style={{ left: `${b.expectedPct}%` }} />}
                </div>
              </>
            ) : (
              <>
                <p className="ps-hero-label">Spent in {monthName}</p>
                <Roll key={month} value={b.spent} className="ps-hero-num" />
                <p className="ps-pill is-calm"><Info size={15} strokeWidth={2.4} />No limits yet. Tap Set limit on a category.</p>
              </>
            )}
            {b.noLimitSpent > 0 && b.hasLimits && <p className="ps-hero-note">Plus {money(b.noLimitSpent)} in categories with no limit.</p>}
          </section>
          <div className="ps-classic-slot"><LimitSuggestions suggestions={suggestions} /></div>
        </div>

        <Group title="Categories" className="ps-budget-list">
          {rows.length === 0 ? <p className="ps-empty">No categories yet.</p> : rows.map((c, i) => (
            <LimitRow
              key={`${month}-${c.name}`} c={c} i={i} expected={b.expectedPct}
              editing={editing === c.name} suggestion={suggested[c.name]}
              onEdit={() => setEditing(c.name)} onCancel={() => setEditing(null)} onSave={(v) => save(c.name, v)}
            />
          ))}
          {fold && (
            <button type="button" className="ux-fold ux-more-cats" aria-expanded={showQuiet} onClick={() => setShowQuiet((v) => !v)}>
              <span>{showQuiet ? 'Hide' : 'Show'} {quiet.length} with nothing spent</span>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
          )}
        </Group>
      </div>
    </div>
  );
}

// ─── Debt ─────────────────────────────────────────────────────────────────────

const monthLabel = (i) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + i);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

/**
 * What if you paid more each month: slide the extra amount and watch the date you're free
 * move, the months and interest you'd save, and the curve bend down.
 */
function Simulator({ model }) {
  const { state } = useFinance();
  const d = model.debt;
  const [extra, setExtra] = useState(0);
  const [at, setAt] = useState(null);
  const active = useMemo(() => state.debts.filter((x) => (parseFloat(x.balance) || 0) > 0), [state.debts]);
  const sim = useMemo(() => (extra > 0 && active.length ? simulatePayoff(active, d.budget + extra, d.strategy) : null), [active, d.budget, d.strategy, extra]);
  const base = d.curve;
  const curve = sim && !sim.neverEnds ? [d.total, ...sim.months.map((m) => m.totalBalance)] : base;
  const freeDate = sim ? (sim.neverEnds ? null : sim.payoffDate) : d.freeDate;
  const sooner = sim && !sim.neverEnds && d.months != null ? d.months - sim.payoffMonths : 0;
  const saved = sim && !sim.neverEnds && !d.neverEnds ? d.interest - sim.totalInterest : 0;
  const maxExtra = Math.max(500, Math.ceil((d.budget || 0) / 100) * 100);
  const len = Math.max(base.length, curve.length);

  return (
    <section className="ps-card ps-sim">
      <header className="ps-sim-head">
        <div>
          <p className="ps-spend-label">{at != null ? monthLabel(at) : freeDate ? 'Debt-free by' : 'Not shrinking yet'}</p>
          <p className="ps-spend-num">{at != null ? money(curve[at] ?? 0) : freeDate ?? money(d.total)}</p>
        </div>
        {extra > 0 && sooner > 0 && <span className="ps-pill is-good"><TrendingUp size={15} strokeWidth={2.4} />{sooner} month{sooner === 1 ? '' : 's'} sooner</span>}
      </header>
      <ScrubChart
        id="ps-debt" series={curve} ghost={extra > 0 && base.length > 1 ? base : null} length={len} height={150} onScrub={setAt}
        label={freeDate ? `Your debt falling to zero by ${freeDate}` : 'Your debt over time'}
      />
      <div className="ps-chart-ends"><span>Today, {money(d.total)}</span><span>{freeDate ? `${freeDate}, $0` : ''}</span></div>

      <div className="ps-slider">
        <div className="ps-slider-head"><span>Pay extra each month</span><b>+{money(extra)}</b></div>
        <input
          type="range" min="0" max={maxExtra} step="10" value={extra}
          onChange={(e) => setExtra(Number(e.target.value))}
          style={{ '--p': `${(extra / maxExtra) * 100}%` }}
          aria-label="Extra each month"
        />
        <div className="ps-sim-stats">
          <div><small>Monthly</small><b>{money(d.budget + extra)}</b></div>
          <div><small>Interest</small><b>{money(sim && !sim.neverEnds ? sim.totalInterest : d.interest)}</b></div>
          <div><small>You save</small><b className={saved > 0 ? 'is-good' : ''}>{money(Math.max(0, saved))}</b></div>
        </div>
      </div>
    </section>
  );
}

/** The top of Debt payoff in Pulse: what you owe rolling in, interest ticking, and the simulator. */
export function DebtHero({ model, onAddDebt }) {
  const d = model.debt;
  const add = <button className="ps-btn is-small" onClick={onAddDebt}><Plus size={16} strokeWidth={2.4} />Add debt</button>;
  return (
    <div className="au ps ps-debt-hero">
      <div className="ps-head"><h1>Debt payoff</h1>{!d.has && add}</div>
      {!d.has ? (
        <section className="ps-hero is-page">
          <p className="ps-hero-label">Owed</p>
          <Roll value={0} className="ps-hero-num" />
          <p className="ps-pill is-calm"><Sparkles size={15} strokeWidth={2.4} />Add a debt to see the fastest, cheapest way out.</p>
        </section>
      ) : (
        <div className="ps-grid ps-grid-debt">
          <section className="ps-hero is-page">
            <p className="ps-hero-label">You owe</p>
            <Roll value={d.total} className="ps-hero-num" />
            <p className={`ps-pill is-${d.freeDate ? 'good' : 'bad'}`}>
              {d.freeDate ? <TrendingDown size={15} strokeWidth={2.4} /> : <AlertTriangle size={15} strokeWidth={2.4} />}
              {d.freeDate ? (d.paidPct >= 1 ? `${Math.round(d.paidPct)}% paid off · free in ${d.freeIn}` : `Free in ${d.freeIn}`) : 'Payments don’t cover the interest'}
            </p>
            <div className="ps-stats">
              <div><small>Paid this month</small><b>{money(d.paidThisMonth)}</b></div>
              <div><small>Interest a month</small><b>{money(d.monthlyInterest)}</b></div>
              <div><small>Interest today</small><b><InterestTicker monthlyInterest={d.monthlyInterest} daysInMonth={model.daysInMonth} /></b></div>
            </div>
          </section>
          <Simulator model={model} />
        </div>
      )}
    </div>
  );
}

