import { useState } from 'react';
import { Check, Download, EyeOff, ExternalLink, Loader2, RotateCcw, Bug } from 'lucide-react';
import { notify } from '../../lib/notify.js';
import { saveFile } from '../../lib/saveFile.js';
import { haptic } from '../../lib/native.js';
import { confirmSheet } from '../../lib/confirm.js';
import { APP_VERSION } from '../../lib/version.js';
import { cn } from '../../lib/utils.js';

/**
 * The owner's bug log: what the app noticed about itself, grouped, with where each one stands.
 * New ones are sent to Claude as they arrive once "Send to Claude" is connected (server/bugLog.js,
 * docs/SCREEN_BUGS.md).
 */

export const TASK_URL = 'https://claude.ai/code/routines/trig_01L4XNRzYKavFgsZKuTXqFgE';

const CHECK_NAMES = {
  'page-wider': 'Page slides sideways',
  'off-screen': 'Partly off the screen',
  'clipped-text': 'Text cut off',
  overlap: 'Text on top of text',
  covered: 'Button covered up',
  'dead-tap': 'Button does nothing',
  'blank-page': 'Blank page',
  crash: 'Crash',
  'stuck-screen': 'iPhone screen stuck',
  touching: 'Cards touching',
  'empty-space': 'Big empty space',
  'under-clock': 'Text behind the clock',
  'stuck-highlight': 'Highlight doesn’t follow',
};
const STATES = { new: 'Waiting', fixing: 'Received', fixed: 'Published', ignored: 'Ignored' };
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function BugLog({ log, post }) {
  const [filter, setFilter] = useState('new');
  const [busy, setBusy] = useState('');
  const open = (b) => b.status === 'new' || b.status === 'fixing';
  const shown = log.bugs.filter((b) => filter === 'all' || b.status === filter);

  const run = async (key, body, done, failed) => {
    setBusy(key);
    const error = await post(body);
    setBusy('');
    haptic();
    if (error) notify({ title: failed ?? 'That didn’t work', tone: 'error' });
    else if (done) notify({ title: done });
    return !error;
  };

  const download = () => saveFile(
    new Blob([JSON.stringify(log.bugs, null, 2)], { type: 'application/json' }),
    `financeos-bugs-${new Date().toISOString().slice(0, 10)}.json`,
  );

  return (
    <div className="space-y-4">
      <Connection log={log} run={run} busy={busy} />

      <div className="flex items-center gap-2 flex-wrap">
        {[['new', 'Waiting'], ['fixing', 'Received'], ['all', 'All']].map(([id, label]) => [id, label, log.bugs.filter((b) => id === 'all' || b.status === id).length]).map(([id, label, n]) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            aria-pressed={filter === id}
            className={cn('rounded-full border px-3.5 min-h-[36px] text-sm transition-colors',
              filter === id ? 'border-primary bg-primary/10 text-primary font-semibold' : 'border-border text-muted-foreground')}
          >
            {label} <span className="tabular-nums opacity-70">{n}</span>
          </button>
        ))}
        {log.bugs.length > 0 && (
          <button onClick={download} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1 ml-auto">
            <Download className="w-3.5 h-3.5" /> Download log
          </button>
        )}
      </div>

      {shown.length === 0 && (
        <div className="card p-8 text-center space-y-2">
          <Bug className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{filter === 'new' ? 'Nothing waiting.' : 'Nothing here.'} The app checks its own screens and notes problems here.</p>
        </div>
      )}

      <ul className="space-y-3">
        {shown.map((b) => (
          <li key={b.sig} className="card p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold text-foreground">{CHECK_NAMES[b.check] ?? b.check}</span>
              <span className={cn('ml-auto font-mono text-[11px] uppercase tracking-wider',
                b.status === 'fixed' ? 'text-income' : b.status === 'ignored' ? 'text-muted-foreground' : 'text-attention')}>
                {STATES[b.status]}{b.status === 'fixed' && b.fixedIn ? ` in ${b.fixedIn}` : ''}
              </span>
            </div>
            <p className="text-xs text-muted-foreground break-words">
              {b.page} · app {b.version} · {b.facts.screen}{b.facts.style ? ` · ${b.facts.style} ${b.facts.mode}` : ''}
              {' · '}seen {b.count} {b.count === 1 ? 'time' : 'times'}, last {day(b.last_seen)}
            </p>
            <p className="font-mono text-[11px] text-muted-foreground break-all">{b.target}</p>
            {b.note && <p className="text-xs text-foreground break-words">{b.note}</p>}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/60 flex-wrap">
              {b.status === 'fixing' && b.session_url && (
                <a href={b.session_url} target="_blank" rel="noreferrer" className="mr-auto text-xs font-semibold text-primary inline-flex items-center gap-1 min-h-[36px]">
                  See the fix <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {open(b) ? (
                <>
                  <button disabled={Boolean(busy)} onClick={() => run(b.sig, { action: 'bug_status', sig: b.sig, status: 'ignored' })} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" /> Ignore
                  </button>
                  <button disabled={Boolean(busy)} onClick={() => run(b.sig, { action: 'bug_status', sig: b.sig, status: 'fixed', version: APP_VERSION })} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1">
                    {busy === b.sig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Fixed
                  </button>
                </>
              ) : (
                <button disabled={Boolean(busy)} onClick={() => run(b.sig, { action: 'bug_status', sig: b.sig, status: 'new' })} className="btn-secondary !px-3 min-h-[36px] text-xs flex items-center gap-1">
                  <RotateCcw className="w-3.5 h-3.5" /> Reopen
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Connection({ log, run, busy }) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');

  const connect = async (e) => {
    e.preventDefault();
    if (await run('connect', { action: 'bug_connect', url, token }, 'Connected', 'Check the address and token, then try again')) {
      setUrl('');
      setToken('');
    }
  };

  const tested = log.testedAt ? `The tester on your Mac last ran ${day(log.testedAt)}.` : 'The tester on your Mac hasn’t run yet.';

  if (!log.connected && log.via !== 'agentos') {
    return (
      <form onSubmit={connect} className="card p-4 space-y-3">
        <h3 className="font-semibold text-foreground">Send new bugs to Claude</h3>
        <p className="text-sm text-muted-foreground">
          Open the <a href={TASK_URL} target="_blank" rel="noreferrer" className="text-primary font-semibold">bug fixer task</a>,
          edit it, add an API trigger and generate a token. Paste both here.
        </p>
        <input className="input w-full" type="url" autoComplete="off" placeholder="Address (ends in /fire)" aria-label="Task address" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input className="input w-full" type="password" autoComplete="off" placeholder="Token" aria-label="Task token" value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="submit" disabled={!url || !token || Boolean(busy)} className="btn-primary w-full">Connect</button>
        <p className="text-xs text-muted-foreground">{tested}</p>
      </form>
    );
  }

  return (
    <div className="card p-4 space-y-3">
      <h3 className="font-semibold text-foreground">Sending new bugs to Claude</h3>
      <p className="text-sm text-muted-foreground">
        Each new problem is sent as it arrives{log.via === 'agentos' ? ' through AgentOS' : ''}, {log.perDay} times a day at most. The rest wait here. {tested}
      </p>
      {log.error && <p role="alert" className="text-sm text-destructive">The last send failed ({log.error}). Check the task is switched on, or reconnect.</p>}
      <div className="flex gap-2 flex-wrap">
        <button disabled={Boolean(busy)} onClick={() => run('test', { action: 'bug_test' }, 'Test sent to Claude', 'The test didn’t get through')} className="btn-secondary !px-3 min-h-[36px] text-xs">Send a test</button>
        <button disabled={Boolean(busy)} onClick={() => run('send', { action: 'bug_send' })} className="btn-secondary !px-3 min-h-[36px] text-xs">Send waiting now</button>
        <button
          disabled={Boolean(busy)}
          onClick={async () => { if (await confirmSheet({ message: 'Stop sending bugs to Claude?', confirmLabel: 'Disconnect', destructive: true })) run('off', { action: 'bug_disconnect' }, 'Disconnected'); }}
          className="btn-secondary !px-3 min-h-[36px] text-xs ml-auto"
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}
