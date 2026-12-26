import { useEffect, useState } from 'react';

/** /api/agents (functions/api/agents.js): whether this account can use agent apps, and which are connected. */
export async function agentsApi(body) {
  try {
    const res = await fetch('/api/agents', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { headers: { Accept: 'application/json' } });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** null until the server says this account may connect; then { apps }. */
export function useAgents() {
  const [agents, setAgents] = useState(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await agentsApi();
      if (live && r?.allowed) setAgents({ apps: r.apps || [] });
    };
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    load();
    document.addEventListener('visibilitychange', onShow);
    return () => { live = false; document.removeEventListener('visibilitychange', onShow); };
  }, []);
  return agents;
}

/**
 * The message that asks an agent to pay one bill or debt. It names the biller's site, because
 * Claude only uses a login saved as "Always allow" without asking when the message names the site.
 */
export function payMessage({ name, isDebt, payLink }) {
  const site = payLink ? ` at ${new URL(payLink).hostname.replace(/^www\./, '')}` : '';
  return `Pay my ${name} ${isDebt ? 'debt payment' : 'bill'}${site} using FinanceOS. Sign in with my saved login if I have one, and check the amount with me before you pay.`;
}

/** Opens a new Claude chat with the message typed in (the Claude app, where it's installed). */
export const claudeLink = (message) => `https://claude.ai/new?q=${encodeURIComponent(message)}`;

/** Sent once to Claude Duet, which can repeat a task on a schedule. */
export const ROUTINE_MESSAGE = 'Set up a routine for every morning at 9: check FinanceOS for bills that are overdue or due in the next 3 days. '
  + 'For each one, open its pay link, sign in with my saved login, get the payment ready, then ask me to approve it. Never pay without my yes. '
  + 'Skip any the site shows as paid or on autopay. After a payment is confirmed, mark it paid in FinanceOS. If nothing is due, don\u2019t message me.';

/** Set before opening Settings, so it scrolls to Agent apps. */
export const SHOW_AGENTS = 'financeos-show-agents';
