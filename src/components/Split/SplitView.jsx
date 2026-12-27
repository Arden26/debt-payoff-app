import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { PageHeader } from '../ui/layout.jsx';
import { fmt } from '../../utils/formatters.js';
import { BREAKDOWNS, SPLIT_STEP, SPLIT_VIEWS, parseAmount, resolveSplitView, chosenPlanId } from '../../utils/splitCalc.js';
import { buildIncomePlan, splitPaycheck } from '../../utils/incomePlan.js';
import { cn } from '../../lib/utils.js';
import { SPLIT_DOT as DOT } from './IncomePlan.jsx';
import { PaycheckActions, takeSplitAmount } from './Paycheck.jsx';

const SHORT = { everyday: 'Day-to-day' };

const pill = (active) => cn(
  'px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors',
  active ? 'border-primary/50 bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
);

/**
 * Split calculator: type an amount and see how each budget breakdown shares it out.
 * The amount is never saved or logged. Which plans to show (all, the suggested one, or one the
 * person picks) is saved with their settings, so it follows them across devices.
 */
export function SplitView() {
  const { state, dispatch } = useFinance();
  // "Split it" after logging pay hands the amount over (see Paycheck.jsx).
  const [text, setText] = useState('');
  useEffect(() => {
    const onHash = () => { const a = takeSplitAmount(); if (a) setText(String(a)); };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const amount = parseAmount(text);

  // Same recommendation as What you can afford, so "Suggested" follows it as income and spending change.
  const income = useMemo(
    () => buildIncomePlan(state),
    [state.transactions, state.debts, state.settings, state.recurringItems] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const recommendedId = income.ready ? income.recommendedId : undefined;
  const plans = income.plans ?? BREAKDOWNS; // the Flexible plan first, once there are bills to plan around
  // Until a choice is made here, show your plan alone: every plan at once is a lot of cards.
  const firstView = !recommendedId ? 'all' : plans.some((p) => p.id === state.settings?.planChoice) ? 'pick' : 'suggested';
  const view = resolveSplitView({ ...state.settings, splitView: state.settings?.splitView ?? firstView }, recommendedId, plans);
  const yourPlanId = chosenPlanId(state.settings, recommendedId);
  const save = (payload) => dispatch({ type: 'UPDATE_SETTINGS', payload });
  // "Suggested" and "Pick one" also set your plan for the whole app (see chosenPlanId).
  const showView = (id) => save(
    id === 'suggested' ? { splitView: id, planChoice: 'suggested' }
      : id === 'pick' ? { splitView: id, planChoice: view.pickedId }
        : { splitView: id }
  );
  const minimumsNote = income.ready && income.minimumsShare > 0 && view.plans.some((b) => !b.flexible);
  // Actions follow your plan, or the one plan on screen.
  const yourPlan = view.plans.length === 1 ? view.plans[0] : plans.find((b) => b.id === yourPlanId);
  const single = view.plans.length === 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Split calculator"
        subtitle="Type an amount to see where it goes. It isn’t saved."
      />

      <div className="card p-5">
        <label htmlFor="split-amount" className="eyebrow block mb-2">Amount to split</label>
        <div className="relative max-w-sm">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 font-display text-2xl text-muted-foreground pointer-events-none">$</span>
          <input
            id="split-amount"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="0.00"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
            className="w-full h-14 rounded-xl border border-input bg-background pl-9 pr-4 font-display text-3xl tabular-nums text-foreground placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

        <div className="mt-5 space-y-3">
          {/* One row of three equal buttons: they never wrap, even on a 320px phone. */}
          <div className="space-y-1.5 min-w-0">
            <span className="eyebrow block">Show</span>
            <div className="grid grid-cols-3 gap-1.5 max-w-sm" role="radiogroup" aria-label="Plans to show">
            {SPLIT_VIEWS.map((v) => (
              <button
                key={v.id}
                role="radio"
                aria-checked={view.mode === v.id}
                onClick={() => showView(v.id)}
                className={cn(pill(view.mode === v.id), 'min-w-0 px-1 whitespace-nowrap text-center')}
              >
                {v.label}
              </button>
            ))}
            </div>
          </div>

          {view.mode === 'pick' && (
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Plan">
              <span className="eyebrow mr-1">Plan</span>
              {plans.map((b) => (
                <button
                  key={b.id}
                  role="radio"
                  aria-checked={view.pickedId === b.id}
                  onClick={() => save({ splitPlan: b.id, planChoice: b.id })}
                  className={pill(view.pickedId === b.id)}
                >
                  {b.label}
                  {b.id === recommendedId && <span className="ml-1 text-income">★</span>}
                </button>
              ))}
            </div>
          )}

          {minimumsNote && (
            <Fold label="Why does some go to debt first?">
              Your debt minimums are {Math.round(income.minimumsShare * 100)}% of the income your plan uses, so that part of any amount goes to them first and the rest is split by the percentages. That’s how your plan splits your pay too.
            </Fold>
          )}

          {view.mode === 'suggested' && (
            <p className="text-sm text-muted-foreground">
              {view.fallback
                ? 'No suggestion yet. Log your income (Add transaction → Income) and this shows the plan that fits you. Showing all plans for now.'
                : <>{income.recommendedReason} This updates on its own each time you log income. <a href="#/plan" className="underline underline-offset-2 hover:text-foreground">See why</a></>}
            </p>
          )}
        </div>
      </div>

      <div className={cn('grid grid-cols-1 gap-4 items-stretch', single ? 'max-w-xl' : 'md:grid-cols-2')}>
        {view.plans.map((b) => {
          const { parts, leftover } = splitPaycheck(amount, b.shares, income);
          return (
            <section key={b.id} className="card p-5 flex flex-col gap-4" aria-label={`${b.label} breakdown`}>
              <h3 className="font-display text-lg leading-tight tracking-tight text-foreground">
                {b.label}
                {b.id === recommendedId && <span className="ml-2 align-middle text-xs font-sans font-semibold text-income">★ Suggested</span>}
                {!single && b.id === yourPlanId && <span className="ml-2 align-middle text-xs font-sans font-semibold text-primary">Your plan</span>}
              </h3>

              <div className="flex h-2 rounded-full overflow-hidden bg-muted" aria-hidden="true">
                {parts.filter((p) => p.percent > 0).map((p) => (
                  <div key={p.id} className={DOT[p.tone]} style={{ width: `${p.percent}%` }} />
                ))}
              </div>

              <ul className="space-y-2.5">
                {parts.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm">
                    <span className={cn('w-2 h-2 rounded-full shrink-0', DOT[p.tone])} />
                    <span className="text-foreground shrink-0">{b.flexible ? SHORT[p.id] ?? p.label : p.label}</span>
                    <span className="text-xs text-muted-foreground tabular-nums min-w-0 truncate">
                      {b.flexible ? b.notes[p.id] : p.id === 'debt' && p.required > 0 ? `min ${fmt.currency(p.required)} + ${p.percent}%` : `${p.percent}%`}
                    </span>
                    <span className={cn(
                      'ml-auto font-semibold tabular-nums',
                      p.percent === 0 ? 'text-muted-foreground' : 'text-foreground'
                    )}>
                      {fmt.currency(p.amount)}
                    </span>
                  </li>
                ))}
              </ul>

              {b.flexible && b.uncovered.map((u) => <p key={u.id} className="text-xs text-attention">{u.text}</p>)}

              <div className="mt-auto pt-3 border-t border-border flex items-center gap-2 text-sm">
                <span className="w-2 h-2 rounded-full shrink-0 border border-muted-foreground/60" />
                <span className="text-muted-foreground">Not assigned (under ${SPLIT_STEP})</span>
                <span className="ml-auto tabular-nums text-muted-foreground">{fmt.currencyExact(leftover)}</span>
              </div>
            </section>
          );
        })}
      </div>

      {amount > 0 && yourPlan && (
        <PaycheckActions parts={splitPaycheck(amount, yourPlan.shares, income).parts} planLabel={yourPlan.label} />
      )}

      <a href="#/plan" className="card p-5 flex items-center gap-3 hover:border-foreground/20 transition-colors">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Based on your income</div>
          <div className="font-display text-lg text-foreground">Your plan</div>
          <p className="text-sm text-muted-foreground">What you can afford, healthy debt and what to do with spare money.</p>
        </div>
        <span aria-hidden="true" className="text-muted-foreground">→</span>
      </a>
    </div>
  );
}

/** A one-line question that opens its answer, so explanations don't push the numbers off screen. */
function Fold({ label, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="text-xs font-semibold text-primary hover:underline min-h-[32px]" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide' : label}
      </button>
      {open && <p className="text-sm text-muted-foreground mt-1">{children}</p>}
    </div>
  );
}
