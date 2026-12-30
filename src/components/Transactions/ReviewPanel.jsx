import { useMemo, useState } from 'react';
import { Landmark, Copy, Check, X, Tags, Banknote } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { INCOME_CATEGORIES, EXPENSE_CATEGORIES, getCategoryConfig } from '../../utils/categoryConfig.js';
import { confidenceLabel } from '../../utils/categorySuggest.js';
import { fmt } from '../../utils/formatters.js';
import { CardHead } from '../ui/layout.jsx';
import { viewDeposits, depositsUpTo, DEPOSIT_SORTS } from '../../utils/cleanup.js';

/**
 * Activity → To review: bank deposits waiting to be confirmed as income, transactions that look
 * like they're in the wrong category, and transactions that look like they were recorded twice.
 */
export function ReviewPanel({ duplicates, categoryFixes = [], sameMoney = [], past = [] }) {
  const { state } = useFinance();
  const inbox = state.bankInbox || [];

  if (!past.length && !inbox.length && !duplicates.length && !categoryFixes.length && !sameMoney.length) {
    return (
      <div className="card p-6 text-center space-y-1">
        <Check className="w-6 h-6 text-income mx-auto" />
        <p className="text-sm font-semibold text-foreground">All clear</p>
        <p className="text-xs text-muted-foreground">No bank deposits to check, no categories to fix and no duplicates found.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {past.length > 0 && <Earlier items={past} />}
      {sameMoney.length > 0 && <SameMoney pairs={sameMoney} />}
      {inbox.length > 0 && <Deposits inbox={inbox} />}
      {categoryFixes.length > 0 && <CategoryFixes groups={categoryFixes} />}
      {duplicates.length > 0 && <Duplicates groups={duplicates} />}
    </div>
  );
}

/** Debt payments that read like a record of earlier ones: counted this month, or left out? */
function Earlier({ items }) {
  const { dispatch } = useFinance();
  const answer = (t, pastRecord) => dispatch({ type: 'UPDATE_TRANSACTION', payload: { ...t, pastRecord } });
  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${items.length} to check`} title="Paid earlier?" />
      <p className="text-xs text-muted-foreground -mt-1">
        This looks like a record of payments you made before. Leaving it out keeps the debt as it is and takes it
        off what you spent that month.
      </p>
      <ul className="space-y-2.5">
        {items.map((t) => (
          <li key={t.id} className="rounded-xl bg-muted/40 p-3 space-y-2">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground break-words">{t.name}</div>
                <div className="text-xs text-muted-foreground break-words">{fmt.dateShort(t.date)}{t.notes ? ` · ${t.notes}` : ''}</div>
              </div>
              <span className="text-sm font-semibold tabular-nums">{fmt.currencyExact(t.amount)}</span>
            </div>
            <div className="flex gap-2 justify-end flex-wrap">
              <button onClick={() => answer(t, false)} className="btn-secondary !py-1 !px-3 text-xs">I paid it then</button>
              <button onClick={() => answer(t, true)} className="btn-primary !py-1 !px-3 text-xs">Paid earlier, leave it out</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Deposits({ inbox }) {
  const { dispatch } = useFinance();
  const [sort, setSort] = useState('newest');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [bulkCategory, setBulkCategory] = useState('Salary');
  const [upTo, setUpTo] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);

  const shown = useMemo(() => viewDeposits(inbox, { sort, min, max }), [inbox, sort, min, max]);
  // Selection only ever covers deposits still waiting.
  const live = new Set(inbox.map((t) => t.id));
  const picked = [...selected].filter((id) => live.has(id));
  const pickedTotal = inbox.filter((t) => selected.has(t.id)).reduce((sum, t) => sum + t.amount, 0);
  const allShownPicked = shown.length > 0 && shown.every((t) => selected.has(t.id));
  const beforeDate = depositsUpTo(inbox, upTo);
  const filtered = min !== '' || max !== '';

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAllShown = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allShownPicked) shown.forEach((t) => next.delete(t.id)); else shown.forEach((t) => next.add(t.id));
    return next;
  });
  const bulk = (ids, decision) => {
    dispatch({ type: 'REVIEW_INCOME_BULK', ids, decision, category: bulkCategory });
    setSelected(new Set());
    setConfirmAll(false);
  };

  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${inbox.length} waiting`} title="Bank deposits" />
      <p className="text-xs text-muted-foreground -mt-1">
        Money that came into your bank accounts. Count it as income, or skip it if it’s a transfer, refund or
        cash you already recorded.
      </p>

      {/* Quick clear-outs */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/40 p-2.5">
        <label htmlFor="skip-up-to" className="text-xs text-muted-foreground">Skip everything up to</label>
        <input
          id="skip-up-to"
          type="date"
          className="input !py-1 text-xs w-auto"
          value={upTo}
          onChange={(e) => setUpTo(e.target.value)}
        />
        <button
          onClick={() => { bulk(beforeDate.map((t) => t.id), 'skip'); setUpTo(''); }}
          disabled={!beforeDate.length}
          className="btn-secondary !py-1 !px-3 text-xs disabled:opacity-50"
        >
          Skip {beforeDate.length || ''}
        </button>
        <span className="flex-1" />
        {confirmAll ? (
          <span className="flex items-center gap-1.5 text-xs">
            Skip all {inbox.length}?
            <button onClick={() => bulk(inbox.map((t) => t.id), 'skip')} className="font-semibold text-destructive px-2 py-1 rounded-lg hover:bg-destructive/10">Yes, skip all</button>
            <button onClick={() => setConfirmAll(false)} className="text-muted-foreground px-2 py-1">No</button>
          </span>
        ) : (
          <button onClick={() => setConfirmAll(true)} className="btn-secondary !py-1 !px-3 text-xs">Skip all</button>
        )}
      </div>

      {/* Sort, amount range, select all */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer select-none">
          <input type="checkbox" aria-label={filtered ? `Select all ${shown.length} shown` : 'Select all'} className="w-4 h-4 accent-[rgb(var(--primary))]" checked={allShownPicked} onChange={toggleAllShown} />
          Select all{filtered ? ` ${shown.length} shown` : ''}
        </label>
        <span className="flex-1" />
        <select aria-label="Sort deposits" className="input !py-1 text-xs w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
          {Object.entries(DEPOSIT_SORTS).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
        </select>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          $
          <input aria-label="Minimum amount" inputMode="decimal" placeholder="min" className="input !py-1 text-xs w-16" value={min} onChange={(e) => setMin(e.target.value.replace(/[^\d.]/g, ''))} />
          –
          <input aria-label="Maximum amount" inputMode="decimal" placeholder="max" className="input !py-1 text-xs w-16" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d.]/g, ''))} />
        </span>
      </div>

      {/* What to do with the selection */}
      {picked.length > 0 && (
        <div className="sticky top-[calc(4rem+env(safe-area-inset-top,0px))] md:top-3 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-card p-2.5 shadow-lg">
          <span className="text-xs font-semibold text-foreground">
            {picked.length} selected · <span className="text-income tabular-nums">+{fmt.currencyExact(pickedTotal)}</span>
          </span>
          <span className="flex-1" />
          <select aria-label="Category for selected" className="input !py-1 text-xs w-auto" value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)}>
            {INCOME_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
          </select>
          <button onClick={() => bulk(picked, 'income')} className="btn-primary !py-1 !px-3 text-xs">Income</button>
          <button onClick={() => bulk(picked, 'skip')} className="btn-secondary !py-1 !px-3 text-xs">Skip</button>
          <button onClick={() => setSelected(new Set())} className="text-xs text-muted-foreground px-1">Clear</button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="text-xs text-muted-foreground py-3 text-center">No deposits in that amount range.</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((t) => <DepositRow key={t.id} item={t} checked={selected.has(t.id)} onToggle={() => toggle(t.id)} />)}
        </ul>
      )}
    </section>
  );
}

function DepositRow({ item, checked, onToggle }) {
  const { dispatch } = useFinance();
  const [category, setCategory] = useState(INCOME_CATEGORIES.some((c) => c.name === item.category) ? item.category : 'Other');
  return (
    <li className="py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <input
        type="checkbox"
        aria-label={`Select ${item.name}`}
        className="w-4 h-4 shrink-0 accent-[rgb(var(--primary))]"
        checked={checked}
        onChange={onToggle}
      />
      <Landmark className="w-4 h-4 text-muted-foreground shrink-0" />
      <div className="flex-1 min-w-[120px]">
        <div className="text-sm font-semibold text-foreground break-words">{item.name}</div>
        <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{fmt.dateShort(item.date)}</div>
      </div>
      <span className="text-sm font-semibold text-income tabular-nums">+{fmt.currencyExact(item.amount)}</span>
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <select
          aria-label={`Category for ${item.name}`}
          className="input !py-1 text-xs flex-1 sm:w-32"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {INCOME_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
        </select>
        <button onClick={() => dispatch({ type: 'APPROVE_INCOME', id: item.id, category })} className="btn-primary !py-1 !px-3 text-xs shrink-0">
          Income
        </button>
        <button
          onClick={() => dispatch({ type: 'IGNORE_INCOME', id: item.id })}
          className="btn-secondary !py-1 !px-3 text-xs shrink-0"
          title="Not income: don’t count it"
        >
          Skip
        </button>
      </div>
    </li>
  );
}

/**
 * Main income "Both": bank deposits close to a cash entry you logged a few days before. They're left
 * out of income until you answer, so the same money isn't counted twice.
 */
function SameMoney({ pairs }) {
  const { dispatch } = useFinance();
  const answer = (p, same) => dispatch({ type: 'SAME_MONEY', bankId: p.bank.id, cashId: p.cash.id, same });
  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${pairs.length} to check`} title="Cash you deposited?" />
      <p className="text-xs text-muted-foreground -mt-1">
        These bank deposits are close to cash you logged just before. If you deposited that cash, it’s the same
        money, so only the cash entry counts. They aren’t counted until you say. Nothing is deleted either way.
      </p>
      <ul className="space-y-2.5">
        {pairs.map((p) => (
          <li key={p.key} className="rounded-xl bg-muted/40 p-3 space-y-2">
            <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5">
              <Banknote className="w-4 h-4 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground break-words">{p.cash.name}</div>
                <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Cash · {fmt.dateShort(p.cash.date)}</div>
              </div>
              <span className="text-sm font-semibold tabular-nums text-income">+{fmt.currencyExact(p.cash.amount)}</span>
              <Landmark className="w-4 h-4 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground break-words">{p.bank.name}</div>
                <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Bank deposit · {fmt.dateShort(p.bank.date)}</div>
              </div>
              <span className="text-sm font-semibold tabular-nums text-muted-foreground">+{fmt.currencyExact(p.bank.amount)}</span>
            </div>
            <div className="flex flex-wrap gap-2 justify-end">
              <button onClick={() => answer(p, false)} className="btn-secondary !py-1 !px-3 text-xs flex items-center gap-1">
                <X className="w-3.5 h-3.5" /> Different money, count both
              </button>
              <button onClick={() => answer(p, true)} className="btn-primary !py-1 !px-3 text-xs flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Same money, count once
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Duplicates({ groups }) {
  const { dispatch } = useFinance();
  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${groups.length} found`} title="Possible duplicates" />
      <p className="text-xs text-muted-foreground -mt-1">
        These look like the same transaction recorded more than once. Removing the extra keeps one copy, with
        your name, category and notes.
      </p>
      <ul className="space-y-2.5">
        {groups.map((g) => {
          const first = g.items[0];
          return (
            <li key={g.key} className="rounded-xl bg-muted/40 p-3 space-y-2">
              <div className="flex items-start gap-3">
                <Copy className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-foreground break-words">
                    {first.name} <span className="text-muted-foreground font-normal">× {g.items.length}</span>
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                    {g.items.map((t) => fmt.dateShort(t.date)).join(' · ')} · {first.category}
                    {g.kind === 'bank' ? ' · you entered it and the bank has it too' : ''}
                    {g.kind === 'likely' ? ` · you entered it, and the bank shows ${fmt.currencyExact(g.items[1].amount)}` : ''}
                  </div>
                </div>
                <span className={`text-sm font-semibold tabular-nums ${first.type === 'income' ? 'text-income' : 'text-foreground'}`}>
                  {first.type === 'income' ? '+' : '−'}{fmt.currencyExact(first.amount)}
                </span>
              </div>
              <div className="flex gap-2 justify-end">
                <button onClick={() => dispatch({ type: 'KEEP_DUPLICATE', key: g.key })} className="btn-secondary !py-1 !px-3 text-xs flex items-center gap-1">
                  <X className="w-3.5 h-3.5" /> Keep all
                </button>
                <button onClick={() => dispatch({ type: 'MERGE_DUPLICATE', group: g })} className="btn-primary !py-1 !px-3 text-xs flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Remove extra
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Transactions that look like they're in the wrong category, grouped by merchant, with the
 * category the app suggests and why. Change moves every transaction in the group; Keep says the
 * current category is right. Either way the app remembers it for that merchant.
 */
function CategoryFixes({ groups }) {
  const { dispatch } = useFinance();
  const [showAll, setShowAll] = useState(false);
  const sure = groups.filter((g) => g.confidence >= 0.8);
  const sureCount = sure.reduce((n, g) => n + g.ids.length, 0);
  const shown = showAll ? groups : groups.slice(0, 8);

  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${groups.length} to check`} title="Categories that look wrong" />
      <p className="text-xs text-muted-foreground -mt-1">
        Suggested from the name, the bank’s description and how you’ve categorized the same place before.
        Fixing these makes your budget, spending breakdown and limits accurate.
      </p>
      {sure.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/40 p-2.5">
          <span className="text-xs text-muted-foreground flex-1">
            {sure.length} suggestions are very likely right ({sureCount} transaction{sureCount !== 1 ? 's' : ''}).
          </span>
          <button
            onClick={() => sure.forEach((g) => dispatch({ type: 'RECATEGORIZE', ids: g.ids, category: g.to }))}
            className="btn-primary !py-1 !px-3 text-xs"
          >
            Accept those {sure.length}
          </button>
        </div>
      )}
      <ul className="divide-y divide-border">
        {shown.map((g) => <CategoryFixRow key={g.key} group={g} />)}
      </ul>
      {groups.length > shown.length && (
        <button onClick={() => setShowAll(true)} className="text-xs font-semibold text-primary">
          Show {groups.length - shown.length} more
        </button>
      )}
    </section>
  );
}

function CategoryFixRow({ group: g }) {
  const { dispatch } = useFinance();
  const [category, setCategory] = useState(g.to);
  const cats = g.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const from = getCategoryConfig(g.from, g.type);
  const count = g.ids.length;
  return (
    <li className="py-3 space-y-2">
      <div className="flex items-start gap-3">
        <Tags className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-foreground break-words">
            {g.name}{count > 1 && <span className="text-muted-foreground font-normal"> × {count}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            Now in <span className="font-medium text-foreground">{from.icon} {g.from}</span>
            {' · '}{confidenceLabel(g.confidence)} <span className="font-medium text-foreground">{getCategoryConfig(g.to, g.type).icon} {g.to}</span>
          </div>
          <ul className="mt-0.5 text-xs text-muted-foreground list-disc pl-4">
            {g.reasons.slice(0, 2).map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
        <span className={`text-sm font-semibold tabular-nums ${g.type === 'income' ? 'text-income' : 'text-foreground'}`}>
          {g.type === 'income' ? '+' : '−'}{fmt.currencyExact(g.total)}
        </span>
      </div>
      <div className="flex items-center gap-2 justify-end flex-wrap">
        <select
          aria-label={`New category for ${g.name}`}
          className="input !py-1 text-xs w-auto"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {cats.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
        </select>
        <button
          onClick={() => dispatch({ type: 'CONFIRM_CATEGORY', ids: g.ids })}
          className="btn-secondary !py-1 !px-3 text-xs flex items-center gap-1"
          title={`${g.from} is right: stop suggesting a change`}
        >
          <X className="w-3.5 h-3.5" /> Keep {g.from}
        </button>
        <button
          onClick={() => (category === g.from
            ? dispatch({ type: 'CONFIRM_CATEGORY', ids: g.ids })
            : dispatch({ type: 'RECATEGORIZE', ids: g.ids, category }))}
          className="btn-primary !py-1 !px-3 text-xs flex items-center gap-1"
        >
          <Check className="w-3.5 h-3.5" /> Move {count > 1 ? `all ${count}` : ''} to {category}
        </button>
      </div>
    </li>
  );
}
