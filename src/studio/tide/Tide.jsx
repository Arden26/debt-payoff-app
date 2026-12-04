import { Sun, PieChart, Flag, Plus, ArrowDownLeft, ArrowUpRight, ChevronRight, CalendarClock } from 'lucide-react';
import { Money, CatIcon, hueOf, pctText, useScrolled, useMounted, smoothPath, sample } from '../common.jsx';
import { money } from '../model.js';

/**
 * Tide. The month is a tank of water: what went out rises towards the line that marks what
 * came in. Under the line is calm; over it, the water turns warm. Everything else is glass
 * floating over that water: a large title that tucks into the bar, grouped lists, a tab capsule.
 */

const NAV = [
  { id: 'today', label: 'Today', Icon: Sun },
  { id: 'budget', label: 'Budget', Icon: PieChart },
  { id: 'debt', label: 'Debt', Icon: Flag },
];
const WAVE = 'M0 14 Q75 0 150 14 T300 14 T450 14 T600 14 T750 14 T900 14 T1050 14 T1200 14 V60 H0Z';

export function Tide({ page, go, model, onAdd }) {
  const scrolled = useScrolled(44);
  const title = { today: model.greeting, budget: 'Budget', debt: 'Debt payoff' }[page];
  const sub = {
    today: model.dateLong,
    budget: `${model.monthName}, day ${model.dayOfMonth} of ${model.daysInMonth}`,
    debt: model.debt.has ? `${model.debt.debts.length} debt${model.debt.debts.length === 1 ? '' : 's'}, ${model.debt.strategyLabel.toLowerCase()}` : 'Nothing owed',
  }[page];

  return (
    <div className="td" data-status={model.status}>
      <div className="td-sky" aria-hidden="true"><i /><i /><i /></div>

      <aside className="td-side">
        <div className="td-brand"><span className="td-brand-drop" />FinanceOS</div>
        <nav aria-label="Pages">
          {NAV.map(({ id, label, Icon }) => (
            <button key={id} className={page === id ? 'is-on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon size={18} />{label}
            </button>
          ))}
        </nav>
        <button className="td-side-add" onClick={() => onAdd()}><Plus size={18} strokeWidth={2.6} />Add transaction</button>
      </aside>

      <div className="td-main">
        <header className={`td-nav${scrolled ? ' is-scrolled' : ''}`}><span>{page === 'today' ? 'Today' : title}</span></header>
        <main className="td-page" key={page}>
          <div className="td-title">
            <h1>{title}</h1>
            <p>{sub}</p>
          </div>
          {page === 'today' && <Today model={model} go={go} onAdd={onAdd} />}
          {page === 'budget' && <Budget model={model} onAdd={onAdd} />}
          {page === 'debt' && <Debt model={model} onAdd={onAdd} />}
        </main>
      </div>

      <div className="td-dock">
        <nav className="td-tabs" aria-label="Pages">
          {NAV.map(({ id, label, Icon }) => (
            <button key={id} className={page === id ? 'is-on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon size={21} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <button className="td-fab" onClick={() => onAdd()} aria-label="Add transaction"><Plus size={26} strokeWidth={2.4} /></button>
      </div>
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

function Today({ model, go, onAdd }) {
  const { upcoming, needs, budget, debt, recent } = model;
  const top = budget.active.slice(0, 4);
  return (
    <div className="td-grid td-grid-today">
      <Tank model={model} />

      <section className="td-block td-up">
        <header><h2>Coming up</h2>{upcoming.length > 0 && <span>{money(model.dueSoonTotal)} in 2 weeks</span>}</header>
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
            {top.map((c) => <Vial key={c.name} c={c} expected={budget.expectedPct} compact />)}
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
        <header><h2>Latest</h2><button onClick={() => onAdd()}>Add<Plus size={15} /></button></header>
        {recent.length === 0 ? <p className="td-empty">Your transactions show up here.</p> : (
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
    </div>
  );
}

// ─── Budget ───────────────────────────────────────────────────────────────────

function Vial({ c, expected, compact, onAdd }) {
  const on = useMounted(150);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 100;
  return (
    <div className={`td-vial${c.over ? ' is-over' : ''}${c.limit > 0 ? '' : ' is-open'}${compact ? ' is-compact' : ''}`} style={{ '--h': hueOf(c.name) }}>
      <span className="td-ico"><CatIcon name={c.name} size={17} /></span>
      <div className="td-vial-main">
        <div className="td-vial-head">
          <b>{c.name}</b>
          <span>
            {money(c.spent)}{c.limit > 0 && <i> of {money(c.limit)}{c.auto ? ' due' : ''}</i>}
          </span>
        </div>
        <div className="td-tube">
          <div className="td-tube-fill" style={{ width: `${on ? fill : 0}%` }} />
          {c.limit > 0 && !c.over && <span className="td-tube-now" style={{ left: `${expected}%` }} title="Where an even month would be today" />}
        </div>
        {!compact && (
          <p className="td-vial-note">
            {c.limit === 0 ? 'No limit set'
              : c.over ? <><strong>{pctText(c.pct)} of the limit.</strong> {money(c.spent - c.limit)} over</>
              : c.left < 0.5 ? 'All used' : `${money(c.left)} left, ${Math.round(c.pct)}% used`}
          </p>
        )}
      </div>
      {compact && c.limit > 0 && <span className={`td-tag${c.over ? ' is-bad' : ''}`}>{pctText(c.pct)}</span>}
    </div>
  );
}

function Budget({ model }) {
  const b = model.budget;
  const on = useMounted(120);
  const pct = b.totalLimit > 0 ? (b.spentLimited / b.totalLimit) * 100 : 0;
  const over = b.spentLimited > b.totalLimit + 0.005;
  return (
    <div className="td-grid td-grid-budget">
      <section className={`td-block td-budget-sum${over ? ' is-over' : ''}`}>
        {b.hasLimits ? (
          <>
            <p className="td-sum-label">{over ? 'Over your limits by' : 'Left in your limits'}</p>
            <p className="td-sum-num"><Money value={Math.abs(b.totalLimit - b.spentLimited)} /></p>
            <div className="td-tube is-big">
              <div className="td-tube-fill" style={{ width: `${on ? Math.min(100, pct) : 0}%` }} />
              {!over && <span className="td-tube-now" style={{ left: `${b.expectedPct}%` }} />}
            </div>
            <div className="td-sum-foot">
              <span>{money(b.spentLimited)} of {money(b.totalLimit)}</span>
              <span>{over ? `${pctText(pct)} used` : `Day ${model.dayOfMonth} of ${model.daysInMonth}`}</span>
            </div>
          </>
        ) : (
          <>
            <p className="td-sum-label">Spent in {model.monthName}</p>
            <p className="td-sum-num"><Money value={model.monthOut} /></p>
            <p className="td-vial-note">No limits set yet. Set them on the Budget page of the app and they show up here.</p>
          </>
        )}
        {b.noLimitSpent > 0 && b.hasLimits && (
          <p className="td-sum-extra">Plus {money(b.noLimitSpent)} in categories with no limit.</p>
        )}
      </section>

      <section className="td-block td-budget-list">
        <header><h2>Categories</h2><span>{b.overCats.length > 0 ? `${b.overCats.length} over` : 'All within limits'}</span></header>
        {b.active.length === 0 ? <p className="td-empty">Nothing spent yet this month.</p> : (
          <div className="td-vials is-full">
            {b.active.map((c) => <Vial key={c.name} c={c} expected={b.expectedPct} />)}
          </div>
        )}
        {b.quiet.length > 0 && (
          <p className="td-quiet">Nothing yet in {b.quiet.slice(0, 6).map((c) => c.name).join(', ')}{b.quiet.length > 6 ? ` and ${b.quiet.length - 6} more` : ''}.</p>
        )}
      </section>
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

function Debt({ model, onAdd }) {
  const d = model.debt;
  if (!d.has) {
    return <div className="td-grid"><section className="td-block"><p className="td-empty">No debts here. Add one on the Debt payoff page of the app.</p></section></div>;
  }
  const pay = (x) => onAdd({ type: 'expense', category: 'Debt Payment', debtId: x.id, name: x.name, amount: x.min || '' });
  return (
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

      <section className="td-block td-debts">
        <header><h2>Your debts</h2><span>{d.strategyLabel}</span></header>
        <ul>
          {d.debts.map((x, i) => (
            <li key={x.id} className={i === 0 ? 'is-focus' : ''}>
              <div className="td-debt-top">
                <div className="td-debt-name">
                  {i === 0 && <span className="td-focus">Pay this first</span>}
                  <b>{x.name}</b>
                </div>
                <p className="td-debt-bal">{money(x.balance)}</p>
              </div>
              <div className="td-tube"><div className="td-tube-fill" style={{ width: `${Math.max(3, x.share)}%` }} /></div>
              <div className="td-debt-foot">
                <span>{x.apr}% APR</span>
                <span>{x.min ? `${money(x.min)} minimum` : 'No minimum'}</span>
                {x.freeDate && <span>Gone {x.freeDate}</span>}
                <button onClick={() => pay(x)}>{x.minMet ? 'Pay more' : 'Pay'}</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
