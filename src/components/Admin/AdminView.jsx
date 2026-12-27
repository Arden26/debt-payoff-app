import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft, Loader2, RefreshCw, UserPlus, X, Check, Trash2, Eye, ShieldCheck, Inbox, Sparkles,
  KeyRound, Copy, ShieldAlert, Link2, Share, Database } from 'lucide-react';
import { notify } from '../../lib/notify.js';
import { PageHeader, StatTile } from '../ui/layout.jsx';
import { FEEDBACK_KINDS } from '../Feedback/FeedbackSheet.jsx';
import { haptic } from '../../lib/native.js';
import { cn } from '../../lib/utils.js';
import { confirmSheet } from '../../lib/confirm.js';
import { Switch } from '../Settings/Switch.jsx';
import { BugLog } from './BugLog.jsx';

/**
 * The owner's admin panel (#/admin): who has an account, sign-ins and sign-ups, which parts of
 * the app get used most, and feedback people sent. Shows no one's money: the server only
 * returns account names, dates and feature counts.
 */

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'people', label: 'People' },
  { id: 'feedback', label: 'Feedback' },
  { id: 'bugs', label: 'Bugs' },
];

const DAY = 86400000;
export function ago(ms, now = Date.now()) {
  if (!ms) return 'never';
  const d = Math.floor((now - ms) / DAY);
  const mins = Math.floor((now - ms) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} h ago`;
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
const dayAgo = (iso, now = Date.now()) => {
  if (!iso) return 'never';
  const today = new Date(now).toISOString().slice(0, 10);
  if (iso === today) return 'today';
  const d = Math.round((Date.parse(today) - Date.parse(iso)) / DAY);
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const joined = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function AdminView({ onBack }) {
  // #/admin/bugs opens straight on the bug log.
  const [tab, setTab] = useState(() => (window.location.hash.endsWith('/bugs') ? 'bugs' : 'overview'));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin', { signal: AbortSignal.timeout(15000) });
      if (res.status === 403) { setError('Only the owner can see this.'); return; }
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError('');
    } catch {
      setError('Couldn’t load. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  /** Sends an owner action and reloads; `post(null)` only reloads. */
  const post = useCallback(async (body) => {
    if (!body) { await refresh(); return null; }
    const res = await fetch('/api/admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    await refresh();
    return res.ok ? null : out.error || 'error';
  }, [refresh]);

  const newCount = data?.totals.newFeedback ?? 0;
  const asking = data?.requests?.length ?? 0;
  const bugCount = data?.bugLog?.bugs.filter((b) => b.status === 'new' || b.status === 'fixing').length ?? 0;

  return (
    <div className="admin-view space-y-6">
      <div>
        <button onClick={onBack} className="admin-back -ml-1 mb-1 inline-flex items-center gap-0.5 text-sm font-semibold text-primary min-h-[44px]">
          <ChevronLeft className="w-5 h-5" /> Settings
        </button>
        <PageHeader
          title="Admin"
          subtitle="Only you can see this. No one’s balances, debts or transactions are shown here."
          actions={(
            <button onClick={refresh} disabled={loading} aria-label="Refresh" className="btn-secondary !px-3 min-h-[40px] flex items-center gap-1.5 text-sm">
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} /> Refresh
            </button>
          )}
        />
      </div>

      <div role="tablist" aria-label="Admin sections" className="seg grid grid-cols-4 rounded-full border border-border bg-card/60 p-1 gap-1 max-w-md">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => { setTab(id); haptic(); }}
            className={cn(
              'seg-item rounded-full px-3 min-h-[36px] text-sm transition-colors flex items-center justify-center gap-1.5',
              tab === id ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
            {id === 'people' && asking > 0 && (
              <span className={cn('min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold leading-[18px] text-center',
                tab === id ? 'bg-primary-foreground text-primary' : 'bg-attention text-white')}>{asking}</span>
            )}
            {id === 'bugs' && bugCount > 0 && (
              <span className={cn('min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold leading-[18px] text-center',
                tab === id ? 'bg-primary-foreground text-primary' : 'bg-attention text-white')}>{bugCount}</span>
            )}
            {id === 'feedback' && newCount > 0 && (
              <span className={cn('min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold leading-[18px] text-center',
                tab === id ? 'bg-primary-foreground text-primary' : 'bg-attention text-white')}>{newCount}</span>
            )}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="card p-4 text-sm text-destructive">{error}</p>}
      {!data && !error && (
        <div className="flex items-center justify-center py-16 text-muted-foreground"><Loader2 className="w-6 h-6 animate-spin" /></div>
      )}

      {data && tab === 'overview' && <Overview data={data} onGo={setTab} />}
      {data && tab === 'people' && <People data={data} post={post} />}
      {data && tab === 'feedback' && <FeedbackInbox items={data.feedback} post={post} />}
      {data?.bugLog && tab === 'bugs' && <BugLog log={data.bugLog} post={post} />}
    </div>
  );
}

// ── Overview ──────────────────────────────────────────────────────────────────

function Overview({ data, onGo }) {
  const { totals, series, days, features } = data;
  const waiting = data.invites.length + (data.inviteLinks?.length ?? 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Accounts" value={String(totals.accounts)} sub={`${waiting} invite${waiting === 1 ? '' : 's'} waiting`} tone="primary" onClick={() => onGo('people')} />
        <StatTile label="Active this week" value={String(totals.active7)} sub="used the app in 7 days" tone="income" />
        <StatTile label="Sign-ins" value={String(totals.logins30)} sub="last 30 days" tone="muted" />
        <StatTile label="Sign-ups" value={String(totals.signups30)} sub="last 30 days" tone="attention" />
      </div>

      <section className="card p-4 sm:p-5 space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="eyebrow !font-mono">Last 30 days</h2>
          <Legend />
        </div>
        <DayBars days={days} series={series} />
      </section>

      <section className="card p-4 sm:p-5 space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="eyebrow !font-mono">Most used · 30 days</h2>
          <span className="text-xs text-muted-foreground">uses · people</span>
        </div>
        {features.length === 0
          ? <p className="text-sm text-muted-foreground py-4">Nothing counted yet. Usage shows up here as people use the app.</p>
          : <FeatureBars features={features} />}
      </section>

      {totals.newFeedback > 0 && (
        <button onClick={() => onGo('feedback')} className="card w-full p-4 flex items-center gap-3 text-left hover:border-foreground/20 min-h-[56px]">
          <Inbox className="w-5 h-5 text-attention shrink-0" />
          <span className="flex-1 text-sm font-semibold text-foreground">
            {totals.newFeedback} new feedback {totals.newFeedback === 1 ? 'message' : 'messages'}
          </span>
          <span className="text-xs text-primary font-semibold">Read</span>
        </button>
      )}

      {data.safety && <DataSafety safety={data.safety} />}
    </div>
  );
}

/**
 * Where money data is kept, and whether it's locked down. The server says which kind of database
 * key it holds (never the key): a server key keeps working once row-level security is on.
 */
export function DataSafety({ safety }) {
  const keyOk = safety.dbKey === 'server';
  const KEY_TEXT = {
    server: 'The server uses Supabase’s server key, which keeps working when the money table is locked to everyone else.',
    public: 'The server uses Supabase’s public key. Swap SUPABASE_KEY for the server (service_role / secret) key before locking the table.',
    unknown: 'Couldn’t tell which kind of Supabase key the server has. Check that SUPABASE_KEY is the service_role / secret key.',
    missing: 'The server has no Supabase key, so money data is only on devices.',
  };
  return (
    <section className="card p-4 sm:p-5 space-y-3">
      <h2 className="eyebrow !font-mono">Data safety</h2>
      <div className="flex items-start gap-3">
        {keyOk ? <ShieldCheck className="w-5 h-5 text-income shrink-0" /> : <ShieldAlert className="w-5 h-5 text-attention shrink-0" />}
        <p className="text-sm text-foreground">{KEY_TEXT[safety.dbKey] ?? KEY_TEXT.unknown}</p>
      </div>
      <div className="flex items-start gap-3">
        <KeyRound className={cn('w-5 h-5 shrink-0', safety.resetEmail ? 'text-income' : 'text-muted-foreground')} />
        <p className="text-sm text-foreground">
          {safety.resetEmail
            ? 'Forgot password sends reset links by email.'
            : 'Reset emails are off, so Forgot password tells people to ask you. Make them a link under People.'}
        </p>
      </div>
      {safety.use && <FreePlan use={safety.use} />}
    </section>
  );
}

/** How much of Supabase's free plan is used (server/supabaseUse.js). */
function FreePlan({ use }) {
  const mb = (bytes) => (bytes < 1e8 ? Math.max(0.1, bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6));
  const note = { warn: ' Over 70% of a limit: time to look.', stop: ' Over 90%: reminders have stopped fetching fresh data. Saving still works.' };
  return (
    <div className="flex items-start gap-3">
      <Database className={cn('w-5 h-5 shrink-0', use.level === 'ok' ? 'text-income' : 'text-attention')} />
      <p className="text-sm text-foreground">
        Supabase free plan: money data is about {mb(use.dbBytes)} MB of 500 MB. Traffic this month is about {mb(use.trafficBytes)} MB of 5,000 MB.
        {note[use.level]}
      </p>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-primary inline-block" />Active</span>
      <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-income inline-block" />Sign-ins</span>
      <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-attention inline-block" />Sign-ups</span>
    </div>
  );
}

/** One column per day: bar = people active, dots = sign-ins / sign-ups that day. */
function DayBars({ days, series }) {
  const max = Math.max(1, ...series.active, ...series.logins);
  const [hover, setHover] = useState(days.length - 1);
  const i = hover;
  const label = new Date(`${days[i]}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        <b className="text-foreground">{label}</b> · {series.active[i]} active · {series.logins[i]} sign-ins · {series.signups[i]} sign-ups
      </p>
      <div className="flex items-end gap-[3px] h-28" role="img" aria-label="People active each day for the last 30 days">
        {days.map((d, k) => (
          <button
            key={d}
            type="button"
            onPointerEnter={() => setHover(k)}
            onFocus={() => setHover(k)}
            onClick={() => setHover(k)}
            aria-label={`${d}: ${series.active[k]} active`}
            className="flex-1 h-full flex flex-col justify-end items-center gap-[3px] group"
          >
            {series.signups[k] > 0 && <span className="w-1.5 h-1.5 rounded-full bg-attention" />}
            {series.logins[k] > 0 && <span className="w-1.5 h-1.5 rounded-full bg-income" />}
            <span
              className={cn('w-full rounded-t-[3px] transition-colors', k === hover ? 'bg-primary' : 'bg-primary/40 group-hover:bg-primary/70')}
              style={{ height: `${Math.max(series.active[k] ? 6 : 2, (series.active[k] / max) * 100)}%` }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground font-mono">
        <span>{new Date(`${days[0]}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function FeatureBars({ features }) {
  const top = features.slice(0, 12);
  const max = Math.max(1, ...top.map((f) => f.uses));
  return (
    <ol className="space-y-2.5">
      {top.map((f, k) => (
        <li key={f.id} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-foreground"><span className="text-muted-foreground font-mono text-xs mr-2">{k + 1}</span>{f.label}</span>
            <span className="text-xs text-muted-foreground tabular-nums shrink-0">{f.uses.toLocaleString()} · {f.people}</span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(f.uses / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

// ── People ────────────────────────────────────────────────────────────────────

function People({ data, post }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accounts = useMemo(
    () => [...data.accounts].sort((a, b) => (Math.max(b.last_login ?? 0, Date.parse(b.last_active ?? 0) || 0)) - (Math.max(a.last_login ?? 0, Date.parse(a.last_active ?? 0) || 0)) || b.created_at - a.created_at),
    [data.accounts]
  );

  async function invite(e) {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    const err = await post({ action: 'invite', email: email.trim() });
    setBusy(false);
    if (err) setError(err === 'exists' ? 'That email already has an account.' : err === 'bad_email' ? 'Enter a valid email.' : 'Couldn’t save. Try again.');
    else { setEmail(''); setError(''); haptic(); }
  }

  return (
    <div className="space-y-6">
      <JoinRequests requests={data.requests ?? []} post={post} />
      <WhoCanJoin mode={data.signupMode ?? 'invite'} post={post} />
      {data.trailhead && <TrailheadNotice on={data.trailhead.notice} post={post} />}
      <section className="card p-4 space-y-3">
        <div>
          <div className="text-sm font-semibold text-foreground">Invite someone</div>
          <p className="text-xs text-muted-foreground mt-0.5">People you invite get in right away. Each person gets their own private data.</p>
        </div>
        <form onSubmit={invite} className="flex gap-2">
          <input
            type="email"
            className="input flex-1 min-w-0"
            placeholder="name@example.com"
            autoCapitalize="none"
            autoCorrect="off"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
          />
          <button type="submit" disabled={busy || !email.trim()} className="btn-primary text-sm flex items-center gap-1.5 shrink-0">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Invite
          </button>
        </form>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {data.invites.length > 0 && (
          <ul className="space-y-1.5">
            {data.invites.map((i) => (
              <li key={i.email} className="flex items-center gap-2 rounded-lg bg-muted/50 pl-3 pr-1 py-1">
                <span className="text-sm text-foreground truncate flex-1">{i.email}</span>
                <span className="font-mono text-[11px] uppercase tracking-wider text-attention">Invited {ago(i.created_at)}</span>
                <button onClick={() => post({ action: 'uninvite', email: i.email })} aria-label={`Cancel invite for ${i.email}`} className="w-10 h-10 flex items-center justify-center text-muted-foreground hover:text-destructive">
                  <X className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <InviteLinks links={data.inviteLinks ?? []} post={post} />
      </section>

      <PaidAccess data={data} post={post} />
      <AiServer status={data.aiServer} post={post} />

      <section className="space-y-3">
        <h2 className="eyebrow !font-mono px-1">{accounts.length} account{accounts.length === 1 ? '' : 's'}</h2>
        <ul className="card divide-y divide-border overflow-hidden">
          {accounts.map((a) => (
            <li key={a.email} className="p-4 flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center font-semibold shrink-0 uppercase">
                {(a.username ?? a.email)[0]}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold text-foreground truncate">{a.username ? `@${a.username}` : a.email}</span>
                  {a.role === 'admin' && <ShieldCheck className="w-3.5 h-3.5 text-primary shrink-0" aria-label="Admin" />}
                  <ActiveDot iso={a.last_active} />
                </div>
                {a.username && <div className="text-xs text-muted-foreground truncate">{a.email}</div>}
                <dl className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 text-xs">
                  <Fact k="Joined" v={joined(a.created_at)} />
                  <Fact k="Last active" v={dayAgo(a.last_active)} />
                  <Fact k="Last sign-in" v={a.logins ? `${ago(a.last_login)} · ${a.logins} total` : ago(a.last_login)} />
                  <Fact k="Active days" v={`${a.days_30d} of last 30`} />
                </dl>
                <ResetLink email={a.email} />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const PAID = [
  { id: 'assistant', label: 'Assistant', text: 'The ✦ assistant, answered by your AI server.' },
  { id: 'cloud', label: 'Cloud AI', text: 'Cloud backup when your server can’t answer, and reading photos.' },
  { id: 'plaid', label: 'Plaid banks', text: 'Connecting a bank through Plaid, which bills you per bank.' },
];

/** Everything that costs you something, person by person. You always have all of it. */
function PaidAccess({ data, post }) {
  const [email, setEmail] = useState('');
  const [added, setAdded] = useState([]); // typed here, nothing switched on yet
  const [error, setError] = useState('');

  const people = useMemo(() => {
    const rows = new Map();
    for (const a of data.accounts) if (a.role !== 'admin') rows.set(a.email, { email: a.email, name: a.username ? `@${a.username}` : null, joined: true });
    const access = new Map((data.access ?? []).map((p) => [p.email, p]));
    const owners = new Set(data.accounts.filter((a) => a.role === 'admin').map((a) => a.email));
    for (const e of [...access.keys(), ...added]) if (!rows.has(e) && !owners.has(e)) rows.set(e, { email: e, name: null, joined: false });
    return [...rows.values()].map((r) => ({ ...r, features: access.get(r.email)?.features ?? [], locked: access.get(r.email)?.locked ?? [] }));
  }, [data.accounts, data.access, added]);

  async function change(person, feature, on) {
    setError('');
    // Keep the row while it's on screen, even once everything on it is off again.
    if (!person.joined) setAdded((list) => (list.includes(person.email) ? list : [...list, person.email]));
    if (await post({ action: 'access', email: person.email, feature, on })) setError('Couldn’t save. Try again.');
    else haptic();
  }

  function add(e) {
    e.preventDefault();
    const value = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(value)) { setError('Enter a valid email.'); return; }
    setAdded((list) => (list.includes(value) ? list : [...list, value]));
    setEmail('');
    setError('');
  }

  return (
    <section className="card p-4 space-y-3" data-testid="paid-access">
      <div>
        <div className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-primary" /> Paid features</div>
        <p className="text-xs text-muted-foreground mt-0.5">Only you have these until you switch them on. People don’t see what’s off.</p>
        <dl className="mt-2 space-y-1">
          {PAID.map((f) => (
            <div key={f.id} className="text-xs text-muted-foreground"><dt className="inline font-semibold text-foreground">{f.label}: </dt><dd className="inline">{f.text}</dd></div>
          ))}
        </dl>
      </div>
      <form onSubmit={add} className="flex gap-2" noValidate>
        <input
          type="email"
          className="input flex-1 min-w-0"
          placeholder="name@example.com"
          aria-label="Email to choose features for"
          autoCapitalize="none"
          autoCorrect="off"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(''); }}
        />
        <button type="submit" disabled={!email.trim()} className="btn-secondary text-sm shrink-0">Add person</button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {people.length === 0 && <p className="text-xs text-muted-foreground">No one else yet. Add an email to choose before they join.</p>}
      {people.length > 0 && (
        <ul className="space-y-2">
          {people.map((p) => (
            <li key={p.email} aria-label={p.email} className="rounded-lg bg-muted/50 px-3 py-2">
              <div className="text-sm font-semibold text-foreground truncate">{p.name ?? p.email}</div>
              {(p.name || !p.joined) && <div className="text-xs text-muted-foreground truncate">{p.joined ? p.email : 'No account yet'}</div>}
              {PAID.map((f) => (
                <div key={f.id} className="flex items-center gap-3 min-h-[44px]">
                  <span className="flex-1 text-sm text-foreground">
                    {f.label}
                    {p.locked.includes(f.id) && <span className="block text-xs text-muted-foreground">Set in Cloudflare</span>}
                  </span>
                  <Switch checked={p.features.includes(f.id)} disabled={p.locked.includes(f.id)} onChange={(on) => change(p, f.id, on)} label={`${f.label} for ${p.email}`} />
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;

/** The owner's own AI server: a made-up question has to pass before the assistant uses it. */
function AiServer({ status, post }) {
  const [busy, setBusy] = useState(false);
  if (!status?.ready) return null;
  const { on, result } = status;

  async function act(action) {
    setBusy(true);
    try { await post({ action }); haptic(); } catch { /* the card shows the last result */ } finally { setBusy(false); }
  }

  return (
    <section className="card p-4 space-y-3" aria-label="Your AI server">
      <div>
        <div className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-primary" /> Your AI server</div>
        <p className="text-xs text-muted-foreground mt-0.5">
          {on
            ? 'On. The assistant asks your own server first, for everyone who has it. Each person can turn on Faster answers in Settings, which sends their summary when they open the chat.'
            : 'Off. The test asks your server a made-up question. If the answer is right, the assistant starts using it, and Faster answers appears in Settings as a choice.'}
        </p>
      </div>
      {result && !busy && (
        <p role="status" className={cn('text-xs', result.ok ? 'text-foreground' : 'text-destructive')}>
          {result.ok
            ? `Test passed: ${secs(result.warmMs)} to get ready, then ${secs(result.askMs)} to answer. Faster answers shows up the next time you open the app.`
            : /503|429/.test(result.error) ? 'Your server was busy. Try again in a few minutes. Nothing changed.'
              : result.error === 'wrong_answer' ? 'Your server answered, but got it wrong. Nothing changed.'
                : 'Your server didn’t answer. Nothing changed.'}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => act('ai_server_test')} className="btn-primary text-sm flex items-center gap-1.5">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} {busy ? 'Testing, up to 2 minutes' : on ? 'Test again' : 'Test and switch on'}
        </button>
        {on && !busy && <button type="button" onClick={() => act('ai_server_off')} className="btn-secondary text-sm">Switch off</button>}
      </div>
    </section>
  );
}

/** Makes a one-time password reset link for this account (24 hours) for you to send them. */
const JOIN_CHOICES = [
  { id: 'invite', label: 'Invite only', text: 'Only people you invite can join.' },
  { id: 'approval', label: 'Ask me first', text: 'Anyone can ask. They get in only after you approve.' },
  { id: 'open', label: 'Open to everyone', text: 'Anyone who finds the app can make an account.' },
];

/** Off until Trailhead can email everyone. On: each account without Trailhead is told once. */
function TrailheadNotice({ on, post }) {
  const [error, setError] = useState('');
  async function change(next) {
    setError('');
    if (await post({ action: 'trailhead_notice', on: next })) setError('Couldn’t save. Try again.');
    else haptic();
  }
  return (
    <section className="card p-4 space-y-2">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <div className="text-sm font-semibold text-foreground">Tell people about Trailhead Connect</div>
          <p className="text-xs text-muted-foreground">Everyone not connected yet sees one note about it, once. Keep it off until Trailhead is open to the public.</p>
        </div>
        <Switch checked={on} onChange={change} label="Tell people about Trailhead Connect" />
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

function WhoCanJoin({ mode, post }) {
  const [error, setError] = useState('');

  async function choose(id) {
    if (id === mode) return;
    if (id === 'open' && !(await confirmSheet({
      message: 'Let anyone join? Strangers will use your server’s free space and your AI server.',
      confirmLabel: 'Open to everyone',
    }))) return;
    setError('');
    const err = await post({ action: 'signup_mode', mode: id });
    if (err) setError('Couldn’t save. Try again.');
    else haptic();
  }

  return (
    <section className="card p-4 space-y-2">
      <div className="text-sm font-semibold text-foreground" id="who-can-join">Who can join</div>
      <div role="radiogroup" aria-labelledby="who-can-join" className="space-y-1.5">
        {JOIN_CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={mode === c.id}
            onClick={() => choose(c.id)}
            className={cn('w-full text-left rounded-lg border px-3 py-2 min-h-[44px] flex items-center gap-2',
              mode === c.id ? 'border-primary bg-primary/10' : 'border-border')}
          >
            <span className="flex-1">
              <span className="block text-sm font-semibold text-foreground">{c.label}</span>
              <span className="block text-xs text-muted-foreground">{c.text}</span>
            </span>
            {mode === c.id && <Check className="w-4 h-4 text-primary shrink-0" />}
          </button>
        ))}
      </div>
      {mode === 'open' && (
        <p className="text-xs text-attention">
          Strangers can use your server’s free space and your AI server (category guesses and the coach). The assistant, cloud AI and Plaid banks stay off unless you turn them on.
        </p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

function JoinRequests({ requests, post }) {
  const [busy, setBusy] = useState('');

  async function answer(email, action) {
    setBusy(email);
    const err = await post({ action, email });
    setBusy('');
    if (err) notify({ id: 'join-answer', title: 'Couldn’t save that. Try again.', tone: 'error' });
    else if (action === 'request_approve') { notify({ id: 'join-answer', title: 'Approved.', text: 'Tell them they can sign in now.' }); haptic(); }
  }

  if (!requests.length) return null;
  return (
    <section className="card p-4 space-y-2">
      <div className="text-sm font-semibold text-foreground">Waiting to join</div>
      <p className="text-xs text-muted-foreground">Anyone can type any email, so approve only people you know.</p>
      <ul className="space-y-2">
        {requests.map((r) => (
          <li key={r.email} className="rounded-lg bg-muted/50 p-3 space-y-2">
            <div>
              <div className="text-sm font-semibold text-foreground break-all">{r.email}</div>
              <div className="text-xs text-muted-foreground">@{r.username} · asked {ago(r.created_at)}</div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => answer(r.email, 'request_approve')} disabled={busy === r.email} aria-label={`Approve ${r.email}`} className="btn-primary text-sm min-h-[44px]">Approve</button>
              <button onClick={() => answer(r.email, 'request_decline')} disabled={busy === r.email} aria-label={`Decline ${r.email}`} className="btn-secondary text-sm min-h-[44px]">Decline</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A one-time link instead of an email: whoever opens it picks their own email. */
function InviteLinks({ links, post }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const canShare = typeof navigator.share === 'function';

  async function make() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'invite_link' }),
      });
      const out = await res.json().catch(() => ({}));
      if (out.error === 'owner_account') { setError('Your own account uses its recovery code instead.'); return; }
      if (!res.ok || !out.url) throw new Error();
      setUrl(out.url);
      haptic();
      await post(null);
    } catch {
      setError('Couldn’t make a link. Try again.');
    } finally {
      setBusy(false);
    }
  }

  // A second tap on purpose: iPhones only open the share sheet straight from a tap.
  async function share() {
    try {
      await navigator.share({ title: 'Your FinanceOS invite', url });
    } catch { /* closed the share sheet */ }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      notify({ id: 'invite-link', title: 'Invite link copied.', text: 'It works once, for 7 days.' });
      haptic();
    } catch {
      setError('Couldn’t copy. Press and hold the link to copy it.');
    }
  }

  return (
    <div className="border-t border-border pt-3 space-y-2">
      <p className="text-xs text-muted-foreground">No email needed: send a link that lets one person create an account.</p>
      {url && (
        <>
          <div className="flex items-center gap-2 rounded-lg bg-muted/50 pl-3 pr-1 py-1">
            <span data-testid="invite-url" className="font-mono text-[11px] text-foreground truncate flex-1 select-all" title={url}>{url}</span>
            <button onClick={copy} aria-label="Copy invite link" className="w-10 h-10 flex items-center justify-center text-primary">
              <Copy className="w-4 h-4" />
            </button>
          </div>
          {canShare && (
            <button onClick={share} className="btn-primary text-sm w-full min-h-[44px] flex items-center justify-center gap-1.5">
              <Share className="w-4 h-4" /> Send link
            </button>
          )}
          <p className="text-xs text-muted-foreground">Send it now; it won’t be shown again. It works once, for 7 days.</p>
        </>
      )}
      <button onClick={make} disabled={busy} className="btn-secondary text-sm w-full min-h-[44px] flex items-center justify-center gap-1.5">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {url ? 'Make another link' : 'Make invite link'}
      </button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {links.length > 0 && (
        <ul className="space-y-1.5">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-lg bg-muted/50 pl-3 pr-1 py-1">
              <span className="text-sm text-foreground truncate flex-1">Unused link</span>
              <span className="font-mono text-[11px] uppercase tracking-wider text-attention">Made {ago(l.created_at)}</span>
              <button
                onClick={() => { setUrl(''); post({ action: 'invite_link_revoke', id: l.id }); }}
                aria-label={`Cancel invite link made ${ago(l.created_at)}`}
                className="w-10 h-10 flex items-center justify-center text-muted-foreground hover:text-destructive"
              >
                <X className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ResetLink({ email }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');

  async function make() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reset_link', email }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.url) throw new Error();
      setUrl(out.url);
    } catch {
      setError('Couldn’t make a link. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      notify({ id: 'reset-link', title: 'Reset link copied.', text: 'It works once, for 24 hours.' });
      haptic();
    } catch {
      setError('Couldn’t copy. Press and hold the link to copy it.');
    }
  }

  if (url) {
    return (
      <div className="mt-3 space-y-1.5">
        <div className="flex items-center gap-2 rounded-lg bg-muted/50 pl-3 pr-1 py-1">
          <span className="font-mono text-[11px] text-foreground truncate flex-1 select-all" title={url}>{url}</span>
          <button onClick={copy} aria-label={`Copy reset link for ${email}`} className="w-10 h-10 flex items-center justify-center text-primary">
            <Copy className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-muted-foreground">Send it to them yourself. It works once, for 24 hours; older links stop working.</p>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    );
  }
  return (
    <div className="mt-2">
      <button onClick={make} disabled={busy} className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary min-h-[44px] disabled:opacity-50">
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />} Make a password reset link
      </button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function ActiveDot({ iso }) {
  if (!iso) return null;
  const days = (Date.now() - Date.parse(`${iso}T23:59:59Z`)) / DAY;
  if (days > 7) return null;
  return <span className="shrink-0 rounded-full bg-income/15 text-income text-[11px] font-semibold px-1.5 py-0.5">{days < 1 ? 'Today' : 'This week'}</span>;
}

function Fact({ k, v }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-foreground font-medium truncate">{v}</dd>
    </div>
  );
}

// ── Feedback ──────────────────────────────────────────────────────────────────

const FILTERS = [
  { id: 'open', label: 'To do' },
  { id: 'done', label: 'Done' },
  { id: 'all', label: 'All' },
];
const PAGE_NAMES = {
  dashboard: 'Today', transactions: 'Activity', budget: 'Budget', debt: 'Debt', savings: 'Savings', subscriptions: 'Recurring',
  plan: 'Plan', split: 'Split', checkin: 'Check-in', recap: 'Recap', settings: 'Settings',
};

function FeedbackInbox({ items, post }) {
  const [filter, setFilter] = useState('open');
  const [busyId, setBusyId] = useState(null);
  const shown = items.filter((f) => filter === 'all' || (filter === 'done' ? f.status === 'done' : f.status !== 'done'));

  const act = async (id, body) => {
    setBusyId(id);
    await post({ id, ...body });
    setBusyId(null);
    haptic();
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap">
        {FILTERS.map(({ id, label }) => {
          const n = items.filter((f) => id === 'all' || (id === 'done' ? f.status === 'done' : f.status !== 'done')).length;
          return (
            <button
              key={id}
              onClick={() => setFilter(id)}
              aria-pressed={filter === id}
              className={cn('rounded-full border px-3.5 min-h-[36px] text-sm transition-colors',
                filter === id ? 'border-primary bg-primary/10 text-primary font-semibold' : 'border-border text-muted-foreground')}
            >
              {label} <span className="tabular-nums opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 && (
        <div className="card p-8 text-center space-y-2">
          <Inbox className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {filter === 'open' ? 'All caught up. New feedback from Settings → Send feedback lands here.' : 'Nothing here yet.'}
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {shown.map((f) => {
          const kind = FEEDBACK_KINDS.find((k) => k.id === f.kind) ?? FEEDBACK_KINDS[2];
          const Icon = kind.Icon;
          const busy = busyId === f.id;
          return (
            <li key={f.id} className={cn('card p-4 space-y-3', f.status === 'new' && 'ring-1 ring-attention/50')}>
              <div className="flex items-center gap-2 text-xs">
                <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold',
                  f.kind === 'bug' ? 'bg-destructive/10 text-destructive' : f.kind === 'idea' ? 'bg-attention/15 text-attention' : 'bg-muted text-muted-foreground')}>
                  <Icon className="w-3.5 h-3.5" /> {kind.short}
                </span>
                {f.page && <span className="text-muted-foreground">{PAGE_NAMES[f.page] ?? f.page}</span>}
                {f.status === 'new' && <span className="ml-auto font-mono text-[11px] uppercase tracking-wider text-attention">New</span>}
                {f.status === 'done' && <span className="ml-auto font-mono text-[11px] uppercase tracking-wider text-income">Done</span>}
              </div>
              <p className="text-sm text-foreground whitespace-pre-wrap break-words">{f.message}</p>
              <p className="text-xs text-muted-foreground break-words">{f.from} · {ago(f.created_at)}{f.version ? ` · app ${f.version}` : ''}</p>
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-border/60">
                <div className="flex items-center gap-1 pt-2">
                  {f.status === 'new' && (
                    <button disabled={busy} onClick={() => act(f.id, { action: 'feedback_status', status: 'read' })} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1">
                      <Eye className="w-3.5 h-3.5" /> Mark read
                    </button>
                  )}
                  {f.status !== 'done'
                    ? (
                      <button disabled={busy} onClick={() => act(f.id, { action: 'feedback_status', status: 'done' })} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Done
                      </button>
                    ) : (
                      <button disabled={busy} onClick={() => act(f.id, { action: 'feedback_status', status: 'read' })} className="btn-secondary !px-3 min-h-[36px] text-xs">
                        Reopen
                      </button>
                    )}
                  <button
                    disabled={busy}
                    onClick={async () => { if (await confirmSheet({ message: 'Delete this feedback?', confirmLabel: 'Delete', destructive: true })) act(f.id, { action: 'feedback_delete' }); }}
                    aria-label="Delete"
                    className="w-9 h-9 flex items-center justify-center rounded-full text-muted-foreground hover:text-destructive"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
