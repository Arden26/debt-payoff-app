import { Plus } from 'lucide-react';
import { useMounted } from './common.jsx';
import { money } from './model.js';

/** The top of Debt payoff in Aura: time to debt-free inside a ring of your debts. */

export const DEBT_HUES = [265, 200, 330, 160, 40, 290];

function Ring({ debts }) {
  const on = useMounted(250);
  const R = 46;
  const C = 2 * Math.PI * R;
  const gap = debts.length > 1 ? 2.2 : 0;
  let at = 0;
  return (
    <svg className="au-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r={R} className="au-ring-bg" />
      {debts.map((d, i) => {
        const len = Math.max(0.5, (d.share / 100) * C - gap);
        const seg = (
          <circle
            key={d.id} cx="50" cy="50" r={R} className="au-ring-seg"
            style={{ '--h': DEBT_HUES[i % DEBT_HUES.length], '--i': i }}
            strokeDasharray={`${on ? len : 0} ${C}`} strokeDashoffset={-at}
          />
        );
        at += (d.share / 100) * C;
        return seg;
      })}
    </svg>
  );
}

export function DebtHero({ model, onAddDebt }) {
  const d = model.debt;
  const add = <button className="au-ghost" onClick={onAddDebt}><Plus size={16} />Add debt</button>;
  if (!d.has) {
    return (
      <div className="au au-bespoke">
        <section className="au-hero">
          <div className="au-orb" aria-hidden="true"><i /><i /></div>
          <p className="au-hero-label">Debt payoff</p>
          <p className="au-hero-num">$0</p>
          <p className="au-hero-say">Nothing owed here. Add a debt to see the fastest, cheapest way out of it.</p>
          <div className="au-hero-actions">{add}</div>
        </section>
      </div>
    );
  }
  return (
    <div className="au au-bespoke">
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
        <ul className="au-ring-key">
          {d.debts.map((x, i) => (
            <li key={x.id} style={{ '--h': DEBT_HUES[i % DEBT_HUES.length] }}><i /><span>{x.name}</span><b>{money(x.balance)}</b></li>
          ))}
        </ul>
        <div className="au-inout">
          <span>Paid this month <b>{money(d.paidThisMonth)}</b></span>
          <span>Interest a month <b>{money(d.monthlyInterest)}</b></span>
        </div>
        <div className="au-hero-actions">{add}</div>
      </section>
    </div>
  );
}
