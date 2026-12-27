import { useState } from 'react';
import { Landmark, RefreshCw, Loader2, Plus, ShieldCheck, AlertTriangle, Trash2, FileUp, Link2, ExternalLink } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useBank } from '../../hooks/useBank.jsx';
import { fmt } from '../../utils/formatters.js';
import { cn } from '../../lib/utils.js';
import { Modal } from '../Shared/Modal.jsx';
import { CSVImport } from '../Transactions/CSVImport.jsx';
import { FoldRow } from '../Settings/FoldRow.jsx';

function ago(ts) {
  if (!ts) return 'not synced yet';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'synced just now';
  if (mins < 60) return `synced ${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `synced ${hrs} h ago`;
  return `synced ${Math.round(hrs / 24)} d ago`;
}

const TYPE_LABEL = { depository: 'Bank', credit: 'Card', loan: 'Loan', investment: 'Investments' };

/**
 * Settings → Banks: connect, reconnect, sync and disconnect banks (read-only).
 * - Teller: for every account, Plaid-like Connect window, free tier capped at 100 bank logins ever.
 * - Plaid: only for accounts the server allows (the owner, and whoever they switch on), Trial capped at 10 links ever.
 * - SimpleFIN Bridge: anyone with their own Bridge subscription (setup token).
 * - CSV import for everyone.
 * Disconnecting never gives a free-tier slot back, so Connect hides once a service is full.
 */
export function BankConnections() {
  const { state } = useFinance();
  const { canConnect, tellerReady, limits, connect, connectTeller, reconnect, remove, syncAll, syncOne, busy, error, clearError } = useBank();
  const [importing, setImporting] = useState(false);
  const allLinks = state.bankLinks || [];
  const sfLinks = allLinks.filter((l) => l.provider === 'simplefin');
  const links = allLinks.filter((l) => l.provider !== 'simplefin');
  const anyBusy = Object.keys(busy).length > 0;
  const tellerOpen = tellerReady && limits.teller?.remaining !== 0;
  const tellerFull = tellerReady && limits.teller?.remaining === 0;
  const plaidOpen = canConnect && limits.plaid?.remaining !== 0;
  // A link that can sync here: Teller when it's set up, Plaid for allowed accounts.
  const live = (l) => (l.provider === 'teller' ? tellerReady : canConnect);

  const broken = allLinks.filter((l) => l.status && l.status !== 'ok' && l.error);
  const needsYou = broken.length > 0 || Boolean(error);
  const names = allLinks.map((l) => l.institution).filter(Boolean);
  const bankSummary = broken.length ? `${broken[0].institution || 'A bank'} needs attention`
    : names.length ? names.join(', ')
      : allLinks.length ? 'Connected' : 'Not connected';

  return (
    <section>
      <FoldRow className="card px-4 py-2" title="Banks" value={bankSummary} defaultOpen={needsYou}>
      <div className="flex justify-end empty:hidden">
        {allLinks.some((l) => l.provider === 'simplefin' || live(l)) && (
          <button
            onClick={() => syncAll({ force: true, manual: true })}
            disabled={anyBusy}
            className="text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', anyBusy && 'animate-spin')} /> Sync now
          </button>
        )}
      </div>

      <div className="card divide-y divide-border">
        {links.map((link) => (live(link) ? (
          <div key={link.itemId} className="p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Landmark className="w-[18px] h-[18px]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">{link.institution}</div>
                <div className="text-xs text-muted-foreground">
                  {busy[link.itemId] ? 'Syncing…' : ago(link.lastSync)}{link.provider === 'teller' ? '' : ' · Plaid'}
                </div>
              </div>
              <button
                onClick={() => syncOne(link.itemId)}
                disabled={busy[link.itemId] || link.status === 'relink'}
                aria-label={`Sync ${link.institution}`}
                className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40"
              >
                {busy[link.itemId] ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              </button>
              <DisconnectButton name={link.institution} onConfirm={() => remove(link.itemId)} />
            </div>

            {link.status !== 'ok' && link.error && (
              <div className="flex items-start gap-2 rounded-xl border border-attention/40 bg-attention/10 p-3">
                <AlertTriangle className="w-4 h-4 text-attention shrink-0 mt-0.5" />
                <div className="flex-1 text-xs text-foreground">{link.error}</div>
                {(link.status === 'relink' || link.status === 'stale') && (
                  <button onClick={() => reconnect(link.itemId)} disabled={busy[link.itemId]} className="btn-secondary !py-1 !px-3 text-xs shrink-0">
                    Reconnect
                  </button>
                )}
              </div>
            )}

            {link.status !== 'relink' && link.status !== 'stale' && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {link.health?.lastUpdate ? `Bank checked ${ago(link.health.lastUpdate).replace('synced ', '')}. ` : ''}
                  Stays up to date on its own; new charges show right away as pending.
                </p>
                <button onClick={() => reconnect(link.itemId)} disabled={busy[link.itemId]} className="text-xs font-semibold text-muted-foreground hover:text-foreground shrink-0">
                  Reconnect
                </button>
              </div>
            )}

            <AccountList accounts={link.accounts} />
          </div>
        ) : (
          // A bank this account can't sync any more (e.g. Plaid before it was limited): disconnect only.
          <div key={link.itemId} className="p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-muted text-muted-foreground flex items-center justify-center shrink-0">
              <Landmark className="w-[18px] h-[18px]" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground truncate">{link.institution}</div>
              <div className="text-xs text-muted-foreground">No longer syncing. Transactions already brought in stay.</div>
            </div>
            <DisconnectButton name={link.institution} onConfirm={() => remove(link.itemId)} />
          </div>
        )))}

        {tellerOpen && (
          <div className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-start gap-3 flex-1 min-w-0">
              <ShieldCheck className="w-5 h-5 text-income shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground">
                {links.length === 0 ? 'Connect your bank or card to bring in transactions and balances automatically. ' : 'Add another bank or card. '}
                Read-only: you pick your bank and log in on a secure Teller window, and this app can’t move money.
              </p>
            </div>
            <button onClick={connectTeller} disabled={busy.teller} className="btn-primary text-sm shrink-0 flex items-center justify-center gap-1.5">
              {busy.teller ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Connect a bank
            </button>
          </div>
        )}

        {tellerFull && (
          <div className="p-4 flex items-start gap-3" data-testid="teller-full">
            <AlertTriangle className="w-5 h-5 text-attention shrink-0 mt-0.5" />
            <p className="text-xs text-muted-foreground">
              New bank connections are paused: the free connections are all used. Banks already connected keep syncing. You can still import a CSV below.
            </p>
          </div>
        )}

        {canConnect && (plaidOpen ? (
          <div className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-start gap-3 flex-1 min-w-0">
              <ShieldCheck className="w-5 h-5 text-income shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground">
                Plaid: read-only, you log in on Plaid’s or your bank’s own page.
                {limits.plaid?.cap ? ` ${limits.plaid.remaining} of ${limits.plaid.cap} Plaid connections left.` : ''}
              </p>
            </div>
            <button onClick={connect} disabled={busy.connect} className={cn(tellerOpen ? 'btn-secondary' : 'btn-primary', 'text-sm shrink-0 flex items-center justify-center gap-1.5')}>
              {busy.connect ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {tellerOpen ? 'Connect with Plaid' : 'Connect a bank'}
            </button>
          </div>
        ) : (
          <div className="p-4 flex items-start gap-3" data-testid="plaid-full">
            <AlertTriangle className="w-5 h-5 text-attention shrink-0 mt-0.5" />
            <p className="text-xs text-muted-foreground">
              All {limits.plaid?.cap} Plaid connections on the free plan are used, so Connect with Plaid is hidden. Disconnecting a bank doesn’t give one back.
            </p>
          </div>
        ))}

        <div className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <FileUp className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <p className="text-xs text-muted-foreground">
              Or add your bank’s transactions with a CSV file from your bank’s website or app (often under Statements or Export).
            </p>
          </div>
          <button onClick={() => setImporting(true)} className="btn-secondary text-sm shrink-0 flex items-center justify-center gap-1.5">
            <FileUp className="w-4 h-4" /> Import a CSV
          </button>
        </div>
      </div>

      <SimplefinCard links={sfLinks} collapsed={tellerReady || canConnect} />

      {(canConnect || tellerReady || state.settings.reviewBankIncome) && <IncomeReviewSwitch />}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={clearError} className="text-muted-foreground hover:text-foreground">Dismiss</button>
        </div>
      )}

      {importing && (
        <Modal title="Import CSV" size="lg" onClose={() => setImporting(false)}>
          <CSVImport onClose={() => setImporting(false)} />
        </Modal>
      )}
      </FoldRow>
    </section>
  );
}

function AccountList({ accounts }) {
  if (!accounts?.length) return null;
  return (
    <ul className="grid gap-1.5 sm:grid-cols-2">
      {accounts.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 min-w-0">
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground truncate">
              {a.shortName || a.name}{a.mask ? ` ••${a.mask}` : ''}
            </div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground truncate">
              {a.institution ? `${a.institution} · ` : ''}{TYPE_LABEL[a.type] || a.type}
            </div>
          </div>
          {typeof a.balance === 'number' && (
            <span className={cn('text-sm font-semibold tabular-nums', (a.type === 'credit' || a.type === 'loan') ? 'text-expense' : 'text-foreground')}>
              {fmt.currency(a.balance)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** For people paid mostly in cash: bank deposits wait in Activity → To review instead of counting as income. */
function IncomeReviewSwitch() {
  const { state, dispatch } = useFinance();
  const on = Boolean(state.settings.reviewBankIncome);
  const waiting = state.bankInbox?.length || 0;
  return (
    <div className="card p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground">Check bank deposits before counting them as income</p>
        <p className="text-xs text-muted-foreground mt-1">
          Useful if you’re mostly paid in cash and record it yourself. Money coming into your bank waits in
          Activity → To review, where you choose what counts as income.
          {on && waiting > 0 ? ` ${waiting} waiting now.` : ''}
        </p>
      </div>
      <button
        role="switch"
        aria-checked={on}
        aria-label="Check bank deposits before counting them as income"
        onClick={() => dispatch({ type: 'SET_INCOME_REVIEW', on: !on })}
        className={cn('relative w-11 h-6 rounded-full shrink-0 transition-colors border', on ? 'bg-primary border-primary' : 'bg-muted border-border')}
      >
        <span className={cn('absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full transition-all', on ? 'left-[calc(100%-1.25rem)] bg-primary-foreground' : 'left-1 bg-muted-foreground')} />
      </button>
    </div>
  );
}

function DisconnectButton({ name, onConfirm }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <div className="flex items-center gap-1.5">
        <button onClick={() => { setAsking(false); onConfirm(); }} className="text-xs font-semibold text-destructive px-2 py-1 rounded-lg hover:bg-destructive/10">
          Disconnect
        </button>
        <button onClick={() => setAsking(false)} className="text-xs text-muted-foreground px-2 py-1">Keep</button>
      </div>
    );
  }
  return (
    <button
      onClick={() => setAsking(true)}
      aria-label={`Disconnect ${name}`}
      title="Disconnect (your past transactions stay)"
      className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
    >
      <Trash2 className="w-4 h-4" />
    </button>
  );
}

const BRIDGE_URL = 'https://bridge.simplefin.org/simplefin/create';

/**
 * SimpleFIN Bridge: a flat-fee bank connection the person pays for themselves ($15 a year for up
 * to 25 banks), so it's open to every account, unlike Plaid. They link banks on the Bridge's site
 * and paste a one-time setup token here.
 */
function SimplefinCard({ links, collapsed = false }) {
  const { connectSimplefin, syncOne, remove, busy } = useBank();
  const [token, setToken] = useState('');
  const [open, setOpen] = useState(false);
  const connecting = Boolean(busy.simplefin);
  const showForm = open || (links.length === 0 && !collapsed);

  // With Teller or Plaid available, SimpleFIN is a small link for people who already use it.
  if (collapsed && links.length === 0 && !open) {
    return (
      <div className="px-1" data-testid="simplefin-card">
        <button onClick={() => setOpen(true)} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
          Have a SimpleFIN Bridge setup token? Connect with it
        </button>
      </div>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;
    if (await connectSimplefin(token)) { setToken(''); setOpen(false); }
  };

  return (
    <div className="card divide-y divide-border" data-testid="simplefin-card">
      {links.map((link) => (
        <div key={link.itemId} className="p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Link2 className="w-[18px] h-[18px]" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground truncate">{link.institution}</div>
              <div className="text-xs text-muted-foreground">
                {busy[link.itemId] ? 'Syncing…' : `${ago(link.lastSync)} · banks update about once a day`}
              </div>
            </div>
            <button
              onClick={() => syncOne(link.itemId, { force: true })}
              disabled={busy[link.itemId] || link.status === 'relink'}
              aria-label={`Sync ${link.institution}`}
              className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40"
            >
              {busy[link.itemId] ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </button>
            <DisconnectButton name={link.institution} onConfirm={() => remove(link.itemId)} />
          </div>

          {link.status !== 'ok' && link.error && (
            <div className="flex items-start gap-2 rounded-xl border border-attention/40 bg-attention/10 p-3">
              <AlertTriangle className="w-4 h-4 text-attention shrink-0 mt-0.5" />
              <div className="flex-1 text-xs text-foreground">{link.error}</div>
              {link.status === 'relink' && (
                <a href="https://bridge.simplefin.org/" target="_blank" rel="noreferrer" className="btn-secondary !py-1 !px-3 text-xs shrink-0 flex items-center gap-1">
                  Open Bridge <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {link.accounts?.length > 0 && (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {link.accounts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 min-w-0">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground truncate">{a.shortName || a.name}</div>
                    <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground truncate">
                      {a.institution ? `${a.institution} · ` : ''}{TYPE_LABEL[a.type] || a.type}
                    </div>
                  </div>
                  {typeof a.balance === 'number' && (
                    <span className={cn('text-sm font-semibold tabular-nums', (a.type === 'credit' || a.type === 'loan') ? 'text-expense' : 'text-foreground')}>
                      {fmt.currency(a.balance)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {showForm ? (
        <form onSubmit={submit} className="p-4 space-y-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-income shrink-0 mt-0.5" />
            <div className="text-xs text-muted-foreground space-y-1.5">
              <p className="text-sm font-semibold text-foreground">Connect with SimpleFIN Bridge</p>
              <p>
                Read-only bank syncing for a flat $15 a year (up to 25 banks), paid to SimpleFIN. Link your banks
                on their site, then make a setup token and paste it here. Banks update about once a day.
              </p>
              <a href={BRIDGE_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary">
                Get a setup token <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste setup token"
              aria-label="SimpleFIN setup token"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="input text-sm min-w-0"
            />
            <button type="submit" disabled={connecting || !token.trim()} className="btn-primary text-sm flex items-center justify-center gap-1.5">
              {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
              Connect
            </button>
          </div>
        </form>
      ) : (
        <div className="p-4 flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Added a bank in SimpleFIN Bridge? It shows up here on the next sync.</p>
          <button onClick={() => setOpen(true)} className="text-xs font-semibold text-muted-foreground hover:text-foreground shrink-0">
            New token
          </button>
        </div>
      )}
    </div>
  );
}
