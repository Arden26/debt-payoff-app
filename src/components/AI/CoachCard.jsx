import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../hooks/useAuth.jsx';
import { Sparkles, RefreshCw, Check } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useAI, aiErrorMessage } from '../../hooks/useAI.js';
import {
  buildSnapshot, snapshotKey, hasEnoughForCoach, debtBudget, payoffImpact, strategyImpact,
} from '../../utils/insights.js';
import { STRATEGY_LABELS, formatMonths } from '../../utils/debtCalc.js';
import { fmt } from '../../utils/formatters.js';
import { Card, CardContent } from '../ui/card.jsx';
import { Button } from '../ui/button.jsx';
import { cn } from '../../lib/utils.js';

const STALE_AFTER_DAYS = 14;
const AWAY_MS = 10 * 60 * 1000;

// One automatic update per time the app is opened (or comes back after 10 minutes away), and
// only when your data changed since the last one. It stays inside the app's free daily AI cap.
let autoUpdated = false;
let hiddenAt = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) autoUpdated = false;
  });
}

/**
 * AI money coach: the model suggests where to cut and how to attack debt; the app itself
 * computes what each suggestion is worth (months and interest saved), so the numbers shown
 * are never the model's guesses.
 */
export function CoachCard({ onNavigate }) {
  const { state, dispatch } = useFinance();
  const { run, loading, error } = useAI();
  const [applied, setApplied] = useState({});
  const { account } = useAuth();
  const cloud = Boolean(account?.cloud ?? account?.admin);

  const enabled = Boolean(state.settings.aiEnabled);
  const snapshot = useMemo(() => buildSnapshot(state), [state]);
  const key = useMemo(() => snapshotKey(snapshot), [snapshot]);
  const cached = state.aiCoach;
  const coach = cached?.data ?? null;
  const ageDays = cached?.at ? (Date.now() - cached.at) / 86400000 : Infinity;
  const changed = Boolean(coach) && (cached.key !== key || ageDays > STALE_AFTER_DAYS);

  const debts = state.debts.filter((d) => parseFloat(d.balance) > 0);
  const budget = debtBudget(state.settings, state.debts);
  const strategy = state.settings.debtStrategy;

  async function refresh() {
    const res = await run('coach', { snapshot });
    if (res?.coach) {
      dispatch({ type: 'SET_AI_COACH', payload: { key, at: Date.now(), data: res.coach } });
      setApplied({});
    }
  }

  useEffect(() => {
    if (!enabled || !changed || loading || autoUpdated || !hasEnoughForCoach(snapshot)) return;
    autoUpdated = true;
    refresh();
  }, [enabled, changed, key]); // eslint-disable-line react-hooks/exhaustive-deps

  function enable() {
    dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEnabled: true } });
    if (hasEnoughForCoach(snapshot)) refresh();
  }

  const putTowardDebt = (i, amount) => {
    const extra = (parseFloat(state.settings.extraDebtPayment) || 0) + amount;
    dispatch({ type: 'UPDATE_SETTINGS', payload: { extraDebtPayment: extra } });
    setApplied((a) => ({ ...a, [i]: 'debt' }));
  };

  const setBudget = (i, category, saving) => {
    const spend = snapshot.wants[category] ?? snapshot.needs[category];
    if (spend == null) return;
    dispatch({ type: 'UPDATE_BUDGET_CATEGORY', payload: { name: category, limit: Math.max(0, Math.round(spend - saving)) } });
    setApplied((a) => ({ ...a, [i]: 'budget' }));
  };

  // ── Not enabled: explain exactly what is shared, then opt in ────────────────
  if (!enabled) {
    return (
      <Card>
        <CardContent className="pt-5 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-attention" />
            <span className="eyebrow !text-attention">AI money coach</span>
          </div>
          <p className="font-display text-xl text-foreground leading-snug">
            Find what to cut and the fastest way out of debt.
          </p>
          <p className="text-sm text-muted-foreground">
            The coach reads a summary of your last 3 months: category totals, your top merchants and subscriptions,
            debt balances and rates. No notes, dates, account details or your email are sent. It goes to a
            private server run by this app’s owner{cloud ? ', or to Cloudflare Workers AI if that’s unavailable' : ''}, and the app checks every number it suggests.
          </p>
          <Button size="sm" onClick={enable}>
            <Sparkles className="w-3.5 h-3.5" /> Turn on AI coach
          </Button>
        </CardContent>
      </Card>
    );
  }

  const totalCut = (coach?.cuts ?? []).reduce((s, c) => s + c.monthlySaving, 0);
  const totalImpact = debts.length ? payoffImpact(debts, budget, strategy, totalCut) : null;
  const stratImpact = coach?.debt && debts.length ? strategyImpact(debts, budget, strategy, coach.debt.strategy) : null;

  return (
    <Card className={cn(changed && 'needs-you')}>
      <CardContent className="pt-5 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-attention" />
            <span className="eyebrow !text-attention">AI money coach</span>
          </div>
          {coach && !loading && (
            <button
              onClick={refresh}
              className="text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" /> {changed ? 'Update' : 'Refresh'}
            </button>
          )}
        </div>

        {loading && (
          <div className="flex items-center gap-3 py-4">
            <span className="w-2 h-2 rounded-full bg-attention animate-breathe" />
            <p className="text-sm text-muted-foreground">Looking over your last 3 months…</p>
          </div>
        )}

        {error && !loading && (
          <p className="text-sm text-attention">{aiErrorMessage(error)}</p>
        )}

        {!coach && !loading && (
          hasEnoughForCoach(snapshot) ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Get a plan built from your own numbers.</p>
              <Button size="sm" onClick={refresh}><Sparkles className="w-3.5 h-3.5" /> Get my plan</Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Add income, a few expenses or a debt, then come back for a plan.</p>
          )
        )}

        {coach && !loading && (
          <>
            {changed && (
              <p className="text-xs text-attention">Your numbers have changed since this plan. Tap Update for fresh advice.</p>
            )}
            {coach.headline && (
              <p className="font-display text-xl leading-snug text-foreground">{coach.headline}</p>
            )}

            {coach.cuts.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="eyebrow">Where to cut</h3>
                {coach.cuts.map((c, i) => {
                  const impact = debts.length ? payoffImpact(debts, budget, strategy, c.monthlySaving) : null;
                  const hasBudget = state.budgetCategories.some((b) => b.name === c.category)
                    && (snapshot.wants[c.category] ?? snapshot.needs[c.category]) != null;
                  return (
                    <div key={i} className="rounded-2xl border border-border bg-background/40 p-3.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-sm font-semibold text-foreground">{c.title}</span>
                        <span className="font-mono text-sm text-income tabular-nums shrink-0">+{fmt.currency(c.monthlySaving)}/mo</span>
                      </div>
                      {c.why && <p className="text-xs text-muted-foreground">{c.why}</p>}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                        <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{c.effort} · {c.category}</span>
                        {impact && impact.monthsSaved > 0 && (
                          <span className="text-xs text-muted-foreground">
                            Toward debt: <b className="text-foreground font-semibold">{formatMonths(impact.monthsSaved)} sooner</b>, {fmt.currency(impact.interestSaved)} less interest
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {applied[i] ? (
                          <span className="flex items-center gap-1 text-xs font-semibold text-income">
                            <Check className="w-3.5 h-3.5" /> {applied[i] === 'debt' ? 'Added to your debt payment' : 'Budget updated'}
                          </span>
                        ) : (
                          <>
                            {debts.length > 0 && (
                              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => putTowardDebt(i, c.monthlySaving)}>
                                Put {fmt.currency(c.monthlySaving)} toward debt
                              </Button>
                            )}
                            {hasBudget && (
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setBudget(i, c.category, c.monthlySaving)}>
                                Set {c.category} budget
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                {totalImpact && totalImpact.monthsSaved > 0 && coach.cuts.length > 1 && (
                  <p className="text-xs text-muted-foreground px-1">
                    All together: <b className="text-foreground">{fmt.currency(totalCut)}/mo</b> would make you debt-free{' '}
                    <b className="text-foreground">{formatMonths(totalImpact.monthsSaved)} sooner</b> and save{' '}
                    <b className="text-foreground">{fmt.currency(totalImpact.interestSaved)}</b> in interest.
                  </p>
                )}
              </section>
            )}

            {coach.debt && (
              <section className="space-y-2">
                <h3 className="eyebrow">Debt plan · {STRATEGY_LABELS[coach.debt.strategy]}</h3>
                {coach.debt.why && <p className="text-sm text-foreground">{coach.debt.why}</p>}
                {coach.debt.steps.length > 0 && (
                  <ol className="space-y-1.5">
                    {coach.debt.steps.map((s, i) => (
                      <li key={i} className="flex gap-2.5 text-sm text-muted-foreground">
                        <span className="font-mono text-xs text-primary mt-0.5">{i + 1}</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {coach.debt.strategy !== strategy && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Button size="sm" variant="outline" className="h-7 text-xs"
                      onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: { debtStrategy: coach.debt.strategy } })}>
                      Switch to {STRATEGY_LABELS[coach.debt.strategy]}
                    </Button>
                    {stratImpact && stratImpact.interestSaved !== 0 && (
                      <span className="text-xs text-muted-foreground">
                        {stratImpact.interestSaved > 0
                          ? `Saves ${fmt.currency(stratImpact.interestSaved)} in interest`
                          : `Costs ${fmt.currency(-stratImpact.interestSaved)} more interest, for quicker early wins`}
                      </span>
                    )}
                  </div>
                )}
                {onNavigate && (
                  <button onClick={() => onNavigate('debt')} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
                    Open debt planner →
                  </button>
                )}
              </section>
            )}

            {coach.watchouts.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="eyebrow">Watch out for</h3>
                {coach.watchouts.map((w, i) => (
                  <p key={i} className="flex gap-2 text-sm text-muted-foreground">
                    <span className="w-1.5 h-1.5 rounded-full bg-attention mt-2 shrink-0" /> {w}
                  </p>
                ))}
              </section>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
              <p className="text-xs text-muted-foreground pt-2">
                Suggestions by AI, numbers checked by the app · {timeAgo(cached.at)} · Not financial advice
              </p>
              <button
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEnabled: false } })}
                className="text-xs text-muted-foreground hover:text-foreground pt-2"
              >
                Turn off AI
              </button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function timeAgo(ts) {
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
