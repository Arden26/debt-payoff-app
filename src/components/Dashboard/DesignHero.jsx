import { ArrowDownLeft, ArrowUpRight, Check, AlertTriangle, Wifi } from 'lucide-react';
import { fmt } from '../../utils/formatters.js';
import { BrandMark } from '../Layout/Brand.jsx';
import { cn } from '../../lib/utils.js';
import { useRef } from 'react';
import { CountUp } from '../ui/CountUp.jsx';
import { useTilt } from '../../lib/motion.js';

/**
 * The top of Today for styles that bring their own layout (Mint, Vault, Sky, Bloom).
 * Same numbers as the classic header: this month's money in, money out and what's left.
 */
export function DesignHero({ layout, greeting, mood, date, monthName, income, expenses, net }) {
  const spentPct = income > 0 ? Math.round((expenses / income) * 100) : expenses > 0 ? 100 : 0;
  const props = { greeting, mood, date, monthName, income, expenses, net, spentPct };
  if (layout === 'mint') return <MintHero {...props} />;
  if (layout === 'vault') return <VaultHero {...props} />;
  if (layout === 'sky') return <SkyHero {...props} />;
  if (layout === 'bloom') return <BloomHero {...props} />;
  return null;
}

const signed = (n) => `${n < 0 ? '−' : ''}${fmt.currency(Math.abs(n))}`;
const money = (n) => fmt.currency(n);
const Signed = ({ value }) => <CountUp value={value} format={signed} />;
const Money = ({ value }) => <CountUp value={value} format={money} />;
const Pct = ({ value }) => <CountUp value={value} format={(n) => `${Math.round(n)}%`} />;

/**
 * One plain sentence about this month's spending against income. When spending is more than
 * came in, it says by how much rather than showing a huge percentage.
 */
function verdictOf(income, expenses, spentPct) {
  if (income <= 0 && expenses <= 0) return { over: false, text: 'Log your pay to see how much of it you’ve spent.' };
  if (income <= 0) return { over: true, text: `No income counted this month yet, and ${fmt.currency(expenses)} has gone out.` };
  if (expenses > income) return { over: true, text: `You’ve spent ${fmt.currency(expenses - income)} more than came in this month.` };
  if (spentPct <= 50) return { over: false, text: `${spentPct}% of this month’s income spent. Looks good.` };
  if (spentPct <= 90) return { over: false, text: `${spentPct}% of this month’s income spent. Keep an eye on it.` };
  return { over: true, text: `${spentPct}% of this month’s income spent. Nearly all of it.` };
}

function Verdict({ income, expenses, spentPct, className }) {
  const v = verdictOf(income, expenses, spentPct);
  return (
    <p className={cn('flex items-start gap-1.5 text-[13px] leading-snug', className)}>
      {v.over
        ? <AlertTriangle className="w-4 h-4 shrink-0 mt-px verdict-warn" />
        : <Check className="w-4 h-4 shrink-0 mt-px verdict-ok" />}
      <span>{v.text}</span>
    </p>
  );
}

// ── Mint: mint header with balance and spend, a pill meter, then the sheet ────────
function MintHero({ greeting, date, monthName, income, expenses, net, spentPct }) {
  return (
    <section className="page-band hero-mint">
      <div className="space-y-5 lg:grid lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-10 lg:space-y-0 lg:items-end">
        <header>
          <h1 className="font-display text-[26px] sm:text-[30px] leading-tight">{greeting}</h1>
          <p className="text-sm hero-muted mt-0.5">{date}</p>
        </header>
        <div className="space-y-4">
          <div className="grid grid-cols-2">
            <div className="pr-4">
              <div className="flex items-center gap-1.5 text-[13px] hero-muted"><ArrowUpRight className="w-4 h-4 hero-chip" /> Left in {monthName}</div>
              <div className="font-display text-[26px] sm:text-[30px] leading-tight mt-1 tabular-nums"><Signed value={net} /></div>
            </div>
            <div className="pl-4 border-l hero-divider">
              <div className="flex items-center gap-1.5 text-[13px] hero-muted"><ArrowDownLeft className="w-4 h-4 hero-chip" /> Total spent</div>
              <div className="font-display text-[26px] sm:text-[30px] leading-tight mt-1 tabular-nums hero-out"><Money value={expenses} /></div>
            </div>
          </div>
          <MintMeter income={income} expenses={expenses} spentPct={spentPct} />
          <Verdict income={income} expenses={expenses} spentPct={spentPct} />
        </div>
      </div>
    </section>
  );
}

/** Mint's pill meter: how much of the income has gone out (or that it all has, and then some). */
function MintMeter({ income, expenses, spentPct }) {
  const over = expenses > income;
  const fill = income > 0 ? Math.min(100, spentPct) : expenses > 0 ? 100 : 0;
  return (
    <div className={cn('hero-meter relative h-8 rounded-full overflow-hidden', over && 'is-over')} role="img"
      aria-label={over ? `Spent ${fmt.currency(expenses - income)} more than income` : `${spentPct}% of income spent`}>
      <div className="hero-meter-fill absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(fill, 14)}%` }} />
      <div className="relative z-10 h-full flex items-center justify-between px-3 text-xs font-semibold tabular-nums">
        <span className="hero-meter-label">{over ? 'All of it, and more' : <Pct value={spentPct} />}</span>
        {!over && fill < 72 && <span>of <Money value={income} /></span>}
      </div>
    </div>
  );
}

// ── Vault: big headline on the left, your month as a payment card ─────────────────
function VaultHero({ greeting, mood, date, monthName, income, expenses, net }) {
  const card = useRef(null);
  useTilt(card, { max: 12 });
  return (
    <section className="grid gap-6 lg:gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-end">
      <header>
        <div className="eyebrow mb-3">{date}</div>
        <h1 className="font-display text-[40px] sm:text-[52px] xl:text-[60px] leading-[0.98]">
          {greeting},<br />
          <span className={cn('hero-accent')}>{mood.text}</span>
        </h1>
      </header>
      <div className="hero-card-wrap w-full max-w-[460px]">
      <div ref={card} className="hero-card relative w-full aspect-[1.586] rounded-[1.75rem] p-5 sm:p-6 flex flex-col justify-between overflow-hidden">
        {/* Foil, glare and a passing sheen: the holographic layers (decorative). */}
        <span className="holo" aria-hidden />
        <span className="glare" aria-hidden />
        <span className="sheen" aria-hidden />
        <div className="flex items-center justify-between relative">
          <span className="flex items-center gap-2 font-semibold text-sm"><BrandMark className="w-5 h-5" /> FinanceOS</span>
          <Wifi className="w-5 h-5 rotate-90 opacity-70" />
        </div>
        <div className="relative">
          <span className="emv-chip block w-10 h-7 rounded-md mb-3" aria-hidden />
          <div className="text-xs uppercase tracking-[0.14em] hero-muted">Left in {monthName}</div>
          <div className="font-display text-[38px] sm:text-[46px] leading-none mt-1 tabular-nums"><Signed value={net} /></div>
        </div>
        <div className="flex items-end justify-between gap-4 relative text-sm">
          <div className="flex gap-6">
            <div><div className="text-[11px] uppercase tracking-[0.12em] hero-muted">In</div><div className="font-semibold tabular-nums"><Money value={income} /></div></div>
            <div><div className="text-[11px] uppercase tracking-[0.12em] hero-muted">Out</div><div className="font-semibold tabular-nums"><Money value={expenses} /></div></div>
          </div>
          <span className="hero-chipset flex -space-x-2"><span className="w-7 h-7 rounded-full" /><span className="w-7 h-7 rounded-full" /></span>
        </div>
      </div>
      </div>
    </section>
  );
}

// ── Sky: gradient header with the balance, a card floating over its edge ─────────
function SkyHero({ greeting, date, monthName, income, expenses, net, spentPct }) {
  const float = useRef(null);
  useTilt(float, { max: 4 });
  const total = income + expenses;
  const inPct = total > 0 ? (income / total) * 100 : 50;
  return (
    <section>
      <div className="page-band hero-sky text-center">
        <p className="text-sm hero-muted">{date}</p>
        <h1 className="font-display text-xl sm:text-2xl mt-1">{greeting}</h1>
        <div className="mt-6 text-[13px] hero-muted">Left in {monthName}</div>
        <div className="font-display text-[44px] sm:text-[56px] leading-none mt-1 tabular-nums"><Signed value={net} /></div>
      </div>
      <div ref={float} className="hero-float relative z-10 -mt-16 mx-auto max-w-3xl rounded-3xl bg-card p-5 sm:p-6 shadow-lg">
        <div className="grid grid-cols-2 gap-4">
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-income/15 text-income flex items-center justify-center shrink-0"><ArrowDownLeft className="w-5 h-5" /></span>
            <div className="min-w-0"><div className="text-xs text-muted-foreground">Came in</div><div className="font-display text-xl tabular-nums truncate"><Money value={income} /></div></div>
          </div>
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-expense/15 text-expense flex items-center justify-center shrink-0"><ArrowUpRight className="w-5 h-5" /></span>
            <div className="min-w-0"><div className="text-xs text-muted-foreground">Went out</div><div className="font-display text-xl tabular-nums truncate"><Money value={expenses} /></div></div>
          </div>
        </div>
        <div className="mt-4 h-2 rounded-full bg-muted overflow-hidden flex gap-[3px]">
          <div className="h-full bg-income rounded-full" style={{ width: `${inPct}%`, opacity: total ? 1 : 0.3 }} />
          <div className="h-full bg-expense rounded-full flex-1" style={{ opacity: total ? 1 : 0.3 }} />
        </div>
        <Verdict income={income} expenses={expenses} spentPct={spentPct} className="mt-3 !text-xs text-muted-foreground" />
      </div>
    </section>
  );
}

// ── Bloom: a bento of pastel tiles ────────────────────────────────────────────
function BloomHero({ greeting, mood, date, monthName, income, expenses, net, spentPct }) {
  const main = useRef(null);
  useTilt(main, { max: 6 });
  return (
    <section className="hero-bloom grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div ref={main} className="bento bento-a col-span-2 lg:row-span-2 rounded-[2rem] p-6 sm:p-7 flex flex-col justify-between gap-6">
        <div>
          <div className="text-sm font-semibold opacity-80">{date}</div>
          <h1 className="font-display text-[32px] sm:text-[40px] leading-[1.05] mt-1">{greeting}, <span className="hero-accent">{mood.text}</span></h1>
        </div>
        <div>
          <div className="font-display text-[44px] sm:text-[54px] leading-none tabular-nums"><Signed value={net} /></div>
          <div className="text-sm font-semibold opacity-80 mt-1">left so far in {monthName}</div>
        </div>
      </div>
      <div className="bento bento-b rounded-[2rem] p-5 flex flex-col justify-between gap-3">
        <span className="bento-icon w-10 h-10 rounded-2xl flex items-center justify-center"><ArrowDownLeft className="w-5 h-5" /></span>
        <div><div className="text-sm font-semibold opacity-80">Came in</div><div className="font-display text-2xl tabular-nums"><Money value={income} /></div></div>
      </div>
      <div className="bento bento-c rounded-[2rem] p-5 flex flex-col justify-between gap-3">
        <span className="bento-icon w-10 h-10 rounded-2xl flex items-center justify-center"><ArrowUpRight className="w-5 h-5" /></span>
        <div><div className="text-sm font-semibold opacity-80">Went out</div><div className="font-display text-2xl tabular-nums"><Money value={expenses} /></div></div>
      </div>
      <div className="bento bento-d col-span-2 rounded-[2rem] p-5 space-y-3">
        <div className="flex items-center justify-between text-sm font-semibold">
          <span>Spent of your pay</span>
          <span className="tabular-nums">{expenses > income ? `Over by ${fmt.currency(expenses - income)}` : <Pct value={spentPct} />}</span>
        </div>
        <div className="h-4 rounded-full bento-track overflow-hidden">
          <div className={cn('h-full rounded-full bento-fill', expenses > income && 'is-over')} style={{ width: `${income > 0 ? Math.min(100, spentPct) : expenses > 0 ? 100 : 0}%` }} />
        </div>
        <Verdict income={income} expenses={expenses} spentPct={spentPct} className="!text-xs font-semibold opacity-80" />
      </div>
    </section>
  );
}
