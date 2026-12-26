import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Link2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Switch } from './Switch.jsx';
import { notify } from '../../lib/notify.js';
import { track } from '../../lib/usage.js';
import { confirmSheet } from '../../lib/confirm.js';
import { agentsApi, copyForDuet, DUET_URL, paysInDuet, ROUTINE_MESSAGE, SHOW_AGENTS } from '../../lib/agents.js';
import { FoldRow } from './FoldRow.jsx';

const CONNECTOR = 'https://financeos-mcp.spotterlink.app';
const MCP_URL = `${CONNECTOR}/mcp`;
const MUSE_MESSAGE = `Add FinanceOS as a custom connector (remote MCP server, streamable HTTP, OAuth sign-in): ${MCP_URL} Then show me my bills due this month.`;
const REFRESH_MS = 8 * 60000; // tickets last 10 minutes (server/connector.js)

const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};
const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * Settings → Agent apps: connect Claude (and Claude Duet) or Muse, so they can see what's due, open
 * a bill's pay link and mark it paid (workers/mcp). The buttons are plain links made ready ahead
 * of the tap, because Safari blocks a page opened after waiting for the server. Each carries a
 * one-time ticket, so the Allow page already knows who you are.
 */
export function AgentApps() {
  const { state, dispatch } = useFinance();
  const [apps, setApps] = useState(null); // null until the server says this account may connect
  const [ticket, setTicket] = useState('');
  const [started, setStarted] = useState(''); // the app whose Connect was tapped

  // Arrived from a bill's "Pay for me": the card starts open.
  const [asked] = useState(() => Boolean(sessionStorage.getItem(SHOW_AGENTS)));
  const known = useRef(null); // ids seen so far, to notice an app that just connected

  const newTicket = useCallback(async () => setTicket((await agentsApi({ action: 'link' }))?.ticket || ''), []);
  const load = useCallback(async () => {
    const r = await agentsApi();
    if (r?.allowed) {
      const list = r.apps || [];
      const added = known.current && list.find((a) => !known.current.has(a.id));
      known.current = new Set(list.map((a) => a.id));
      setApps(list);
      if (added) {
        setStarted('');
        notify({ title: `${added.name} is connected`, text: 'Ask it what’s due, or to pay a bill.' });
      }
    }
    return Boolean(r?.allowed);
  }, []);

  useEffect(() => {
    let timer;
    const refresh = async () => { if (await load()) newTicket(); };
    const onShow = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    timer = setInterval(onShow, REFRESH_MS);
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [load, newTicket]);

  // ...and is brought into view.
  const ready = Boolean(apps);
  useEffect(() => {
    if (!ready || !sessionStorage.getItem(SHOW_AGENTS)) return;
    sessionStorage.removeItem(SHOW_AGENTS);
    document.getElementById('agent-apps')?.scrollIntoView({ block: 'start' });
  }, [ready]);

  if (!apps) return null;

  const has = (name) => apps.some((a) => a.name.toLowerCase().includes(name));
  const href = (to) => `${CONNECTOR}/start?to=${to}${ticket ? `&ticket=${ticket}` : ''}`;
  const connect = (to) => {
    track('agent:connect');
    setStarted(to);
    if (to === 'muse') copy(MUSE_MESSAGE).then((ok) => { if (ok) notify({ title: 'Message copied', text: 'Paste it in Muse and send.' }); });
    setTimeout(newTicket, 1500); // that ticket is used now
  };
  const copyLink = async () => {
    const ok = await copy(MCP_URL);
    notify(ok
      ? { title: 'Link copied', text: 'Add it as a custom connector in your agent app.' }
      : { title: 'Couldn’t copy the link', text: MCP_URL, tone: 'error' });
  };
  const disconnect = async (app) => {
    if (!(await confirmSheet({ message: `Disconnect ${app.name}? It stops seeing your bills right away.`, confirmLabel: 'Disconnect', destructive: true }))) return;
    const r = await agentsApi({ action: 'disconnect', id: app.id });
    if (r?.ok) { setApps(r.apps); notify({ title: `${app.name} is disconnected` }); }
    else notify({ title: `Couldn’t disconnect ${app.name}`, text: 'Check your connection and try again.', tone: 'error' });
  };

  return (
    <section id="agent-apps" className="scroll-mt-24">
      <FoldRow className="card px-4 py-2" title="Agent apps" defaultOpen={asked || Boolean(started)}
        value={apps.length ? apps.map((a) => a.name).join(', ') : 'Connect Claude or Muse'}>
      <div className="space-y-4 pb-2" data-testid="agent-apps">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Bot className="w-[18px] h-[18px]" />
          </div>
          <div className="flex-1 min-w-0 space-y-1">
            <div className="text-sm font-semibold text-foreground">Ask an agent to pay a bill</div>
            <p className="text-xs text-muted-foreground">
              Say “pay my electric bill”. It opens that bill’s pay link, checks with you before paying, then marks it paid here.
              It never sees your FinanceOS password.
            </p>
          </div>
        </div>

        {apps.length > 0 && (
          <ul className="space-y-2">
            {apps.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground truncate">{a.name}</div>
                  <div className="text-xs text-muted-foreground">{a.lastUsed ? `Last used ${day(a.lastUsed)}` : `Connected ${day(a.connectedAt)}`}</div>
                </div>
                <button onClick={() => disconnect(a)} aria-label={`Disconnect ${a.name}`} className="shrink-0 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground">
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-2 empty:hidden">
          {!has('claude') && <a href={href('claude')} target="_blank" rel="noopener noreferrer" onClick={() => connect('claude')} className="btn-primary flex-1 flex items-center justify-center text-center">Connect Claude</a>}
          {!has('muse') && <a href={href('muse')} target="_blank" rel="noopener noreferrer" onClick={() => connect('muse')} className="btn-secondary flex-1 flex items-center justify-center text-center">Connect Muse</a>}
        </div>

        {started && (
          <p role="status" className="text-xs text-foreground">
            {started === 'claude'
              ? 'In Claude, tap Add, then Connect, then Allow. It works in Claude Duet too.'
              : 'In Muse, paste the message we copied and send it, then tap Allow.'}
          </p>
        )}

        {has('claude') && (
          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-start gap-4">
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-sm font-semibold text-foreground">Keep bill payments in one chat</div>
                <p className="text-xs text-muted-foreground">
                  Pay for me opens Claude Duet, so your chat list stays short. We copy the message; paste it and send.
                  Off starts a new Claude chat with the message typed in.
                </p>
              </div>
              <Switch
                checked={paysInDuet(state.settings)}
                label="Keep bill payments in one chat"
                onChange={(v) => dispatch({ type: 'UPDATE_SETTINGS', payload: { payInDuet: v } })}
              />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground">Pay bills as they come due</div>
              <p className="text-xs text-muted-foreground">
                Claude Duet gets each payment ready and asks you first. We copy the message; paste it there once.
              </p>
            </div>
            <a href={DUET_URL} target="_blank" rel="noopener noreferrer" onClick={() => copyForDuet(ROUTINE_MESSAGE)} className="btn-secondary w-full flex items-center justify-center">Set it up in Claude Duet</a>
            <p className="text-xs text-muted-foreground">
              Tired of typing passwords? The next time Claude shows its sign-in form, tick “Save for next time”.
            </p>
          </div>
        )}

        <button onClick={copyLink} className="flex items-center gap-1.5 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
          <Link2 className="w-3.5 h-3.5" /> Copy link for another app
        </button>
      </div>
      </FoldRow>
    </section>
  );
}
