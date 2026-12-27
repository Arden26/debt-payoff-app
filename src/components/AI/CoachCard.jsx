import { useMemo } from 'react';
import { ChevronRight, Compass, Sparkles } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { coachPlan } from '../../utils/coach.js';
import { formatMonths } from '../../utils/debtCalc.js';
import { usd } from '../../utils/brain.js';
import { fmt } from '../../utils/formatters.js';
import { Card, CardContent } from '../ui/card.jsx';
import { openAssistant, useAssistantAllowed } from './Assistant.jsx';

const MAX_SUBS = 4;

/** Where each move is dealt with (the part of its id before the colon). No entry: it's text only. */
const GO = { behind: 'subscriptions', underwater: 'debt', rate: 'debt', util: 'debt', extra: 'debt', planned: 'planned', starter: 'savings', checkin: 'checkin' };

/**
 * The money coach: the few things to do now and what could be cut. The app works it all out
 * (utils/coach.js), so it changes with your numbers and needs no AI, no connection and no Update
 * button. Talking it through is what the assistant is for.
 */
export function CoachCard() {
  const { state } = useFinance();
  const canAsk = useAssistantAllowed();
  const c = useMemo(() => coachPlan(state), [state]);
  const shown = c.subs.slice(0, MAX_SUBS);
  const more = c.subs.length - shown.length;
  const quiet = !c.moves.length && !c.subs.length && !c.asks.length;

  return (
    <Card>
      <CardContent className="pt-5 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-attention" />
            <span className="eyebrow !text-attention">Money coach</span>
          </h2>
          {canAsk && (
            <button onClick={openAssistant} className="text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors">
              <Sparkles className="w-3 h-3" /> Ask about this
            </button>
          )}
        </div>

        {quiet && <p className="text-sm text-muted-foreground">Nothing needs you right now. Keep logging and this shows what to do next.</p>}

        {c.moves.length > 0 && (
          <section className="space-y-2">
            <h3 className="eyebrow">Do this first</h3>
            <ol className="divide-y divide-border">
              {c.moves.map((m, i) => {
                const page = GO[m.id.split(':')[0]];
                const body = (
                  <>
                    <span className="font-mono text-xs text-primary mt-0.5">{i + 1}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-foreground">{m.title}</span>
                      <span className="block text-xs text-muted-foreground mt-0.5">{m.detail}</span>
                    </span>
                    {page && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 self-center" aria-hidden="true" />}
                  </>
                );
                return (
                  <li key={m.id}>
                    {page
                      ? <button className="w-full flex items-start gap-2.5 py-2.5 text-left" onClick={() => { window.location.hash = `/${page}`; }}>{body}</button>
                      : <div className="flex items-start gap-2.5 py-2.5">{body}</div>}
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {(shown.length > 0 || c.asks.length > 0) && (
          <section className="space-y-2">
            <h3 className="eyebrow">What you could cut</h3>
            {shown.length > 0 && (
              <>
                <p className="text-sm text-muted-foreground">
                  {c.subs.length === 1 ? 'One subscription costs' : `${c.subs.length} subscriptions cost`} <b className="text-foreground font-semibold">{usd(c.total)} a month</b>. Cancel any you don’t use.
                </p>
                <ul className="divide-y divide-border">
                  {shown.map((s) => (
                    <li key={s.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 text-foreground [overflow-wrap:anywhere]">
                        {s.name}{!s.tracked && <span className="block text-xs text-muted-foreground">Not in Recurring. Still using it?</span>}
                      </span>
                      <span className="font-semibold tabular-nums shrink-0">{usd(s.monthly)}/mo</span>
                    </li>
                  ))}
                </ul>
                {more > 0 && (
                  <button className="text-xs font-semibold text-muted-foreground hover:text-foreground" onClick={() => { window.location.hash = '/subscriptions'; }}>
                    {more} more in Recurring →
                  </button>
                )}
              </>
            )}
            {c.asks.slice(0, 2).map((a) => (
              <p key={a.id} className="text-sm text-muted-foreground">
                <b className="text-foreground font-semibold">{a.name}</b> is {usd(a.monthly)} a month. Call and ask for a lower price.
              </p>
            ))}
            {c.gap > 0 && shown.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {fmt.currency(c.gap)} more goes out than comes in each month, so what you cut goes to that first.
              </p>
            )}
            {c.impact?.monthsSaved > 0 && (
              <p className="text-xs text-muted-foreground">
                Put all {usd(c.total)} toward debt and you’re debt-free <b className="text-foreground">{formatMonths(c.impact.monthsSaved)} sooner</b>, with {fmt.currency(c.impact.interestSaved)} less interest.
              </p>
            )}
          </section>
        )}

        <p className="text-xs text-muted-foreground pt-3 border-t border-border">Worked out from your numbers, always up to date. Not financial advice.</p>
      </CardContent>
    </Card>
  );
}
