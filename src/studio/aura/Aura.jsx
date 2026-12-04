import { Plus, ArrowRight } from 'lucide-react';
import { Money, hueOf, pctText, useMounted } from '../common.jsx';
import { money } from '../model.js';

/**
 * Aura. One number per screen, lit from behind by a slow glow whose colour is the state of
 * your money: cool when there's room, amber when it's tight, rose when more went out than
 * came in. Under it the month is drawn as a line of days, with what's coming marked ahead.
 */

const NAV = [
  { id: 'today', label: 'Today' },
  { id: 'budget', label: 'Budget' },
  { id: 'debt', label: 'Debt' },
];

export function Aura({ page, go, model, onAdd }) {
  const tone = page === 'debt' ? 'debt' : page === 'budget'
    ? (model.budget.overCats.length ? 'over' : 'ok')
    : model.status;
  return (
    <div className="au" data-tone={tone}>
      <header className="au-top">
        <div className="au-brand"><i />FinanceOS</div>
        <nav className="au-tabs" aria-label="Pages" style={{ '--at': NAV.findIndex((n) => n.id === page) }}>
          <span className="au-tabs-ink" aria-hidden="true" />
          {NAV.map(({ id, label }) => (
            <button key={id} className={page === id ? 'is-on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>
          ))}
        </nav>
        <button className="au-add" onClick={() => onAdd()} aria-label="Add transaction"><Plus size={20} strokeWidth={2.2} /><span>Add</span></button>
      </header>

      <main className="au-page" key={page}>
        {page === 'today' && <Today model={model} go={go} />}
        {page === 'budget' && <Budget model={model} />}
        {page === 'debt' && <Debt model={model} onAdd={onAdd} />}
      </main>
    </div>
  );
}

function Hero({ label, children, say, foot }) {
  return (
    <section className="au-hero">
      <div className="au-orb" aria-hidden="true"><i /><i /></div>
      <p className="au-hero-label">{label}</p>
      <p className="au-hero-num">{children}</p>
      {say && <p className="au-hero-say">{say}</p>}
      {foot}
    </section>
  );
}

// ─── Today ────────────────────────────────────────────────────────────────────

/** The month as a line of days: what went out on each, today, and what's due ahead. */
function Ribbon({ model }) {
  const on = useMounted(250);
  const max = Math.max(1, ...model.byDay.map((d) => d.out));
  return (
    <section className="au-sec au-ribbon-sec">
      <header><h2>{model.monthName}</h2><span>Day {model.dayOfMonth} of {model.daysInMonth}</span></header>
      <ol className={`au-ribbon${on ? ' is-on' : ''}`} aria-label="Spending by day">
        {model.byDay.map((d) => {
          const when = d.day < model.dayOfMonth ? 'past' : d.day === model.dayOfMonth ? 'now' : 'ahead';
          // Square-root scale: one rent day shouldn't flatten every other day to nothing.
          const h = d.out > 0 ? Math.max(8, Math.sqrt(d.out / max) * 100) : 0;
          return (
            <li key={d.day} className={`is-${when}${d.due.length ? ' has-due' : ''}`} style={{ '--h': `${h}%`, '--i': d.day }}
              title={`${model.monthName} ${d.day}${d.out ? `: ${money(d.out)} out` : ''}${d.due.length ? `. Due: ${d.due.map((r) => r.name).join(', ')}` : ''}`}>
              <span className="au-bar" />
              {d.due.length > 0 && <span className="au-due" />}
              {(d.day === 1 || d.day % 7 === 1 || d.day === model.dayOfMonth) && <em>{d.day === model.dayOfMonth ? 'Today' : d.day}</em>}
            </li>
          );
        })}
      </ol>
      <p className="au-key"><span><i className="is-bar" />Went out</span><span><i className="is-due" />Due</span></p>
    </section>
  );
}

function Today({ model, go }) {
  const { upcoming, needs, budget, debt, recent, status } = model;
  const spent = budget.active.filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent);
  return (
    <>
      <Hero
        label={`${model.greeting}. ${status === 'over' ? `${model.monthName} is running over by` : `Left in ${model.monthName}`}`}
        say={status === 'over' ? model.detail : status === 'empty' ? model.detail : model.detail}
        foot={(
          <div className="au-inout">
            <span>In <b>{money(model.monthIn)}</b></span>
            <span>Out <b>{money(model.monthOut)}</b></span>
          </div>
        )}
      >
        <Money value={status === 'over' ? -model.left : model.left} />
      </Hero>

      <div className="au-grid">
        <Ribbon model={model} />

        <section className="au-sec au-next">
          <header><h2>Next</h2>{upcoming.length > 0 && <span>{money(model.dueSoonTotal)} in two weeks</span>}</header>
          {upcoming.length === 0 ? <p className="au-empty">Nothing due in the next two weeks.</p> : (
            <ol className="au-line">
              {upcoming.map((r) => (
                <li key={r.id} className={r.days <= 3 ? 'is-soon' : ''}>
                  <span className="au-node" />
                  <span className="au-line-main"><b>{r.name}</b><small>{r.when}, {r.weekday} {r.dateNum}</small></span>
                  <span className="au-line-amt">{r.amount != null ? money(r.amount) : ''}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="au-sec au-where">
          <header><h2>Where it went</h2><button onClick={() => go('budget')}>Budget<ArrowRight size={15} /></button></header>
          {spent.length === 0 ? <p className="au-empty">Nothing spent yet this month.</p> : (
            <>
              <Spectrum cats={spent} total={model.monthOut} />
              <ul className="au-legend">
                {spent.slice(0, 4).map((c) => (
                  <li key={c.name} style={{ '--h': hueOf(c.name) }}>
                    <i /><span>{c.name}</span><b>{money(c.spent)}</b>
                    {c.over && <em>{pctText(c.pct)}</em>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {(needs.length > 0 || debt.has) && (
          <section className="au-sec au-side">
            {debt.has && (
              <button className="au-debt-line" onClick={() => go('debt')}>
                <span><small>Debt</small><b>{money(debt.total)}</b></span>
                <span><small>{debt.freeDate ? 'Free by' : 'Payoff'}</small><b>{debt.freeDate ?? 'Not yet'}</b></span>
                <ArrowRight size={18} />
              </button>
            )}
            {needs.length > 0 && (
              <>
                <header><h2>Worth a look</h2></header>
                <ul className="au-needs">
                  {needs.map((n) => (
                    <li key={n.key} className={`is-${n.tone}`}>
                      <button onClick={() => n.go && go(n.go)} disabled={!n.go}>
                        <span className="au-line-main"><b>{n.title}</b><small>{n.detail}</small></span>
                        <em>{n.tag}</em>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <section className="au-sec au-latest">
          <header><h2>Latest</h2></header>
          {recent.length === 0 ? <p className="au-empty">Your transactions show up here.</p> : (
            <ul className="au-rows">
              {recent.map((t) => (
                <li key={t.id} style={{ '--h': hueOf(t.category) }}>
                  <i />
                  <span className="au-line-main"><b>{t.name}</b><small>{t.category}, {t.when}</small></span>
                  <span className={`au-line-amt${t.type === 'income' ? ' is-in' : ''}`}>{t.type === 'income' ? '+' : ''}{money(t.amount, { cents: t.amount % 1 !== 0 })}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

/** All of the month's spending as one bar of light, a segment per category. */
function Spectrum({ cats, total, big }) {
  const on = useMounted(200);
  return (
    <div className={`au-spectrum${on ? ' is-on' : ''}${big ? ' is-big' : ''}`} role="img" aria-label="Spending by category">
      {cats.map((c, i) => (
        <span key={c.name} style={{ '--h': hueOf(c.name), '--w': Math.max(1.5, (c.spent / total) * 100), '--i': i }} title={`${c.name}: ${money(c.spent)}`} />
      ))}
    </div>
  );
}

// ─── Budget ───────────────────────────────────────────────────────────────────

function Budget({ model }) {
  const b = model.budget;
  const over = b.spentLimited > b.totalLimit + 0.005;
  const spent = b.active.filter((c) => c.spent > 0).sort((a, c) => c.spent - a.spent);
  return (
    <>
      <Hero
        label={b.hasLimits ? (over ? 'Over your limits by' : `Left in your ${model.monthName} limits`) : `Spent in ${model.monthName}`}
        say={b.hasLimits
          ? `${money(b.spentLimited)} of ${money(b.totalLimit)} used on day ${model.dayOfMonth} of ${model.daysInMonth}.${b.noLimitSpent > 0 ? ` ${money(b.noLimitSpent)} more has no limit.` : ''}`
          : 'No limits set yet. Set them on the Budget page of the app.'}
      >
        <Money value={b.hasLimits ? Math.abs(b.totalLimit - b.spentLimited) : model.monthOut} />
      </Hero>

      <div className="au-grid au-grid-one">
        {spent.length > 0 && (
          <section className="au-sec">
            <Spectrum cats={spent} total={model.monthOut} big />
          </section>
        )}
        <section className="au-sec">
          <header><h2>Categories</h2><span>{b.overCats.length ? `${b.overCats.length} over` : 'All within limits'}</span></header>
          {b.active.length === 0 ? <p className="au-empty">Nothing spent yet this month.</p> : (
            <ul className="au-cats">
              {b.active.map((c, i) => <Cat key={c.name} c={c} i={i} expected={b.expectedPct} />)}
            </ul>
          )}
          {b.quiet.length > 0 && <p className="au-quiet">Untouched: {b.quiet.map((c) => c.name).join(', ')}.</p>}
        </section>
      </div>
    </>
  );
}

function Cat({ c, i, expected }) {
  const on = useMounted(200 + i * 40);
  const fill = c.limit > 0 ? Math.min(100, c.pct) : 0;
  return (
    <li className={`${c.over ? 'is-over' : ''}${c.limit > 0 ? '' : ' is-open'}`} style={{ '--h': hueOf(c.name) }}>
      <div className="au-cat-head">
        <b>{c.name}</b>
        <span>{money(c.spent)}{c.limit > 0 && <small> / {money(c.limit)}</small>}</span>
      </div>
      <div className="au-track">
        {c.limit > 0 && <div className="au-fill" style={{ width: `${on ? fill : 0}%` }} />}
        {c.limit > 0 && !c.over && <i style={{ left: `${expected}%` }} />}
      </div>
      <p>
        {c.limit === 0 ? 'No limit'
          : c.over ? `${pctText(c.pct)} of the limit, ${money(c.spent - c.limit)} over`
          : c.left < 0.5 ? 'All used' : `${money(c.left)} left`}
      </p>
    </li>
  );
}

// ─── Debt ─────────────────────────────────────────────────────────────────────

const DEBT_HUES = [265, 200, 330, 160, 40, 290];

function Ring({ debts }) {
  const on = useMounted(250);
  const R = 46;
  const C = 2 * Math.PI * R;
  const gap = debts.length > 1 ? 2.2 : 0;
  let at = 0;
  return (
    <svg className={`au-ring${on ? ' is-on' : ''}`} viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r={R} className="au-ring-bg" />
      {debts.map((d, i) => {
        const len = Math.max(0.5, (d.share / 100) * C - gap);
        const seg = (
          <circle
            key={d.id} cx="50" cy="50" r={R} className="au-ring-seg"
            style={{ '--h': DEBT_HUES[i % DEBT_HUES.length], '--len': len, '--c': C, '--i': i }}
            strokeDasharray={`${on ? len : 0} ${C}`} strokeDashoffset={-at}
          />
        );
        at += (d.share / 100) * C;
        return seg;
      })}
    </svg>
  );
}

function Debt({ model, onAdd }) {
  const d = model.debt;
  if (!d.has) {
    return <Hero label="Debt" say="Add a debt on the Debt payoff page of the app and its plan shows up here.">$0</Hero>;
  }
  const pay = (x) => onAdd({ type: 'expense', category: 'Debt Payment', debtId: x.id, name: x.name, amount: x.min || '' });
  return (
    <>
      <section className="au-hero au-hero-debt">
        <div className="au-orb" aria-hidden="true"><i /><i /></div>
        <div className="au-ring-wrap">
          <Ring debts={d.debts} />
          <div className="au-ring-text">
            <p className="au-hero-label">{d.freeDate ? 'Debt-free in' : 'You owe'}</p>
            <p className="au-hero-num">{d.freeDate ? d.freeIn : money(d.total)}</p>
            {d.freeDate && <p className="au-ring-date">{d.freeDate}</p>}
          </div>
        </div>
        <p className="au-hero-say">
          {d.freeDate
            ? `${money(d.total)} owed. At ${money(d.budget)} a month, ${d.strategyLabel.toLowerCase()}, the last payment lands in ${d.freeDate}.`
            : `Interest adds about ${money(d.monthlyInterest)} a month and ${money(d.budget)} goes in, so the balance isn’t falling yet.`}
        </p>
        <div className="au-inout">
          <span>Paid this month <b>{money(d.paidThisMonth)}</b></span>
          <span>Interest a month <b>{money(d.monthlyInterest)}</b></span>
        </div>
      </section>

      <div className="au-grid au-grid-one">
        <section className="au-sec">
          <header><h2>In order</h2><span>{d.strategyLabel}</span></header>
          <ol className="au-debts">
            {d.debts.map((x, i) => (
              <li key={x.id} style={{ '--h': DEBT_HUES[i % DEBT_HUES.length] }} className={i === 0 ? 'is-first' : ''}>
                <i />
                <div className="au-debt-main">
                  <b>{x.name}</b>
                  <small>{x.apr}% APR, {x.min ? `${money(x.min)} minimum` : 'no minimum'}{x.freeDate ? `, gone ${x.freeDate}` : ''}</small>
                </div>
                <p className="au-debt-bal">{money(x.balance)}</p>
                <button onClick={() => pay(x)}>{x.minMet ? 'Pay more' : 'Pay'}</button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
