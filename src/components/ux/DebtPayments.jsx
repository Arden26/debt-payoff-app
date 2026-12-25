import { useState } from 'react';
import { ChevronRight, ChevronDown, Sparkles } from 'lucide-react';
import { money } from '../../aura/model.js';
import { PayLink } from '../Shared/PayLink.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { payLinkFor } from '../../utils/payLink.js';

/**
 * Debt payments on Today, in every style: what to pay from each paycheck. Due-soon payments
 * first (weekly, monthly, yearly, each on its own date), then the plan's extra on the debt your
 * strategy picks. The numbers are freedom.payments (utils/freedom.js → debtPayments).
 */

const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const dayShort = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const OFTEN = { weekly: 'Weekly', 'every 2 weeks': 'Every 2 wks', monthly: 'Monthly', 'every 3 months': 'Quarterly', yearly: 'Yearly' };
const PAID = { 7: 'weekly', 14: 'every 2 weeks', 15: 'twice a month', 30: 'monthly' };

/** "Rent", "2 bills", "1 bill and 1 subscription". */
function otherTitle(w) {
  const others = w.due.filter((d) => !d.isDebt);
  const subs = others.filter((d) => d.kind === 'subscription').length;
  const bills = others.length - subs;
  if (others.length === 1) return others[0].kind === 'subscription' ? '1 subscription' : '1 bill';
  const part = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return [bills && part(bills, 'bill'), subs && part(subs, 'subscription')].filter(Boolean).join(' and ');
}

function Group({ w, go }) {
  const { state } = useFinance();
  // The bills folded into one "2 bills" row that have a payment website get a line each.
  const linkedBills = w.due.filter((d) => !d.isDebt && payLinkFor(state, d));
  const empty = w.debtDue.length === 0 && w.extras.length === 0 && w.toStarter < 0.5 && w.otherCount === 0;
  return (
    <li className="ux-pay-group">
      <p className="ux-pay-when">
        <b>{w.title}</b>
        {w.income > 0 && <span>about {money(w.income)}</span>}
      </p>
      {empty ? <p className="ux-pay-none">Nothing due.</p> : (
        <ul>
          {w.debtDue.map((d) => (
            <li key={d.id} className={`${d.late ? 'is-late' : d.early ? 'is-early' : ''}${payLinkFor(state, d) ? ' has-link' : ''}`}>
              <button type="button" onClick={() => go('debt')}>
                <span className="ux-pay-main">
                  <b>{d.name}</b>
                  <small>
                    {d.late ? `Was due ${dayShort(d.dueDate)}` : `Due ${day(d.date)}`}
                    {d.early ? ', pay before payday' : ''}
                  </small>
                </span>
                <em className="ux-pay-often">{d.late ? 'Late' : OFTEN[d.often] ?? d.often}</em>
                <span className="ux-pay-amt">{money(d.amount, { cents: d.amount % 1 !== 0 })}</span>
              </button>
              <PayLink debtId={d.debtId} recurringId={d.recurringId} name={d.name} label="Pay" />
            </li>
          ))}
          {w.otherCount > 0 && (
            <li className="is-other">
              <button type="button" onClick={() => go('subscriptions')}>
                <span className="ux-pay-main">
                  <b>{otherTitle(w)}</b>
                  <small>{w.due.filter((d) => !d.isDebt).slice(0, 3).map((d) => (d.late ? `${d.name} (late)` : d.name)).join(', ')}</small>
                </span>
                <span className="ux-pay-amt">{money(w.otherTotal)}</span>
              </button>
            </li>
          )}
          {linkedBills.map((d) => (
            <li key={`link-${d.id}`} className="is-link">
              <PayLink recurringId={d.recurringId} label={`Pay ${d.name}`} />
            </li>
          ))}
          {w.toStarter >= 0.5 && (
            <li className="is-extra">
              <button type="button" onClick={() => go('savings')}>
                <span className="ux-pay-main"><b>Starter fund</b><small>Your safety buffer first, then extra on debt</small></span>
                <Sparkles size={15} aria-hidden="true" />
                <span className="ux-pay-amt">{money(w.toStarter)}</span>
              </button>
            </li>
          )}
          {w.extras.map((e) => (
            <li key={e.debtId} className="is-extra">
              <button type="button" onClick={() => go('debt')}>
                <span className="ux-pay-main">
                  <b>Extra on {e.name}</b>
                  <small>{e.clears ? 'Pays it off' : e.nextDue && e.nextDue > w.to ? `Not due until ${dayShort(e.nextDue)}, so it all goes to the balance` : 'On top of what’s due'}</small>
                </span>
                <Sparkles size={15} aria-hidden="true" />
                <span className="ux-pay-amt">{money(e.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {w.note && <p className="ux-pay-note">{w.note}</p>}
    </li>
  );
}

export function DebtPayments({ model, go, className = '' }) {
  const p = model.payments;
  const [more, setMore] = useState(false);
  if (!p?.ready) return null;
  const [now, pay1, pay2] = p.windows;
  const hasNow = now.debtDue.length > 0 || now.extras.length > 0 || now.otherCount > 0 || now.toStarter >= 0.5;
  const shown = [...(hasNow ? [now] : []), pay1, ...(more ? [pay2] : [])];
  const next = p.next;
  const paid = p.payday ? PAID[p.cadence.days] : null;
  return (
    <section className={`ux-pay ${className}`} aria-labelledby="ux-pay-title">
      <header>
        <h2 id="ux-pay-title">Debt payments</h2>
        <button type="button" onClick={() => go('debt')}>Plan<ChevronRight size={15} aria-hidden="true" /></button>
      </header>
      {next ? (
        <div className={`ux-pay-next${next.late ? ' is-late' : ''}`}>
          <small>{next.late ? 'Pay now' : 'Next up'}</small>
          <b>{next.name} <span>{money(next.amount, { cents: next.amount % 1 !== 0 })}</span></b>
          <span>{next.late ? `It was due ${dayShort(next.dueDate)}` : `Due ${day(next.date)}`}</span>
          <PayLink debtId={next.debtId} recurringId={next.recurringId} name={next.name} />
        </div>
      ) : (
        <p className="ux-pay-next is-clear"><small>Next up</small><b>Nothing due for a while</b>{p.focus && <span>Extra goes on {p.focus.name}</span>}</p>
      )}
      <p className="ux-pay-how">
        {paid ? `You get paid ${paid}${p.irregular ? ', but it moves around' : ''}. ` : 'No paydays logged yet, so this goes week by week. '}
        {p.focus ? `What’s due comes first, then extra on ${p.focus.name}: ${p.focus.why}.` : ''}
      </p>
      <ol className="ux-pay-groups">
        {shown.map((w) => <Group key={w.key} w={w} go={go} />)}
      </ol>
      <button type="button" className="ux-pay-more" aria-expanded={more} onClick={() => setMore(!more)}>
        {more ? 'Show less' : `Then ${pay2.title.replace('Payday', 'payday')}`}
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {p.later.length > 0 && (
        <ul className="ux-pay-later">
          {p.later.slice(0, 2).map((l) => (
            <li key={l.id}>
              Set aside <b>{money(l.perPaycheck)}</b> a {p.payday ? 'paycheck' : 'week'} for {l.name} ({l.often}, {money(l.amount)} on {dayShort(l.date)}).
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
