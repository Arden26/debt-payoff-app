import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { haptic } from '../lib/native.js';
import { Money, hueOf, pctText, useMounted } from './common.jsx';
import { money, compact } from './model.js';
import { SafeStrip } from '../components/ux/SafeStrip.jsx';
import { PayLink } from '../components/Shared/PayLink.jsx';
import { DebtPayments } from '../components/ux/DebtPayments.jsx';
import { PayCheck } from '../components/ux/PayCheck.jsx';
import { SetupCard } from '../components/ux/SetupCard.jsx';
import { useMore } from '../components/ux/useMore.jsx';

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

const KIND = { bill: 'Bill', subscription: 'Subscription', debt: 'Debt payment', promo: 'Promo ends', savings: 'Savings' };

/** The month as a line of days: what went out on each, today, and what's due ahead.
 *  Tap (or drag across) a day to float a card above it saying what it was. */
function Ribbon({ model }) {
  const on = useMounted(250);
  const max = Math.max(1, ...model.byDay.map((d) => d.out));
  const [sel, setSel] = useState(null);
  const secRef = useRef(null);
  const listRef = useRef(null);
  const popRef = useRef(null);
  const drag = useRef(null);
  const [pos, setPos] = useState(null);

  const pick = (day) => setSel((cur) => {
    if (cur !== day) haptic();
    return day;
  });

  // Which day is under a point: the nearest column, so a 10px-wide day is easy to hit.
  const dayAt = (x) => {
    const items = listRef.current?.children;
    if (!items?.length) return null;
    let best = null; let dist = Infinity;
    for (const li of items) {
      const r = li.getBoundingClientRect();
      const dd = Math.abs(x - (r.left + r.width / 2));
      if (dd < dist) { dist = dd; best = Number(li.dataset.day); }
    }
    return best;
  };

  const onDown = (e) => {
    if (e.button > 0) return;
    drag.current = { x: e.clientX, y: e.clientY, start: sel, moved: false };
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 6) return;
    if (!d.moved && Math.abs(e.clientY - d.y) > Math.abs(e.clientX - d.x)) { drag.current = null; return; }
    d.moved = true;
    const day = dayAt(e.clientX);
    if (day) pick(day);
  };
  const onUp = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const day = dayAt(e.clientX);
    if (!day) return;
    if (d.start === day) setSel(null); else pick(day);
  };

  // Close on a tap anywhere else, Escape, or when the page goes to the background.
  useEffect(() => {
    if (sel == null) return undefined;
    const away = (e) => { if (!secRef.current?.contains(e.target)) setSel(null); };
    const esc = (e) => { if (e.key === 'Escape') setSel(null); };
    const hide = () => { if (document.hidden) setSel(null); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [sel]);

  // Float the card over its day, kept inside the card's edges; the arrow follows the day.
  useLayoutEffect(() => {
    if (sel == null) { setPos(null); return undefined; }
    const place = () => {
      const sec = secRef.current; const pop = popRef.current;
      const li = listRef.current?.querySelector(`[data-day="${sel}"]`);
      if (!sec || !pop || !li) return;
      const s = sec.getBoundingClientRect(); const l = li.getBoundingClientRect(); const lst = listRef.current.getBoundingClientRect();
      const w = pop.offsetWidth; const pad = 8;
      const cx = l.left + l.width / 2 - s.left;
      const left = Math.min(Math.max(pad, cx - w / 2), s.width - w - pad);
      setPos({ left, arrow: Math.min(Math.max(18, cx - left), w - 18), bottom: s.bottom - lst.top + 6 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [sel]);

  const d = sel != null ? model.byDay[sel - 1] : null;
  const outs = d ? d.tx.filter((t) => t.type === 'expense').sort((a, b) => b.amount - a.amount) : [];
  const ins = d ? d.tx.filter((t) => t.type === 'income') : [];
  const when = (day) => (day < model.dayOfMonth ? 'past' : day === model.dayOfMonth ? 'now' : 'ahead');
  const dateText = (day) => {
    const dt = new Date(model.now.getFullYear(), model.now.getMonth(), day);
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  };
  const rel = (day) => {
    const n = day - model.dayOfMonth;
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    if (n === -1) return 'Yesterday';
    return n > 0 ? `In ${n} days` : `${-n} days ago`;
  };

  return (
    <section ref={secRef} className={`au-sec au-ribbon-sec${d ? ' has-pop' : ''}`}>
      <header><h2>{model.monthName}</h2><span>Day {model.dayOfMonth} of {model.daysInMonth}</span></header>
      <ol ref={listRef} className={`au-ribbon${on ? ' is-on' : ''}`} aria-label="Spending by day"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}>
        {model.byDay.map((day) => {
          const w = when(day.day);
          // Square-root scale: one rent day shouldn't flatten every other day to nothing.
          const h = day.out > 0 ? Math.max(8, Math.sqrt(day.out / max) * 100) : 0;
          const label = `${dateText(day.day)}${day.out ? `, ${money(day.out)} out` : ''}${day.due.length ? `, ${day.due.length} due` : ''}`;
          return (
            <li key={day.day} data-day={day.day}
              className={`is-${w}${day.due.length ? ' has-due' : ''}${sel === day.day ? ' is-sel' : ''}`} style={{ '--h': `${h}%`, '--i': day.day }}>
              <button type="button" className="au-day-hit" aria-label={label} aria-expanded={sel === day.day}
                onClick={(e) => { if (e.detail === 0) setSel((cur) => (cur === day.day ? null : day.day)); }}
                onKeyDown={(e) => {
                  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  const next = Math.min(model.daysInMonth, Math.max(1, day.day + step));
                  listRef.current?.querySelector(`[data-day="${next}"] button`)?.focus();
                  if (sel != null) setSel(next);
                }} />
              <span className="au-bar" />
              {day.due.length > 0 && <span className="au-due" />}
              {(day.day === model.dayOfMonth || ((day.day === 1 || day.day % 7 === 1) && Math.abs(day.day - model.dayOfMonth) > 2)) && <em>{day.day === model.dayOfMonth ? 'Today' : day.day}</em>}
            </li>
          );
        })}
      </ol>
      <p className="au-key"><span><i className="is-bar" />Went out</span><span><i className="is-due" />Due</span><span className="au-key-hint">Tap a day</span></p>

      {d && (
        <div ref={popRef} className={`au-pop${pos ? ' is-in' : ''}`} role="region" aria-live="polite" aria-label={dateText(d.day)}
          style={pos ? { left: pos.left, bottom: pos.bottom, '--arrow': `${pos.arrow}px` } : { visibility: 'hidden', bottom: 0, left: 0 }}>
          <header><b>{dateText(d.day)}</b><span>{rel(d.day)}</span></header>
          {d.due.length > 0 && (
            <ul className="au-pop-due">
              {d.due.map((r) => (
                <li key={r.id}>
                  <i aria-hidden="true" />
                  <span className="au-pop-main"><b>{r.name}</b><small className={r.days < 0 ? 'is-late' : ''}>{KIND[r.kind] || 'Due'}{r.days < 0 ? `, ${r.when}` : ''}</small></span>
                  <span className="au-pop-amt">{r.amount != null ? money(r.amount) : ''}</span>
                </li>
              ))}
            </ul>
          )}
          {when(d.day) !== 'ahead' && (d.out > 0 || d.in > 0 ? (
            <div className="au-pop-went">
              {d.out > 0 && <p className="au-pop-total"><span>Went out</span><b>{money(d.out, { cents: d.out % 1 !== 0 })}</b></p>}
              {outs.length > 0 && (
                <ul>
                  {outs.slice(0, 3).map((t) => (
                    <li key={t.id}>
                      <span className="au-pop-main"><b>{t.name || t.category}</b><small>{t.category}</small></span>
                      <span className="au-pop-amt">{money(t.amount, { cents: t.amount % 1 !== 0 })}</span>
                    </li>
                  ))}
                </ul>
              )}
              {outs.length > 3 && <p className="au-pop-more">+{outs.length - 3} more</p>}
              {d.in > 0 && (
                <p className="au-pop-total is-in"><span>Came in{ins.length === 1 && ins[0].name ? `, ${ins[0].name}` : ''}</span><b>+{money(d.in, { cents: d.in % 1 !== 0 })}</b></p>
              )}
            </div>
          ) : <p className="au-pop-none">Nothing went out.</p>)}
          {when(d.day) === 'ahead' && d.due.length === 0 && <p className="au-pop-none">Nothing due.</p>}
        </div>
      )}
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

export function Today({ model, go, onAdd }) {
  const { upcoming, needs, budget, debt, recent, status, goals } = model;
  const [nextRows, moreNext] = useMore(upcoming, 3);
  const [needRows, moreNeeds] = useMore(needs, 4);
  const spent = budget.active.filter((c) => c.spent > 0 && c.name !== 'Savings').sort((a, b) => b.spent - a.spent);
  return (
    <div className="au au-bespoke">
      <Hero
        label={`${status === 'over' ? `${model.monthName} is running over by` : status === 'empty' ? model.monthName : `Left in ${model.monthName}`}`}
        say={model.detail}
        foot={(
          <div className="au-inout">
            <span>In <b>{money(model.monthIn)}</b></span>
            <span>Spent <b>{money(model.monthOut)}</b></span>
            {model.monthSaved >= 0.5 && <span>Saved <b>{money(model.monthSaved)}</b></span>}
          </div>
        )}
      >
        <Money value={status === 'over' ? -model.left : model.left} />
      </Hero>
      <SafeStrip model={model} go={go} className="ux-safe-aura" />
      <PayCheck />
      <DebtPayments model={model} go={go} className="ux-pay-aura" />
      <div className="au-grid au-grid-one"><SetupCard go={go} onAdd={onAdd} /></div>

      <div className="au-grid">
        <Ribbon model={model} />

        <section className="au-sec au-next">
          <header><h2>Next</h2>{upcoming.length > 0 ? <span>{money(model.dueSoonTotal)} in two weeks</span> : <button onClick={() => go('subscriptions')}>Recurring<ArrowRight size={15} /></button>}</header>
          {upcoming.length === 0 ? <p className="au-empty">Nothing due in the next two weeks.</p> : (
            <ol className="au-line">
              {nextRows.map((r) => (
                <li key={r.id} className={r.days <= 3 ? 'is-soon' : ''}>
                  <span className="au-node" />
                  <span className="au-line-main"><b>{r.name}</b><small>{r.when}, {r.weekday} {r.dateNum}</small></span>
                  <span className="au-line-amt">{r.amount != null ? money(r.amount) : ''}</span>
                  <PayLink recurringId={r.recurringId} debtId={r.debtId} name={r.name} label="Pay" />
                </li>
              ))}
            </ol>
          )}
          {moreNext}
        </section>

        <section className="au-sec au-where">
          <header><h2>Where it went</h2><button onClick={() => go('budget')}>Budget<ArrowRight size={15} /></button></header>
          {spent.length === 0 ? <p className="au-empty">Nothing spent yet this month.</p> : (
            <>
              <Spectrum cats={spent} total={model.monthOut} />
              <ul className="au-legend">
                {spent.slice(0, 3).map((c) => (
                  <li key={c.name} style={{ '--h': hueOf(c.name) }}>
                    <i /><span>{c.name}</span><b>{money(c.spent)}</b>
                    {c.over && <em>{pctText(c.pct)}</em>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {model.spendNote && <p className="au-empty">{model.spendNote}</p>}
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
                  {needRows.map((n) => (
                    <li key={n.key} className={`is-${n.tone}`}>
                      <button onClick={() => n.go && go(n.go)} disabled={!n.go}>
                        <span className="au-line-main"><b>{n.title}</b><small>{n.detail}</small></span>
                        <em>{n.tag}</em>
                      </button>
                    </li>
                  ))}
                </ul>
                {moreNeeds}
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
    </div>
  );
}
