import {
  Home, Utensils, Car, Clapperboard, HeartPulse, ShoppingBag, Zap, Sparkles, GraduationCap,
  Repeat, CreditCard, PiggyBank, Package, Briefcase, Laptop, TrendingUp, Gift, Undo2, Coins,
  Delete, Check, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../utils/categoryConfig.js';
import { buildCategoryHistory, suggestCategory } from '../utils/categorySuggest.js';
import { buildMerchantMemory, recallCategory } from '../utils/insights.js';
import { DEBT_CATEGORY, matchDebt } from '../utils/debtLink.js';
import { autofillMatches } from '../utils/recurringLink.js';
import { defaultIncomeSource, incomeMode } from '../utils/incomeSource.js';
import { todayISO, addDays } from '../utils/formatters.js';
import { useCountUp } from '../lib/motion.js';
import { useSwipeToClose, usePageLock } from '../lib/native.js';
import { money } from './model.js';
import { track } from '../lib/usage.js';

/** A dollar figure that glides to its value. */
export function Money({ value, cents = false, sign = false }) {
  const shown = useCountUp(Number(value) || 0);
  return <>{money(shown, { cents, sign })}</>;
}

/** True once the element has scrolled past `offset` px (for collapsing titles). */
export function useScrolled(offset = 24) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > offset);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [offset]);
  return scrolled;
}

/** Runs once after mount so bars and levels animate from empty to their value. */
export function useMounted(delay = 60) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  return on;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

/**
 * Adding a transaction, shared by every design: amount keypad, a name, a category the app
 * suggests from your own history, the debt a payment goes to, and cash or bank for income.
 * It saves through the same action as the rest of the app.
 */
export function useAddFlow({ preset, onSaved }) {
  const { state, dispatch } = useFinance();
  const [type, setTypeRaw] = useState(preset?.type ?? 'expense');
  const [amount, setAmount] = useState(preset?.amount ? String(preset.amount) : '');
  const [name, setName] = useState(preset?.name ?? '');
  const [category, setCategoryRaw] = useState(preset?.category ?? 'Food');
  const [debtId, setDebtId] = useState(preset?.debtId);
  // Autofill from a recurring bill or a debt (utils/recurringLink.js): the one picked, and its link.
  const [recurringId, setRecurringId] = useState(preset?.recurringId);
  const [picked, setPicked] = useState(null); // { key, name } of the suggestion used
  const [date, setDate] = useState(todayISO());
  const [incomeSource, setIncomeSource] = useState(() => defaultIncomeSource(state.settings, state.transactions));
  const [saved, setSaved] = useState(false);
  const [shake, setShake] = useState(0);
  const touched = useRef(Boolean(preset?.category));

  const memory = useMemo(() => buildMerchantMemory(state.transactions), [state.transactions]);
  const history = useMemo(() => buildCategoryHistory(state.transactions), [state.transactions]);
  const cats = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const debts = useMemo(() => (state.debts || []).filter((d) => parseFloat(d.balance) > 0), [state.debts]);
  const isDebt = type === 'expense' && category === DEBT_CATEGORY;

  const setType = (t) => {
    setTypeRaw(t);
    touched.current = false;
    setPicked(null);
    setRecurringId(undefined);
    setCategoryRaw(recallCategory(memory, name, t) || (t === 'income' ? 'Salary' : 'Food'));
  };
  const setCategory = (c) => { touched.current = true; setCategoryRaw(c); };
  const changeName = (v) => {
    setName(v);
    // Typed over an autofilled name: it's not that bill any more.
    if (picked && v !== picked.name) { setPicked(null); setRecurringId(undefined); }
    if (!touched.current) {
      const remembered = recallCategory(memory, v, type);
      if (remembered) setCategoryRaw(remembered);
    }
  };

  const suggestion = useMemo(() => {
    if (!name.trim()) return null;
    const s = suggestCategory({ type, name, category, amount: parseFloat(amount) || 0 }, { history, debts: state.debts });
    return s && s.confidence >= 0.45 && s.category !== category ? s : null;
  }, [type, name, category, amount, history, state.debts]);

  const guessed = useMemo(
    () => (isDebt && debtId === undefined ? matchDebt({ type, name, category }, state.debts) : null),
    [isDebt, debtId, type, name, category, state.debts]
  );
  const debtChoice = debtId ?? guessed?.id ?? '';

  const press = useCallback((k) => {
    setAmount((a) => {
      if (k === 'del') return a.slice(0, -1);
      if (k === '.') return a.includes('.') ? a : `${a || '0'}.`;
      if (a.includes('.') && a.split('.')[1].length >= 2) return a;
      if (a.replace('.', '').length >= 7) return a;
      return a === '0' ? k : a + k;
    });
  }, []);

  const value = parseFloat(amount) || 0;
  const ready = value > 0;

  // Bills and debts this looks like, as you type (or by amount before a name). Tap one to fill in
  // the name, amount, category and which bill or debt it paid.
  const matches = useMemo(
    () => (picked ? [] : autofillMatches(state, { type, name, amount: value })),
    [picked, state, type, name, value]
  );
  const applyMatch = (m) => {
    const f = m.fill;
    setName(f.name);
    if (!(value > 0) && f.amount > 0) setAmount(String(f.amount));
    touched.current = true;
    setCategoryRaw(f.category);
    setDebtId(f.debtId);
    setRecurringId(f.recurringId);
    setPicked({ key: m.key, name: f.name, label: m.name });
    track('add:autofill');
  };
  // Shown big while typing: "$1,234.5"
  const display = (() => {
    if (!amount) return '0';
    const [whole, frac] = amount.split('.');
    const w = Number(whole || 0).toLocaleString('en-US');
    return frac !== undefined ? `${w}.${frac}` : w;
  })();

  const save = () => {
    if (!ready) { setShake((n) => n + 1); return false; }
    const out = { type, name: name.trim() || category, amount: value, date, category, notes: '' };
    if (isDebt) out.debtId = debtChoice;
    if (recurringId) out.recurringId = recurringId;
    if (type === 'income') out.incomeSource = incomeSource;
    dispatch({ type: 'ADD_TRANSACTION', payload: out });
    track('add:quick');
    setSaved(true);
    setTimeout(() => onSaved?.(out), 900);
    return true;
  };

  const dates = [
    { label: 'Today', value: todayISO() },
    { label: 'Yesterday', value: addDays(todayISO(), -1) },
  ];

  return {
    type, setType, amount, display, value, press, keys: KEYS, setAmount,
    name, changeName, category, setCategory, cats, suggestion,
    isDebt, debts, debtChoice, setDebtId,
    matches, applyMatch, picked, clearMatch: () => { setPicked(null); setRecurringId(undefined); },
    incomeSource, setIncomeSource, askSource: type === 'income' && incomeMode(state.settings) !== undefined,
    date, setDate, dates, ready, save, saved, shake,
  };
}

/** Type digits on a keyboard too (desktop), and close with Escape. */
export function useSheetKeys(flow, onClose) {
  useEffect(() => {
    const on = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (inField) return;
      if (/^[0-9.]$/.test(e.key)) { flow.press(e.key); e.preventDefault(); }
      else if (e.key === 'Backspace') { flow.press('del'); e.preventDefault(); }
      else if (e.key === 'Enter') { flow.save(); e.preventDefault(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [flow, onClose]);
  // The page behind a sheet stays still: no scrolling, and the keyboard can't push it up.
  usePageLock();
}

/** A smooth SVG path through points (Catmull-Rom → Bézier). */
export function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  return d;
}

/** Thin a long series down to about `n` points, keeping first and last. */
export function sample(arr, n) {
  if (arr.length <= n) return arr;
  const out = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round((i * (arr.length - 1)) / (n - 1))]);
  return out;
}

// ─── Icons ────────────────────────────────────────────────────────────────────


const CAT_ICONS = {
  Housing: Home, Food: Utensils, Transport: Car, Entertainment: Clapperboard, Healthcare: HeartPulse,
  Shopping: ShoppingBag, Utilities: Zap, Personal: Sparkles, Education: GraduationCap,
  Subscriptions: Repeat, 'Debt Payment': CreditCard, Savings: PiggyBank, Other: Package,
  Salary: Briefcase, Freelance: Laptop, Investment: TrendingUp, Gift, Refund: Undo2,
};

/** One hue per category, shared by all designs so a category is recognisable anywhere. */
export const CAT_HUE = {
  Housing: 215, Food: 28, Transport: 195, Entertainment: 320, Healthcare: 350, Shopping: 275,
  Utilities: 48, Personal: 300, Education: 235, Subscriptions: 165, 'Debt Payment': 255,
  Savings: 150, Other: 220, Salary: 150, Freelance: 195, Investment: 255, Gift: 330, Refund: 28,
};

export function CatIcon({ name, type, size = 18, strokeWidth = 2 }) {
  const Icon = CAT_ICONS[name] ?? (type === 'income' ? Coins : Package);
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}

export const hueOf = (name) => CAT_HUE[name] ?? 220;

/** "412%" reads worse than "4.1×" once it's far past the limit. */
export function pctText(pct) {
  if (pct == null) return '';
  return pct >= 200 ? `${(pct / 100).toFixed(1).replace(/\.0$/, '')}×` : `${Math.round(pct)}%`;
}

// ─── Add a transaction ────────────────────────────────────────────────────────

/**
 * The add sheet. One structure, styled completely differently by each design (a glass sheet,
 * a paper slip, a dark stage): bottom sheet on a phone, a dialog on a wide screen.
 */
export function AddSheet({ preset, onClose, onSaved, savedText = 'Saved' }) {
  const flow = useAddFlow({ preset, onSaved: (t) => { onClose(); onSaved?.(t); } });
  useSheetKeys(flow, onClose);
  const [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); setTimeout(onClose, 220); };
  const sheetRef = useSwipeToClose(onClose);

  return (
    <div className={`ad-scrim${closing ? ' is-closing' : ''}`} onClick={close}>
      <div
        ref={sheetRef}
        className={`ad-sheet${flow.saved ? ' is-saved' : ''}`}
        data-type={flow.type}
        role="dialog"
        aria-modal="true"
        aria-label="Add a transaction"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ad-grab" aria-hidden="true" />
        <div className="ad-top">
          <div className="ad-seg" role="tablist" aria-label="Type">
            {[['expense', 'Money out'], ['income', 'Money in']].map(([id, label]) => (
              <button key={id} role="tab" aria-selected={flow.type === id} className={flow.type === id ? 'is-on' : ''} onClick={() => flow.setType(id)}>
                {label}
              </button>
            ))}
          </div>
          <button className="ad-close" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="ad-body">
          <div className="ad-left">
            <div key={flow.shake} className={`ad-amount${flow.shake ? ' is-shake' : ''}${flow.amount ? '' : ' is-empty'}`} aria-live="polite" role="group" aria-label="Amount">
              <span className="ad-cur">$</span>
              <span className="ad-digits">{flow.display}</span>
            </div>

            <label className="ad-name">
              <span className="ad-name-icon"><CatIcon name={flow.category} type={flow.type} /></span>
              <input
                value={flow.name}
                onChange={(e) => flow.changeName(e.target.value)}
                placeholder={flow.type === 'income' ? 'Where from? e.g. Paycheck' : 'What was it? e.g. Groceries'}
                aria-label="Description"
                name="txn-description"
                maxLength={60}
                enterKeyHint="done"
                // "done" on the iPhone keyboard puts the keyboard away so the keypad and
                // the Add button are back in view.
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="sentences"
                spellCheck={false}
                data-form-type="other"
                data-lpignore="true"
              />
            </label>
            {flow.matches.length > 0 && (
              <div className="ad-fill" role="group" aria-label="Fill in from">
                {flow.matches.map((m) => (
                  <button key={m.key} className="ad-fill-btn" onClick={() => flow.applyMatch(m)} aria-label={`Fill in ${m.name}, ${m.detail}`}>
                    <strong>{m.name}</strong>
                    <span>{m.detail}</span>
                  </button>
                ))}
              </div>
            )}
            {flow.picked && (
              <div className="ad-filled">
                <span>Filled in from <strong>{flow.picked.label}</strong></span>
                <button onClick={flow.clearMatch} aria-label="Don’t link this to a bill or debt">Undo link</button>
              </div>
            )}
            {flow.suggestion && !flow.picked && (
              <button className="ad-suggest" onClick={() => flow.setCategory(flow.suggestion.category)}>
                Looks like <strong>{flow.suggestion.category}</strong>. Use it
              </button>
            )}

            <div className="ad-chips" role="listbox" aria-label="Category">
              {flow.cats.map((c) => (
                <button
                  key={c.name}
                  role="option"
                  aria-selected={flow.category === c.name}
                  className={`ad-chip${flow.category === c.name ? ' is-on' : ''}`}
                  style={{ '--h': hueOf(c.name) }}
                  onClick={() => flow.setCategory(c.name)}
                >
                  <CatIcon name={c.name} type={flow.type} size={15} />
                  {c.name === 'Debt Payment' ? 'Debt' : c.name}
                </button>
              ))}
            </div>

            {flow.isDebt && flow.debts.length > 0 && (
              <div className="ad-row">
                <span className="ad-row-label">Which debt</span>
                <div className="ad-pills">
                  {flow.debts.map((d) => (
                    <button key={d.id} className={flow.debtChoice === d.id ? 'is-on' : ''} onClick={() => flow.setDebtId(d.id)}>
                      {d.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {flow.type === 'income' && (
              <div className="ad-row">
                <span className="ad-row-label">Paid in</span>
                <div className="ad-pills">
                  {[['cash', 'Cash'], ['bank', 'Bank']].map(([id, label]) => (
                    <button key={id} className={flow.incomeSource === id ? 'is-on' : ''} onClick={() => flow.setIncomeSource(id)}>{label}</button>
                  ))}
                </div>
              </div>
            )}
            <div className="ad-row">
              <span className="ad-row-label">When</span>
              <div className="ad-pills">
                {flow.dates.map((d) => (
                  <button key={d.value} className={flow.date === d.value ? 'is-on' : ''} onClick={() => flow.setDate(d.value)}>{d.label}</button>
                ))}
                <label className={`ad-date${flow.dates.some((d) => d.value === flow.date) ? '' : ' is-on'}`}>
                  <span aria-hidden="true">{flow.dates.some((d) => d.value === flow.date) ? 'Other date' : new Date(`${flow.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  <input type="date" value={flow.date} max="2099-12-31" onChange={(e) => e.target.value && flow.setDate(e.target.value)} aria-label="Another date" />
                </label>
              </div>
            </div>
          </div>

          <div className="ad-right">
            <div className="ad-keys">
              {flow.keys.map((k) => (
                <button key={k} className={`ad-key${k === 'del' ? ' is-del' : ''}`} onClick={() => flow.press(k)} aria-label={k === 'del' ? 'Delete' : k}>
                  {k === 'del' ? <Delete size={22} /> : k}
                </button>
              ))}
            </div>
            <button className="ad-save" onClick={flow.save} disabled={flow.saved} aria-disabled={!flow.ready}>
              {flow.type === 'income' ? 'Add money in' : flow.isDebt ? 'Add payment' : 'Add money out'}
            </button>
          </div>
        </div>

        <div className="ad-done" aria-hidden={!flow.saved}>
          <span className="ad-done-mark"><Check size={34} strokeWidth={3} /></span>
          <span className="ad-done-text">{savedText}</span>
          <span className="ad-done-sub">{money(flow.value, { cents: flow.value % 1 !== 0 })} {flow.type === 'income' ? 'in' : 'out'}, {flow.category === 'Debt Payment' ? 'debt payment' : flow.category.toLowerCase()}</span>
        </div>
      </div>
    </div>
  );
}
