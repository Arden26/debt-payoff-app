import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Sparkles, X, ArrowUp, Check, Plus, Loader2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useAI, aiErrorMessage } from '../../hooks/useAI.js';
import { useSwipeToClose, haptic } from '../../lib/native.js';
import { showUndo } from '../../lib/undo.js';
import { track } from '../../lib/usage.js';
import {
  buildAssistantFacts, QUICK_QUESTIONS, matchQuick, localAnswer, prepareProposal,
} from '../../utils/assistant.js';
import './assistant.css';

/**
 * The money assistant: ask about your money, or tell it about a debt, bill or purchase and it
 * fills in the details for you to confirm. Opens from the ✦ button in every style's header.
 *
 * - Quick questions are answered by the app itself (no AI, work offline).
 * - Anything else goes to the same AI as the coach, with a summary of your numbers.
 * - Suggested changes are cards: nothing is saved until you tap Add, and Undo puts it back.
 */

// ── Open / close from anywhere ──────────────────────────────────────────────────
let open = false;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
export function openAssistant() { open = true; emit(); }
export function closeAssistant() { open = false; emit(); }
const useOpen = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => open, () => false);

// The conversation stays while the app is open (not saved or synced).
let kept = [];

/** Only the owner, and people the owner gave access in the admin panel (the server checks too). */
export const useAssistantAllowed = () => Boolean(useAuth().account?.ai);

/** The ✦ button each style puts in its header. */
export function AskButton({ className, size = 18, label = false }) {
  if (!useAssistantAllowed()) return null;
  return (
    <button type="button" className={className} onClick={() => { haptic(); openAssistant(); }} aria-label="Ask the assistant" title="Ask the assistant">
      <Sparkles size={size} />{label && <span>Ask</span>}
    </button>
  );
}

export function Assistant({ page }) {
  const isOpen = useOpen();
  const allowed = useAssistantAllowed();
  if (!isOpen || !allowed) return null;
  return <div className="au"><AssistantSheet page={page} onClose={closeAssistant} /></div>;
}

function AssistantSheet({ page, onClose }) {
  const { state, dispatch } = useFinance();
  const { run, loading, error, clearError } = useAI();
  const [messages, setMessages] = useState(kept);
  const [text, setText] = useState('');
  const [closing, setClosing] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const sheetRef = useSwipeToClose(() => close());
  const aiOn = Boolean(state.settings.aiEnabled);

  useEffect(() => { kept = messages; }, [messages]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: messages.length > 1 ? 'smooth' : 'auto' });
  }, [messages.length, loading]);
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    if (closing) return;
    setClosing(true);
    setTimeout(onClose, 200);
  }

  const add = (msg) => setMessages((m) => [...m, { id: `${Date.now()}-${Math.random()}`, ...msg }]);

  async function ask(question, quickId) {
    const q = String(question || '').trim();
    if (!q || loading) return;
    clearError();
    setText('');
    const history = [...messages, { role: 'user', content: q }];
    add({ role: 'user', content: q });
    const facts = buildAssistantFacts(state, { page });

    const quick = quickId ?? matchQuick(q);
    if (quick) {
      track('assistant:quick');
      const answer = localAnswer(quick, facts);
      if (answer) { setTimeout(() => add({ role: 'assistant', content: answer, local: true }), 120); return; }
    }
    if (!aiOn) { add({ role: 'assistant', content: '', needsAi: true }); return; }

    const res = await run('chat', {
      facts,
      messages: history.filter((m) => m.content && !m.needsAi).map((m) => ({ role: m.role, content: m.content })),
    });
    if (res?.chat) add({ role: 'assistant', content: res.chat.reply, proposals: res.chat.proposals.map((p) => ({ raw: p, status: 'new' })) });
  }

  function setStatus(msgId, index, status) {
    setMessages((list) => list.map((m) => (m.id !== msgId ? m : {
      ...m, proposals: m.proposals.map((p, i) => (i === index ? { ...p, status } : p)),
    })));
  }

  function apply(msgId, index, prepared) {
    const slices = Object.fromEntries(prepared.touches.map((k) => [k, state[k]]));
    for (const a of prepared.actions) dispatch(a);
    setStatus(msgId, index, 'saved');
    haptic();
    track('assistant:apply');
    showUndo(prepared.done, () => {
      dispatch({ type: 'RESTORE_SLICES', slices });
      setStatus(msgId, index, 'new');
    });
  }

  function turnOnAi() {
    dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEnabled: true } });
    const lastQ = [...messages].reverse().find((m) => m.role === 'user');
    setMessages((list) => list.filter((m) => !m.needsAi));
    if (lastQ) {
      // Ask again now it's on (the setting reaches state on the next render).
      setMessages((list) => list.filter((m) => m.id !== lastQ.id));
      setTimeout(() => askRef.current(lastQ.content), 0);
    }
  }
  const askRef = useRef(ask);
  askRef.current = ask;

  const empty = messages.length === 0;
  const errText = error ? aiErrorMessage(error === 'session_limit' ? 'chat_limit' : error) : null;

  return (
    <div className={`ad-scrim as-scrim${closing ? ' is-closing' : ''}`} onClick={close}>
      <div ref={sheetRef} className="ad-sheet as-sheet" role="dialog" aria-modal="true" aria-label="Assistant" onClick={(e) => e.stopPropagation()}>
        <div className="ad-grab" aria-hidden="true" />
        <div className="as-head">
          <span className="as-title"><Sparkles size={17} /> Assistant</span>
          {!empty && <button className="as-clear" onClick={() => { setMessages([]); clearError(); }}>New chat</button>}
          <button className="ad-close" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>

        <div ref={listRef} className="as-list" aria-live="polite">
          {empty && (
            <div className="as-intro">
              <p className="as-hello">Ask about your money, or tell me what to add.</p>
              <p className="as-eg">“Add my Chase card, $2,400 at 24.99%, $75 minimum due on the 15th.” “Netflix is $15.49 a month.” “Can I afford $200 on shoes this week?”</p>
              <p className="as-note">I answer from your numbers in the app. Nothing changes until you tap Add.{aiOn ? ' Typed questions are sent with a summary of your money to Cloudflare’s AI, like the coach.' : ''}</p>
            </div>
          )}
          {messages.map((m) => (
            m.role === 'user'
              ? <div key={m.id} className="as-msg is-me">{m.content}</div>
              : m.needsAi ? (
                <div key={m.id} className="as-msg is-bot">
                  <p>To answer that I need the AI, which is off. Turning it on sends a summary of your numbers (no notes or bank logins) to Cloudflare’s AI when you ask something. The quick questions below work without it.</p>
                  <button className="as-turn-on" onClick={turnOnAi}><Sparkles size={15} /> Turn on AI and ask</button>
                </div>
              ) : (
                <div key={m.id} className="as-msg is-bot">
                  {m.content && <p>{m.content}</p>}
                  {m.proposals?.map((p, i) => (
                    <ProposalCard key={i} p={p} state={state}
                      onAdd={(prepared) => apply(m.id, i, prepared)}
                      onSkip={() => setStatus(m.id, i, 'skipped')} />
                  ))}
                </div>
              )
          ))}
          {loading && <div className="as-msg is-bot as-typing" aria-label="Thinking"><i /><i /><i /></div>}
          {errText && <div className="as-msg is-bot as-error" role="alert">{errText}</div>}
        </div>

        <div className="as-chips" data-no-swipe role="group" aria-label="Quick questions">
          {QUICK_QUESTIONS.map((q) => (
            <button key={q.id} className="ad-chip" onClick={() => ask(q.text, q.id)} disabled={loading}>{q.text}</button>
          ))}
        </div>
        <form className="as-input" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ask or tell me something…"
            aria-label="Message the assistant"
            enterKeyHint="send"
            autoComplete="off"
            maxLength={500}
          />
          <button type="submit" className="as-send" aria-label="Send" disabled={!text.trim() || loading}>
            {loading ? <Loader2 size={18} className="as-spin" /> : <ArrowUp size={18} strokeWidth={2.4} />}
          </button>
        </form>
      </div>
    </div>
  );
}

function ProposalCard({ p, state, onAdd, onSkip }) {
  // Checked against your data as it is now (a debt renamed or already added since).
  const prepared = useMemo(() => prepareProposal(p.raw, state), [p.raw, state]);
  if (p.status === 'skipped') return null;
  if (p.status === 'saved') {
    return <div className="as-card is-saved"><Check size={16} /> <span>Saved</span></div>;
  }
  if (!prepared) return null;
  return (
    <div className="as-card">
      <b className="as-card-title">{prepared.title}</b>
      <dl>
        {prepared.lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <div className="as-card-btns">
        <button className="as-skip" onClick={onSkip}>Skip</button>
        <button className="as-add" onClick={() => onAdd(prepared)}><Plus size={15} strokeWidth={2.6} /> {prepared.kind.startsWith('add_') ? 'Add' : 'Save'}</button>
      </div>
    </div>
  );
}
