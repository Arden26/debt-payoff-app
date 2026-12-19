import { DebtPayments } from '../components/ux/DebtPayments.jsx';
import { useMemo, useState } from 'react';
import { useSwipeToClose, usePageLock } from '../lib/native.js';
import { Plus, ChevronDown, ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.jsx';
import { monthISO } from '../utils/formatters.js';
import { suggestLimits } from '../utils/limitSuggest.js';
import { LimitSuggestions } from '../components/Budget/LimitSuggestions.jsx';
import { DebtHealthCard } from '../components/Split/IncomePlan.jsx';
import { Money, CatIcon, pctText, useMounted } from '../aura/common.jsx';
import { money, compact, budgetOf } from '../aura/model.js';
import { SetupCard } from '../components/ux/SetupCard.jsx';

/**
 * Envelope. Money goes into five envelopes, the same five a paycheck is split into: Bills,
 * Day-to-day, Shopping, Savings and Debt. The page says the month in one plain sentence, then
 * shows the envelopes as a stack you can open. Bold colour, chunky press-down buttons, tickets
 * for what's due. The frame (rail, add button) is in EnvelopeShell.jsx.
 */

/** The month in one sentence, set big. The figure is the only thing in colour. */
function Say({ model }) {
  const { status, left, monthName, daysLeft } = model;
  if (status === 'empty') return <h1 className="ev-say">Nothing logged in {monthName} yet.</h1>;
  if (status === 'over') {
    return <h1 className="ev-say is-over"><em><Money value={-left} /></em> more went out than came in.</h1>;
  }
  return <h1 className="ev-say"><em><Money value={left} /></em> left for the next {daysLeft} day{daysLeft === 1 ? '' : 's'}.</h1>;
}

// ─── Today ────────────────────────────────────────────────────────────────────

export function Today({ model, go, onAdd }) {
  const { groups, upcoming, recent, debt, needs, goals } = model;
  const firstOpen = (groups.find((g) => g.over) ?? groups.find((g) => g.spent > 0) ?? groups[0]).id;
  const [open, setOpen] = useState(firstOpen);
  return (
    <div className="au ev">
    <div className="ev-cols">
      <div className="ev-col">
        <p className="ev-date">{model.greeting}. {model.dateLong}</p>
        <Say model={model} />
        {model.status !== 'empty' && <p className="ev-sub">{model.detail}</p>}
        <div className="ev-stubs">
          <div className="ev-stub is-in"><span>Came in</span><b>{money(model.monthIn)}</b></div>
          <div className="ev-stub is-out"><span>Went out</span><b>{money(model.monthOut)}</b></div>
        </div>
        {model.safe.status !== 'none' && (
          <button className={`ev-debt-card ev-safe-card is-${model.safe.status}`} onClick={() => go('plan')}>
            <span className="ev-debt-card-l"><small>{model.safe.label}</small><b>{money(model.safe.perDay)}<em> a day</em></b></span>
            <span className="ev-debt-card-r"><small>{model.safe.payday ? 'Until payday' : 'For'}</small><b>{model.safe.payday ? new Date(`${model.safe.payday.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' }) : `${model.safe.days} days`}</b></span>
          </button>
        )}

        <DebtPayments model={model} go={go} className="ux-pay-envelope" />
        <SetupCard go={go} onAdd={onAdd} />

        <section className="ev-sec ev-sec-up">
          <header><h2>Coming up</h2>{upcoming.length > 0 && <span>{money(model.dueSoonTotal)} due</span>}</header>
          {upcoming.length === 0 ? <p className="ev-empty">Nothing due in the next two weeks.</p> : (
            <ul className="ev-tickets">
              {upcoming.map((r) => (
                <li key={r.id} className={r.days <= 3 ? 'is-soon' : ''}>
                  <div className="ev-ticket-date"><b>{r.dateNum}</b><span>{r.monthShort}</span></div>
                  <div className="ev-ticket-main"><b>{r.name}</b><span>{r.when}</span></div>
                  <p className="ev-ticket-amt">{r.amount != null ? money(r.amount) : ''}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {needs.length > 0 && (
          <section className="ev-sec ev-sec-needs">
            <header><h2>Needs a look</h2><span>{needs.length}</span></header>
            <ul className="ev-rows">
              {needs.map((n) => (
                <li key={n.key}>
                  <button onClick={() => n.go && go(n.go)} disabled={!n.go}>
                    <span className="ev-row-main"><b>{n.title}</b><small>{n.detail}</small></span>
                    <span className={`ev-chip is-${n.tone}`}>{n.tag}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="ev-col">
        <section className="ev-sec ev-sec-stack">
          <header>
            <h2>Your envelopes</h2>
            <span>{model.planReady ? `${model.planLabel} plan, ${model.monthName}` : model.monthName}</span>
          </header>
          <div className="ev-stack">
            {groups.map((g, i) => (
              <Env key={g.id} g={g} i={i} open={open === g.id} onToggle={() => setOpen(open === g.id ? null : g.id)} />
            ))}
          </div>
          <button className="ev-link" onClick={() => go('budget')}>Open every category</button>
        </section>

        {debt.has && (
          <section className="ev-sec">
            <button className="ev-debt-card" onClick={() => go('debt')}>
              <span className="ev-debt-card-l"><small>You owe</small><b>{money(debt.total)}</b></span>
              <span className="ev-debt-card-r"><small>{debt.freeDate ? 'Debt-free' : 'Payoff'}</small><b>{debt.freeDate ?? 'Not yet'}</b></span>
            </button>
          </section>
        )}

        <section className="ev-sec">
          <header><h2>Latest</h2><button className="ev-mini" onClick={() => go('transactions')}>All</button></header>
          {recent.length === 0 ? <p className="ev-empty">Your transactions show up here. Press the plus to log the first one.</p> : (
            <ul className="ev-rows">
              {recent.map((t) => (
                <li key={t.id}>
                  <span className={`ev-ico is-${t.group}`}><CatIcon name={t.category} type={t.type} size={17} strokeWidth={2.3} /></span>
                  <span className="ev-row-main"><b>{t.name}</b><small>{t.category}, {t.when}</small></span>
                  <span className={`ev-row-amt${t.type === 'income' ? ' is-in' : ''}`}>{t.type === 'income' ? '+' : ''}{money(t.amount, { cents: t.amount % 1 !== 0 })}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <SixMonths months={model.sixMonths} />

        {goals.length > 0 && (
          <section className="ev-sec">
            <header><h2>Savings</h2><button className="ev-mini" onClick={() => go('savings')}>Goals</button></header>
            <ul className="ev-goals">
              {goals.slice(0, 3).map((g) => (
                <li key={g.id}>
                  <div><b>{g.name}</b><span>{money(g.saved)}<i> of {money(g.target)}</i></span></div>
                  <div className="ev-meter is-savings"><div style={{ width: `${Math.max(3, Math.min(100, g.pct))}%` }} /></div>
                  <p>{g.pct >= 100 ? 'Reached' : `${money(g.target - g.saved)} to go`}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>

    <div className="ev-classic-row">
      <DebtHealthCard />
    </div>
    </div>
  );
}

/** Six months as pairs of blocks: what came in beside what went out. */
function SixMonths({ months }) {
  const on = useMounted(300);
  const max = Math.max(1, ...months.flatMap((m) => [m.in, m.out]));
  if (!months.some((m) => m.in > 0 || m.out > 0)) return null;
  return (
    <section className="ev-sec ev-six">
      <header><h2>Six months</h2><span className="ev-key"><i className="is-in" />In<i className="is-out" />Out</span></header>
      <ol className={on ? 'is-on' : ''}>
        {months.map((m, i) => (
          <li key={m.key} className={m.now ? 'is-now' : ''} style={{ '--i': i }} title={`${m.label}: ${money(m.in)} in, ${money(m.out)} out`}>
            <div className="ev-six-bars">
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

function Env({ g, i, open, onToggle }) {
  const on = useMounted(200 + i * 70);
  const fill = g.planned > 0 ? Math.min(100, g.pct) : g.spent > 0 ? 100 : 0;
  return (
    <div className={`ev-env is-${g.id}${open ? ' is-open' : ''}${g.over ? ' is-over' : ''}`} style={{ '--i': i }}>
      <button className="ev-env-head" onClick={onToggle} aria-expanded={open}>
        <svg className="ev-flap" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 L50 20 L100 0" /></svg>
        <span className="ev-env-name">{g.label}</span>
        <span className="ev-env-amt">
          <b>{money(g.spent)}</b>{g.planned > 0 && <i> of {money(g.planned)}</i>}
        </span>
        <ChevronDown size={18} strokeWidth={2.6} className="ev-env-chev" />
      </button>
      <div className="ev-env-body" aria-hidden={!open}>
        <div className="ev-env-inner">
          <div className="ev-meter"><div style={{ width: `${on ? fill : 0}%` }} /></div>
          <p className="ev-env-note">
            {g.planned === 0 ? (g.spent > 0 ? 'No amount planned for this envelope yet.' : 'Nothing in or out yet.')
              : g.over ? `${money(-g.left)} more than planned.`
              : `${money(g.left)} still in the envelope.`}
          </p>
          {g.top.length > 0 && (
            <ul className="ev-env-cats">
              {g.top.map((c) => (
                <li key={c.name}><CatIcon name={c.name} size={15} strokeWidth={2.4} /><span>{c.name}</span><b>{money(c.spent)}</b></li>
              ))}
            </ul>
          )}
          {g.over && <span className="ev-stamp" aria-hidden="true">Over {pctText(g.pct)}</span>}
        </div>
      </div>
    </div>
  );
}

// ─── Budget ───────────────────────────────────────────────────────────────────

export function Budget() {
  const { state, dispatch } = useFinance();
  const [month, setMonth] = useState(monthISO(new Date()));
  const [editing, setEditing] = useState(null);
  const limitRef = useSwipeToClose(() => setEditing(null), { enabled: Boolean(editing) });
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
  const diff = Math.abs(b.totalLimit - b.spentLimited);
  const tiles = [...b.active, ...b.quiet.filter((c) => c.editable)];
  const edit = editing ? tiles.find((c) => c.name === editing) : null;
  usePageLock(Boolean(edit));
  const hint = edit ? suggested[edit.name] : null;

  return (
    <div className="au ev ev-wide">
      <div className="ev-top">
        <p className="ev-date">{b.isThisMonth ? `${monthName}, day ${new Date().getDate()} of ${b.daysInMonth}` : monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
        <div className="ev-stepper">
          <button onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} strokeWidth={2.6} /></button>
          <span>{monthDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
          <button onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} strokeWidth={2.6} /></button>
        </div>
      </div>
      {b.hasLimits ? (
        <h1 className={`ev-say${over ? ' is-over' : ''}`}>
          <em><Money value={diff} /></em> {over ? 'over your limits.' : 'left inside your limits.'}
        </h1>
      ) : (
        <h1 className="ev-say"><em><Money value={b.spent} /></em> spent, with no limits set.</h1>
      )}
      <p className="ev-sub">
        {b.hasLimits ? `${money(b.spentLimited)} of ${money(b.totalLimit)} used.` : 'Press an envelope to give it a limit, or use the suggested ones below.'}
        {b.overCats.length > 0 ? ` ${b.overCats.length} ${b.overCats.length === 1 ? 'category is' : 'categories are'} over.` : ''}
        {b.noLimitSpent > 0 && b.hasLimits ? ` Another ${money(b.noLimitSpent)} went to categories with no limit.` : ''}
      </p>

      <div className="ev-tiles">
        {tiles.map((c, i) => <Tile key={`${month}-${c.name}`} c={c} i={i} onEdit={c.editable ? () => setEditing(c.name) : undefined} />)}
      </div>

      <div className="ev-classic-slot"><LimitSuggestions suggestions={suggestions} /></div>

      {edit && (
        <div className="ev-limit-scrim" onClick={() => setEditing(null)}>
          <form ref={limitRef} className={`ev-limit is-${edit.group}`} role="dialog" aria-label={`${edit.name} monthly limit`} onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); save(edit.name, new FormData(e.currentTarget).get('limit')); }}>
            <h3><span className="ev-seal"><CatIcon name={edit.name} size={17} strokeWidth={2.4} /></span>{edit.name}</h3>
            <p>{money(edit.spent)} spent in {monthName}. How much should this envelope hold each month?</p>
            <label><span>$</span>
              <input name="limit" type="number" inputMode="decimal" min="0" step="5" defaultValue={edit.own || ''} placeholder="0" autoFocus
                onKeyDown={(e) => e.key === 'Escape' && setEditing(null)} />
            </label>
            {hint && hint.suggested !== edit.own && (
              <button type="button" className="ev-limit-use" onClick={() => save(edit.name, hint.suggested)}>Use {money(hint.suggested)}, from what you usually spend</button>
            )}
            <div className="ev-limit-acts">
              <button type="button" className="ev-press" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="ev-press is-main">Save limit</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function Tile({ c, i, onEdit }) {
  const on = useMounted(150 + i * 50);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 0;
  const extra = c.auto && c.spent > c.limit + 0.005;
  const Tag = onEdit ? 'button' : 'article';
  return (
    <Tag
      className={`ev-tile is-${c.group}${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}${c.spent === 0 && c.limit === 0 ? ' is-sealed' : ''}`}
      style={{ '--fill': `${on ? fill : 0}%`, '--i': i }} onClick={onEdit}
      aria-label={onEdit ? `${c.name}: ${money(c.spent)} spent${c.limit > 0 ? ` of ${money(c.limit)}` : ''}. ${c.own > 0 ? 'Edit' : 'Set'} limit` : undefined}
    >
      <span className="ev-tile-paper" aria-hidden="true" />
      <svg className="ev-tile-flap" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 H100 L50 34Z" /></svg>
      <span className="ev-seal"><CatIcon name={c.name} size={17} strokeWidth={2.4} /></span>
      <span className="ev-tile-name">{c.name}</span>
      <span className="ev-tile-num">{money(c.spent)}</span>
      <span className="ev-tile-of">
        {c.limit === 0 ? (onEdit ? 'Set a limit' : 'no limit')
          : c.over ? `${money(c.spent - c.limit)} over ${money(c.limit)}`
          : extra ? `${money(c.spent - c.limit)} extra paid`
          : c.left < 0.5 ? `all of ${money(c.limit)}` : `${money(c.left)} left of ${money(c.limit)}`}
      </span>
      {c.over && <span className="ev-stamp" aria-hidden="true">{pctText(c.pct)} of limit</span>}
    </Tag>
  );
}

// ─── Debt ─────────────────────────────────────────────────────────────────────

/** One dot per month until debt-free; a flag where each debt is finished. */
function Months({ debt }) {
  const on = useMounted(200);
  const total = debt.months;
  if (!total || debt.neverEnds) return null;
  const step = total > 96 ? 3 : 1; // quarters when the road is long
  const count = Math.ceil(total / step);
  const flags = new Map();
  for (const d of debt.debts) if (d.freeMonths) flags.set(Math.ceil(d.freeMonths / step), d);
  return (
    <div className={`ev-months${on ? ' is-on' : ''}`}>
      <ol aria-label={`${total} months to go`}>
        {Array.from({ length: count }, (_, i) => {
          const flag = flags.get(i + 1);
          return (
            <li key={i} className={flag ? 'is-flag' : ''} style={{ '--i': i }} title={flag ? `${flag.name} paid off, ${flag.freeDate}` : undefined}>
              {flag && <Check size={12} strokeWidth={4} />}
            </li>
          );
        })}
      </ol>
      <p>{step === 1 ? 'One dot is a month.' : 'One dot is three months.'} A tick is a debt paid off.</p>
    </div>
  );
}

/** The top of Debt payoff in Envelope: the date in one sentence, and a dot for every month left. */
export function DebtHero({ model, onAddDebt }) {
  const d = model.debt;
  const add = <button className="ev-press is-main" onClick={onAddDebt}><Plus size={17} strokeWidth={3} />Add debt</button>;
  if (!d.has) {
    return (
      <div className="au ev ev-debt-hero">
        <p className="ev-date">Debt payoff</p>
        <h1 className="ev-say">No debts added yet.</h1>
        <p className="ev-sub">Add a debt and its plan shows up here: the date you’re free, and the cheapest order to pay.</p>
        <div className="ev-acts">{add}</div>
      </div>
    );
  }
  return (
    <div className="au ev ev-debt-hero">
      <div className="ev-debt-cols">
        <div>
          <p className="ev-date">{d.debts.length} debt{d.debts.length === 1 ? '' : 's'}, {money(d.total)} owed</p>
          {d.freeDate
            ? <h1 className="ev-say is-debt">Debt-free by <em>{d.freeDate}</em>.</h1>
            : <h1 className="ev-say is-over">The payments don’t cover the <em>interest</em> yet.</h1>}
          <p className="ev-sub">
            {d.freeDate
              ? `${d.freeIn} to go at ${money(d.budget)} a month, ${d.strategyLabel.toLowerCase()}. Interest on the way: ${money(d.interest)}.`
              : `Interest adds about ${money(d.monthlyInterest)} a month, and ${money(d.budget)} goes in. A higher monthly amount gets it moving.`}
          </p>
          <div className="ev-acts">{add}</div>
        </div>
        <div>
          <Months debt={d} />
          <div className="ev-stubs">
            <div className="ev-stub is-debt"><span>Paid this month</span><b>{money(d.paidThisMonth)}</b></div>
            <div className="ev-stub is-out"><span>Interest a month</span><b>{money(d.monthlyInterest)}</b></div>
          </div>
        </div>
      </div>
    </div>
  );
}
