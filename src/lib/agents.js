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

/** Set before opening Settings, so it scrolls to Agent apps. */
export const SHOW_AGENTS = 'financeos-show-agents';
