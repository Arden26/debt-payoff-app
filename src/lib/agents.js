import { useEffect, useState } from 'react';
import { notify } from './notify.js';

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
  return `Pay my ${name} ${isDebt ? 'debt payment' : 'bill'}${site} using FinanceOS. Sign in with my saved login if I have one, and check the amount with me before you pay. As soon as the site confirms the payment, mark it paid in FinanceOS without me asking.`;
}

/** Opens a new Claude chat with the message typed in (the Claude app, where it's installed). */
export const claudeLink = (message) => `https://claude.ai/new?q=${encodeURIComponent(message)}`;

/**
 * Claude Duet keeps everything in one ongoing thread, so paying a bill there adds no new chat to the
 * list (a Claude chat can't delete itself). It has no link that types the message in, so it's copied.
 */
export const DUET_URL = 'https://claude.ai/duet';

/** Where "Pay for me" goes: Claude Duet's one thread, unless the person chose a new chat each time. */
export const paysInDuet = (settings) => settings?.payInDuet !== false;

/** Copy a message for Claude Duet, and say what to do with it. */
export async function copyForDuet(message) {
  try {
    await navigator.clipboard.writeText(message);
    notify({ title: 'Message copied', text: 'Paste it in Claude Duet and send.' });
  } catch {
    notify({ title: 'Couldn\u2019t copy the message', text: `Type this in Claude Duet: ${message}`, tone: 'error' });
  }
}

/** Sent once to Claude Duet, which can repeat a task on a schedule. */
export const ROUTINE_MESSAGE = 'Set up a routine for every morning at 9: check FinanceOS for bills that are overdue or due in the next 3 days. '
  + 'For each one, open its pay link, sign in with my saved login, get the payment ready, then ask me to approve it. Never pay without my yes. '
  + 'Skip any the site shows as paid or on autopay. As soon as a payment is confirmed, always mark it paid in FinanceOS. If nothing is due, don\u2019t message me.';

/** Set before opening Settings, so it scrolls to Agent apps. */
export const SHOW_AGENTS = 'financeos-show-agents';
