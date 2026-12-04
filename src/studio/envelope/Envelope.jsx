import { useState } from 'react';
import { Home, Mail, Flag, Plus, ChevronDown, Check } from 'lucide-react';
import { Money, CatIcon, pctText, useMounted } from '../common.jsx';
import { money } from '../model.js';

/**
 * Envelope. Money goes into five envelopes, the same five a paycheck is split into: Bills,
 * Day-to-day, Shopping, Savings and Debt. The page says the month in one plain sentence, then
 * shows the envelopes as a stack you can open. Bold colour, chunky press-down buttons, tickets
 * for what's due.
 */

const NAV = [
  { id: 'today', label: 'Today', Icon: Home },
  { id: 'budget', label: 'Budget', Icon: Mail },
  { id: 'debt', label: 'Debt', Icon: Flag },
];

export function Envelope({ page, go, model, onAdd }) {
  return (
    <div className="ev">
      <nav className="ev-rail" aria-label="Pages">
        <div className="ev-logo" aria-label="FinanceOS"><span /></div>
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={page === id ? 'is-on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
            <Icon size={22} strokeWidth={2.2} /><span>{label}</span>
          </button>
        ))}
        <button className="ev-add" onClick={() => onAdd()} aria-label="Add transaction"><Plus size={26} strokeWidth={3} /></button>
      </nav>

      <main className="ev-page" key={page}>
        {page === 'today' && <Today model={model} go={go} onAdd={onAdd} />}
        {page === 'budget' && <Budget model={model} />}
        {page === 'debt' && <Debt model={model} onAdd={onAdd} />}
      </main>
    </div>
  );
}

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

function Today({ model, go, onAdd }) {
  const { groups, upcoming, recent, debt } = model;
  const firstOpen = (groups.find((g) => g.over) ?? groups.find((g) => g.spent > 0) ?? groups[0]).id;
  const [open, setOpen] = useState(firstOpen);
  return (
    <div className="ev-cols">
      <div className="ev-col">
        <p className="ev-date">{model.dateLong}</p>
        <Say model={model} />
        {model.status !== 'empty' && <p className="ev-sub">{model.detail}</p>}
        <div className="ev-stubs">
          <div className="ev-stub is-in"><span>Came in</span><b>{money(model.monthIn)}</b></div>
          <div className="ev-stub is-out"><span>Went out</span><b>{money(model.monthOut)}</b></div>
        </div>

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
          <header><h2>Latest</h2><button className="ev-mini" onClick={() => onAdd()}><Plus size={15} strokeWidth={3} />Add</button></header>
          {recent.length === 0 ? <p className="ev-empty">Your transactions show up here.</p> : (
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
      </div>
    </div>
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

function Budget({ model }) {
  const b = model.budget;
  const over = b.spentLimited > b.totalLimit + 0.005;
  const diff = Math.abs(b.totalLimit - b.spentLimited);
  return (
    <div className="ev-wide">
      <p className="ev-date">{model.monthName}, day {model.dayOfMonth} of {model.daysInMonth}</p>
      {b.hasLimits ? (
        <h1 className={`ev-say${over ? ' is-over' : ''}`}>
          <em><Money value={diff} /></em> {over ? 'over your limits.' : 'left inside your limits.'}
        </h1>
      ) : (
        <h1 className="ev-say"><em><Money value={model.monthOut} /></em> spent, with no limits set.</h1>
      )}
      <p className="ev-sub">
        {b.hasLimits ? `${money(b.spentLimited)} of ${money(b.totalLimit)} used.` : 'Set limits on the Budget page of the app and each envelope fills against them.'}
        {b.overCats.length > 0 ? ` ${b.overCats.length} ${b.overCats.length === 1 ? 'category is' : 'categories are'} over.` : ''}
        {b.noLimitSpent > 0 && b.hasLimits ? ` Another ${money(b.noLimitSpent)} went to categories with no limit.` : ''}
      </p>

      {b.active.length === 0 ? <p className="ev-empty">Nothing spent yet this month.</p> : (
        <div className="ev-tiles">
          {b.active.map((c, i) => <Tile key={c.name} c={c} i={i} expected={b.expectedPct} />)}
        </div>
      )}
      {b.quiet.length > 0 && (
        <p className="ev-quiet">Still sealed: {b.quiet.map((c) => c.name).join(', ')}.</p>
      )}
    </div>
  );
}

function Tile({ c, i }) {
  const on = useMounted(150 + i * 50);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 0;
  return (
    <article className={`ev-tile is-${c.group}${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}`} style={{ '--fill': `${on ? fill : 0}%`, '--i': i }}>
      <div className="ev-tile-paper" aria-hidden="true" />
      <svg className="ev-tile-flap" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 H100 L50 34Z" /></svg>
      <span className="ev-seal"><CatIcon name={c.name} size={17} strokeWidth={2.4} /></span>
      <h3>{c.name}</h3>
      <p className="ev-tile-num">{money(c.spent)}</p>
      <p className="ev-tile-of">
        {c.limit === 0 ? 'no limit' : c.over ? `${money(c.spent - c.limit)} over ${money(c.limit)}` : c.left < 0.5 ? `all of ${money(c.limit)}` : `${money(c.left)} left of ${money(c.limit)}`}
      </p>
      {c.over && <span className="ev-stamp" aria-hidden="true">{pctText(c.pct)} of limit</span>}
    </article>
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

function Debt({ model, onAdd }) {
  const d = model.debt;
  if (!d.has) return <div className="ev-wide"><h1 className="ev-say">Nothing owed.</h1><p className="ev-sub">Add a debt on the Debt payoff page of the app and its plan shows up here.</p></div>;
  const pay = (x) => onAdd({ type: 'expense', category: 'Debt Payment', debtId: x.id, name: x.name, amount: x.min || '' });
  return (
    <div className="ev-cols ev-cols-debt">
      <div className="ev-col">
        <p className="ev-date">{d.debts.length} debt{d.debts.length === 1 ? '' : 's'}, {money(d.total)} owed</p>
        {d.freeDate
          ? <h1 className="ev-say is-debt">Debt-free by <em>{d.freeDate}</em>.</h1>
          : <h1 className="ev-say is-over">The payments don’t cover the <em>interest</em> yet.</h1>}
        <p className="ev-sub">
          {d.freeDate
            ? `${d.freeIn} to go at ${money(d.budget)} a month, ${d.strategyLabel.toLowerCase()}. Interest on the way: ${money(d.interest)}.`
            : `Interest adds about ${money(d.monthlyInterest)} a month, and ${money(d.budget)} goes in. A higher monthly amount gets it moving.`}
        </p>
        <Months debt={d} />
        <div className="ev-stubs">
          <div className="ev-stub is-debt"><span>Paid this month</span><b>{money(d.paidThisMonth)}</b></div>
          <div className="ev-stub is-out"><span>Interest a month</span><b>{money(d.monthlyInterest)}</b></div>
        </div>
      </div>

      <div className="ev-col">
        <section className="ev-sec">
          <header><h2>In this order</h2><span>{d.strategyLabel}</span></header>
          <ol className="ev-ious">
            {d.debts.map((x, i) => (
              <li key={x.id} className={i === 0 ? 'is-first' : ''}>
                <div className="ev-iou-stub"><b>{i + 1}</b></div>
                <div className="ev-iou-main">
                  <h3>{x.name}</h3>
                  <p className="ev-iou-bal">{money(x.balance)}</p>
                  <p className="ev-iou-meta">{x.apr}% APR, {x.min ? `${money(x.min)} minimum` : 'no minimum'}{x.freeDate ? `, gone ${x.freeDate}` : ''}</p>
                  <button className="ev-press" onClick={() => pay(x)}>{x.minMet ? 'Pay more' : `Pay ${x.min ? money(x.min) : ''}`}</button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
