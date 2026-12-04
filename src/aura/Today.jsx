import { ArrowRight } from 'lucide-react';
import { Money, hueOf, pctText, useMounted } from './common.jsx';
import { money, compact } from './model.js';
import { DebtHealthCard } from '../components/Split/IncomePlan.jsx';

/** Today in Aura: the month in one lit number, the month as a line of days, what's next. */

export function Hero({ label, children, say, foot, className = '' }) {
  return (
    <section className={`au-hero ${className}`}>
      <div className="au-orb" aria-hidden="true"><i /><i /></div>
      <p className="au-hero-label">{label}</p>
      <p className="au-hero-num">{children}</p>
      {say && <p className="au-hero-say">{say}</p>}
      {foot}
    </section>
  );
}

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
              {(d.day === model.dayOfMonth || ((d.day === 1 || d.day % 7 === 1) && Math.abs(d.day - model.dayOfMonth) > 2)) && <em>{d.day === model.dayOfMonth ? 'Today' : d.day}</em>}
            </li>
          );
        })}
      </ol>
      <p className="au-key"><span><i className="is-bar" />Went out</span><span><i className="is-due" />Due</span></p>
    </section>
  );
}

/** All of the month's spending as one bar of light, a segment per category. */
export function Spectrum({ cats, total, big }) {
  const on = useMounted(200);
  return (
    <div className={`au-spectrum${on ? ' is-on' : ''}${big ? ' is-big' : ''}`} role="img" aria-label="Spending by category">
      {cats.map((c, i) => (
        <span key={c.name} style={{ '--h': hueOf(c.name), '--w': Math.max(1.5, (c.spent / total) * 100), '--i': i }} title={`${c.name}: ${money(c.spent)}`} />
      ))}
    </div>
  );
}

function SixMonths({ months }) {
  const on = useMounted(300);
  const max = Math.max(1, ...months.flatMap((m) => [m.in, m.out]));
  if (!months.some((m) => m.in > 0 || m.out > 0)) return null;
  return (
    <section className="au-sec au-six">
      <header><h2>Six months</h2><span className="au-key"><span><i className="is-in" />In</span><span><i className="is-out" />Out</span></span></header>
      <ol className={on ? 'is-on' : ''}>
        {months.map((m, i) => (
          <li key={m.key} className={m.now ? 'is-now' : ''} style={{ '--i': i }} title={`${m.label}: ${money(m.in)} in, ${money(m.out)} out`}>
            <div className="au-six-bars">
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

export function Today({ model, go }) {
  const { upcoming, needs, budget, debt, recent, status, goals } = model;
  const spent = budget.active.filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent);
  return (
    <div className="au au-bespoke">
      <Hero
        label={`${model.greeting}. ${status === 'over' ? `${model.monthName} is running over by` : status === 'empty' ? model.monthName : `Left in ${model.monthName}`}`}
        say={model.detail}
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
          <header><h2>Next</h2>{upcoming.length > 0 ? <span>{money(model.dueSoonTotal)} in two weeks</span> : <button onClick={() => go('subscriptions')}>Recurring<ArrowRight size={15} /></button>}</header>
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
                {spent.slice(0, 5).map((c) => (
                  <li key={c.name} style={{ '--h': hueOf(c.name) }}>
                    <i /><span>{c.name}</span><b>{money(c.spent)}</b>
                    {c.over && <em>{pctText(c.pct)}</em>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {(needs.length > 0 || debt.has || model.safe.status !== 'none') && (
          <section className="au-sec au-side">
            {model.safe.status !== 'none' && (
              <button className={`au-debt-line au-safe-line is-${model.safe.status}`} onClick={() => go('plan')}>
                <span><small>Safe to spend today</small><b>{money(model.safe.perDay)}</b></span>
                <span><small>{model.safe.payday ? 'Until payday' : 'For'}</small><b>{model.safe.payday ? new Date(`${model.safe.payday.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' }) : `${model.safe.days} days`}</b></span>
                <ArrowRight size={18} />
              </button>
            )}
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
          <header><h2>Latest</h2><button onClick={() => go('transactions')}>All<ArrowRight size={15} /></button></header>
          {recent.length === 0 ? <p className="au-empty">Your transactions show up here. Use Add to log the first one.</p> : (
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

        <SixMonths months={model.sixMonths} />

        {goals.length > 0 && (
          <section className="au-sec au-goals">
            <header><h2>Savings</h2><button onClick={() => go('savings')}>Goals<ArrowRight size={15} /></button></header>
            <ul className="au-cats">
              {goals.slice(0, 3).map((g) => (
                <li key={g.id} style={{ '--h': 160 }}>
                  <div className="au-cat-head"><b>{g.name}</b><span>{money(g.saved)}<small> / {money(g.target)}</small></span></div>
                  <div className="au-track"><div className="au-fill" style={{ width: `${Math.max(2, g.pct)}%` }} /></div>
                  <p>{g.pct >= 100 ? 'Reached' : `${money(g.target - g.saved)} to go`}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="au-classic-row">
        <DebtHealthCard />
      </div>
    </div>
  );
}
