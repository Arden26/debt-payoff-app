import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Sparkles, X, ArrowUp, Check, Plus, Loader2, ImagePlus, Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { SIGNED_OUT_EVENT } from '../../hooks/useAuth.jsx';
import { useAI, aiErrorMessage } from '../../hooks/useAI.js';
import { useSwipeToClose, usePageLock, haptic } from '../../lib/native.js';
import { showUndo } from '../../lib/undo.js';
import { track } from '../../lib/usage.js';
import { shrinkPhoto, MAX_PHOTOS } from '../../lib/photos.js';
import {
  buildAssistantFacts, QUICK_QUESTIONS, matchQuick, localAnswer, prepareProposal, money,
} from '../../utils/assistant.js';
import { thinkLocally, movesForAi, planForAi, BRAIN_QUESTIONS } from '../../utils/brain.js';
import { spendingIn, withSpending, withSpendingCard } from '../../utils/spendingReport.js';
import { moneyChange, placeLabel, fitsWords } from '../../utils/moneyChange.js';
import { honestReply, withoutClaims } from '../../utils/claims.js';
import { tidyAnswer, layOut, amountsIn } from '../../utils/readable.js';
import { AiPicker } from './AiPicker.jsx';
import { useAiEngine } from '../../hooks/useAiEngine.js';
import { ReadAheadSwitch, useReadAhead } from './ReadAheadSwitch.jsx';
import { readAhead, readingAhead, forgetReadAhead } from '../../lib/readAhead.js';
import './assistant.css';

/**
 * The money assistant: ask about your money, or tell it about a debt, bill or purchase and it
 * fills in the details for you to confirm. Opens from the ✦ button in every style's header.
 *
 * - Quick questions are answered by the app itself (no AI, work offline).
 * - Decisions ("can I afford…", "where should $500 go", "pay off or save") are worked out on the
 *   phone by the money brain (utils/brain.js) from the app's own maths, offline, with the
 *   numbers shown.
 * - "I used $200 from my savings" is read by the app too (utils/moneyChange.js). It asks which money
 *   when that isn't clear, with the choices as buttons.
 * - Every answer is laid out to read at a glance (utils/readable.js): the answer, then short lines.
 * - Anything else goes to the AI with a summary of your numbers and recent activity.
 * - For people who turn on "Faster answers", that summary goes to the owner's AI server as soon as
 *   the chat opens and after a change (ReadAheadSwitch.jsx, lib/readAhead.js).
 * - Which AI that is: AiPicker.jsx. With Apple's, everything stays on the iPhone, and what was said
 *   there isn't sent along if they switch to another AI later in the chat (`onPhone`).
 * - Photos (receipts, bills, statements) can be attached; they're shrunk on the phone, sent with
 *   that message only, and kept in memory for this chat (never saved or synced).
 * - Suggested changes are cards: nothing is saved (or removed) until you tap Add / Save / Remove,
 *   and Undo puts it back.
 */

// ── Open / close from anywhere ──────────────────────────────────────────────────
let open = false;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
export function openAssistant() { expireIfOld(); open = true; emit(); }
export function closeAssistant() { open = false; if (kept.length) markClosed(); emit(); }
const useOpen = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => open, () => false);

// The conversation lives only in this phone's memory while the app is open: never saved, synced
// or kept on the server. It's wiped by New chat, when the app is closed, and CHAT_TTL after the
// sheet is closed (checked again on open, since a phone pauses timers in the background).
export const CHAT_TTL_MS = 25 * 60 * 1000;
let kept = [];
let closedAt = null;
let wipeTimer = null;
function wipeChat() { kept = []; closedAt = null; clearTimeout(wipeTimer); wipeTimer = null; }
function markClosed() {
  closedAt = Date.now();
  clearTimeout(wipeTimer);
  wipeTimer = setTimeout(wipeChat, CHAT_TTL_MS);
}
// Signing out forgets the chat straight away.
if (typeof window !== 'undefined') window.addEventListener(SIGNED_OUT_EVENT, () => { wipeChat(); forgetReadAhead(); open = false; emit(); });
function expireIfOld() {
  if (closedAt != null && Date.now() - closedAt >= CHAT_TTL_MS) wipeChat();
  closedAt = null;
  clearTimeout(wipeTimer);
}

/**
 * The owner, people the owner gave access in the admin panel (the server checks too), and anyone
 * whose iPhone can answer by itself: that costs nothing and sends nothing.
 */
export function useAssistantAllowed() {
  const { choices, appleReady } = useAiEngine();
  return choices.server || appleReady;
}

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
  // Most answers take 2-9 s. When a backup model has to step in it's longer: say so, so the wait
  // doesn't look stuck.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) { setSlow(false); return undefined; }
    const t = setTimeout(() => setSlow(true), 12000);
    return () => clearTimeout(t);
  }, [loading]);
  const [messages, setMessages] = useState(kept);
  const [draft, setDraft] = useState(null); // the answer while it's being written: { id: the question's, text }
  const writing = loading && draft?.text && messages.some((m) => m.id === draft.id) ? draft.text : '';
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]); // waiting to be sent: { id, type, data, url }
  const [photoNote, setPhotoNote] = useState(null);
  const fileRef = useRef(null);
  const [closing, setClosing] = useState(false);
  const listRef = useRef(null);
  const atBottom = useRef(true);
  const inputRef = useRef(null);
  const sheetRef = useSwipeToClose(() => close());
  usePageLock();
  const aiOn = Boolean(state.settings.aiEnabled);
  const { chatEngine, choices, own } = useAiEngine();
  // Photos are read by a cloud AI, for those allowed one, or on the iPhone with Apple's AI. An account
  // saved on the phone before this setting existed counts as allowed only for the owner.
  const canPhoto = chatEngine === 'apple' || (choices.server && choices.cloud);
  const { on: ahead } = useReadAhead();
  // `state` is new after every change, so this runs when the chat opens and once edits settle.
  useEffect(() => {
    if (!ahead) return undefined;
    const t = setTimeout(() => readAhead({ ...buildAssistantFacts(state), moves: movesForAi(state) }), 800);
    return () => clearTimeout(t);
  }, [ahead, state]);
  const coarse = useMemo(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches), []);

  useEffect(() => { kept = messages; }, [messages]);
  useEffect(() => {
    const el = listRef.current;
    if (!el || !messages.length) return; // the welcome text starts at its top
    // An answer taller than the chat opens at its first line, not its last.
    const last = !loading && messages.at(-1)?.role === 'assistant' ? el.lastElementChild : null;
    const start = last ? el.scrollTop + last.getBoundingClientRect().top - el.getBoundingClientRect().top - 8 : Infinity;
    // Opening at the first line: the message box shrinking back must not pull it to the end.
    atBottom.current = start >= el.scrollHeight - el.clientHeight - 24;
    el.scrollTo({ top: Math.min(el.scrollHeight - el.clientHeight, start), behavior: messages.length > 1 ? 'smooth' : 'auto' });
  }, [messages.length, loading]); // eslint-disable-line react-hooks/exhaustive-deps
  // While an answer is being written, follow it until its first line reaches the top.
  useEffect(() => {
    const el = listRef.current;
    const bubble = el?.querySelector('.as-writing');
    if (!writing || !bubble || !atBottom.current) return;
    const top = el.scrollTop + bubble.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, top);
    if (top < el.scrollHeight - el.clientHeight) atBottom.current = false;
  }, [writing]);
  // Like Messages: when the keyboard comes up or the message box grows, the chat stays pinned to
  // the newest message instead of the page moving.
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const onScroll = () => { atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; };
    const ro = new ResizeObserver(() => { if (atBottom.current && el.querySelector('.as-msg')) el.scrollTop = el.scrollHeight; });
    el.addEventListener('scroll', onScroll, { passive: true });
    ro.observe(el);
    return () => { el.removeEventListener('scroll', onScroll); ro.disconnect(); };
  }, []);
  // The message box grows with what you type, up to about six lines, then scrolls.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // Measuring shrinks the box for an instant, which lets the chat above slip off its newest
    // message on every key: put it back where it was.
    const list = listRef.current;
    const at = list?.scrollTop;
    el.style.height = 'auto';
    const max = parseFloat(getComputedStyle(el).maxHeight) || 140;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max + 1 ? 'auto' : 'hidden';
    if (list && list.scrollTop !== at) list.scrollTop = at;
  }, [text]);
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    if (closing) return;
    setClosing(true);
    // Put the keyboard away with the chat. Taking a field off the page while you're typing in it
    // can leave iOS thinking the keyboard is still there.
    inputRef.current?.blur();
    setTimeout(onClose, 200);
  }

  const add = (msg) => setMessages((m) => [...m, { id: `${Date.now()}-${Math.random()}`, ...msg }]);

  async function pickPhotos(files) {
    setPhotoNote(null);
    const room = MAX_PHOTOS - photos.length;
    const list = [...(files || [])].slice(0, Math.max(0, room));
    if (files?.length > room) setPhotoNote(`Up to ${MAX_PHOTOS} photos at a time.`);
    for (const file of list) {
      try {
        const p = await shrinkPhoto(file);
        setPhotos((cur) => (cur.length >= MAX_PHOTOS ? cur : [...cur, { id: `${Date.now()}-${Math.random()}`, ...p }]));
      } catch {
        setPhotoNote('That photo couldn’t be read. Try a JPEG or PNG, or take it again.');
      }
    }
  }

  async function ask(question, quickId, brainId, engine = chatEngine, chosen = null) {
    const q = String(question || '').trim();
    const sending = quickId ? [] : photos;
    if ((!q && !sending.length) || loading) return;
    clearError();
    setText('');
    setPhotoNote(null);
    if (sending.length) setPhotos([]);
    const images = sending.map(({ type, data, url }) => ({ type, data, url }));
    const onPhone = engine === 'apple' ? { onPhone: true } : {};
    const userMsg = { role: 'user', content: q, ...(images.length ? { images } : {}), ...onPhone };
    const history = [...messages, userMsg];
    const askedId = `${Date.now()}-${Math.random()}`;
    add({ id: askedId, ...userMsg });
    // New chat may delete the question before its answer is ready; then the answer goes too.
    const reply = (msg) => setMessages((m) => (m.some((x) => x.id === askedId) ? [...m, { id: `${Date.now()}-${Math.random()}`, role: 'assistant', ...onPhone, ...msg }] : m));
    const earlier = messages.filter((m) => m.role === 'user' && m.content).map((m) => m.content);
    // Money taken from or put into what they have: a card to change it, or one short question.
    const changed = images.length || quickId || brainId ? null
      : moneyChange(q, state, { turns: messages, pending: chosen ?? messages.at(-1)?.pick ?? null });
    if (changed) {
      track('assistant:brain');
      setTimeout(() => reply({ content: changed.reply, local: true, pick: changed.pick, proposals: (changed.proposals || []).map((p) => ({ raw: p, status: 'new' })) }), 120);
      return;
    }
    // Decisions first: worked out on this phone, no AI, nothing sent anywhere.
    // Spending they mention on the way is counted in the answer and offered as a card to log.
    const spent = images.length || quickId ? null : spendingIn(q, state);
    const local = spent?.rest ? { q: spent.rest, state: withSpending(state, spent) } : { q, state };
    // Say it's counted only when it changed the answer: a bank balance, or money on hand set today,
    // may already have it taken off.
    const counted = (content, without) => (!spent?.rest ? content
      : content !== without() ? `${content}\n\nThat counts the ${spent.said}. Tap Add to log it.`
        : `${content}\n\nTap Add to log the ${spent.said}.`);
    const card = spent?.rest ? [{ raw: spent.proposal, status: 'new' }] : [];
    // Nothing but spending: offered to log at once, no AI needed.
    if (spent && !spent.rest) {
      track('assistant:brain');
      const today = (s) => localAnswer('safe', buildAssistantFacts(s, { page }));
      const after = today(withSpending(state, spent));
      const counts = after && after !== today(state); // money on hand may already have it taken off
      setTimeout(() => reply({ content: `Got it, ${spent.said}. Tap Add to log it.${counts ? `\n\nWith that counted: ${after}` : ''}`, local: true, proposals: [{ raw: spent.proposal, status: 'new' }] }), 120);
      return;
    }
    const decided = images.length || (quickId && !brainId) ? null : thinkLocally(local.q, local.state, { earlier });
    if (decided) {
      track('assistant:brain');
      setTimeout(() => reply({ content: counted(decided.text, () => thinkLocally(local.q, state, { earlier })?.text), local: true, brain: decided, proposals: [...card, ...(decided.proposals || []).map((p) => ({ raw: p, status: 'new' }))] }), 120);
      return;
    }
    const facts = { ...buildAssistantFacts(state, { page }), moves: movesForAi(state), plan: planForAi([...(engine === 'apple' ? earlier : messages.filter((m) => m.role === 'user' && m.content && !m.onPhone).map((m) => m.content)), q], state) };

    const quick = images.length ? null : quickId ?? matchQuick(local.q);
    if (quick) {
      track('assistant:quick');
      const answer = localAnswer(quick, spent?.rest ? buildAssistantFacts(local.state, { page }) : facts);
      if (answer) { setTimeout(() => reply({ content: counted(answer, () => localAnswer(quick, facts)), local: true, proposals: card }), 120); return; }
    }
    if (!aiOn) { add({ role: 'assistant', content: '', needsAi: true }); return; }

    if (images.length) track('assistant:photo');
    const tidy = { previous: messages.filter((m) => m.role === 'assistant' && m.content).at(-1)?.content, moves: facts.moves, question: q };
    // Nothing saved in this chat yet: any "I added it" is untrue, whatever was asked.
    const savedAny = messages.some((m) => m.proposals?.some((p) => p.status === 'saved'));
    const res = await run('chat', {
      facts,
      messages: history.filter((m) => (m.content || m.images?.length) && !m.needsAi && (engine === 'apple' || !m.onPhone)).map((m) => ({
        role: m.role,
        content: m.content || '',
        ...(m.images?.length ? { images: m.images.map(({ type, data }) => ({ type, data })) } : {}),
      })),
    }, { engine, works: (p) => Boolean(prepareProposal(p, state)), retry: true, after: ahead && engine === 'server' && !images.length ? readingAhead() : null, onPartial: (t) => setDraft({ id: askedId, text: tidyAnswer(savedAny ? t : withoutClaims(t), tidy) }) });
    if (res?.chat) {
      const chat = withSpendingCard(res.chat, spent);
      const said = history.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join('\n');
      // Only changes that fit their data are shown, and the words have to match what's shown.
      const kept = chat.proposals.filter((p) => fitsWords(p, said, state) && prepareProposal(p, state));
      if (chat.proposals.some((p) => p.kind === 'set_money')) chat.reply = kept.length ? '' : 'I couldn’t work out the new amount. How much is in it now? Say it like “Starter fund is $300 now”.';
      chat.reply = honestReply({ reply: chat.reply, proposals: kept }, { question: q, savedAny, dropped: chat.proposals.length > kept.length });
      chat.proposals = kept;
      reply({ content: tidyAnswer(chat.reply, tidy), proposals: chat.proposals.map((p) => ({ raw: p, status: 'new' })) });
    }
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
      // Ask again now it's on (the setting reaches state on the next render), photos included.
      setMessages((list) => list.filter((m) => m.id !== lastQ.id));
      if (lastQ.images?.length) setPhotos(lastQ.images.map((p, i) => ({ id: `${lastQ.id}-${i}`, ...p })));
      setTimeout(() => askRef.current(lastQ.content), 0);
    }
  }
  const askRef = useRef(ask);
  askRef.current = ask;

  // "Try again" after an error: send the last question again, photos included.
  function tryAgain(engine) {
    const lastQ = messages.at(-1)?.role === 'user' ? messages.at(-1) : null;
    clearError();
    if (!lastQ) return;
    setMessages((list) => list.filter((m) => m.id !== lastQ.id));
    if (lastQ.images?.length) setPhotos(lastQ.images.map((p, i) => ({ id: `${lastQ.id}-${i}`, ...p })));
    setTimeout(() => askRef.current(lastQ.content, undefined, undefined, engine), 0);
  }
  const unanswered = messages.at(-1)?.role === 'user';
  const canRetry = ['busy', 'ai_error', 'budget_unavailable', 'homelab_offline', 'server_offline', 'apple_failed', 'apple_busy'].includes(error) && unanswered;
  // Apple's AI couldn't: another one they may use, only if they tap it.
  const elsewhere = error?.startsWith('apple_') && unanswered && choices.server
    ? messages.at(-1).images?.length ? (choices.cloud ? 'cloud' : null) : 'server'
    : null;
  const elsewhereName = elsewhere === 'cloud' ? 'the cloud AI' : own ? 'your AI server' : 'the FinanceOS AI server';

  const empty = messages.length === 0;
  const errText = error ? aiErrorMessage(error === 'session_limit' ? 'chat_limit' : error) : null;

  return (
    <div className={`ad-scrim as-scrim${closing ? ' is-closing' : ''}`} onClick={close}>
      <div ref={sheetRef} className="ad-sheet as-sheet" role="dialog" aria-modal="true" aria-label="Assistant" onClick={(e) => e.stopPropagation()}>
        <div className="ad-grab" aria-hidden="true" />
        <div className="as-head">
          <span className="as-title"><Sparkles size={17} /> Assistant</span>
          {!empty && <button className="as-clear" onClick={() => { wipeChat(); setMessages([]); setPhotos([]); setPhotoNote(null); clearError(); }} title="Deletes this chat">New chat</button>}
          <button className="ad-close" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>

        <div ref={listRef} className="as-list" aria-live="polite">
          {empty && (
            <div className="as-intro">
              <p className="as-hello">Ask about your money, or tell me what to add.</p>
              <p className="as-eg">“How did I do between my last two paychecks?” “Add my Chase card, $2,400 at 24.99%, $75 minimum due on the 15th.” “I cancelled Hulu, remove it.” “Can I afford $200 on shoes this week?”{canPhoto ? ' Or send a photo of a receipt, bill or statement.' : ''}</p>
              <p className="as-note">I answer from your numbers and history in the app. Nothing changes until you tap Add, Save or Remove.{!aiOn ? '' : chatEngine === 'apple' ? ' Apple’s AI answers typed questions on this iPhone, and nothing is sent.' : ` Typed questions${canPhoto ? ' and photos' : ''} are sent with a summary of your money and recent activity to the AI.`} Chats stay on this phone only and are deleted 25 minutes after you close them (or now, with New chat).</p>
              <AiPicker chat />
              <ReadAheadSwitch />
            </div>
          )}
          {messages.map((m) => (
            m.role === 'user'
              ? (
                <div key={m.id} className={`as-msg is-me${m.images?.length ? ' has-photos' : ''}`}>
                  {m.images?.length > 0 && (
                    <div className="as-photos">
                      {m.images.map((p, i) => <img key={i} src={p.url} alt={`Photo ${i + 1}`} />)}
                    </div>
                  )}
                  {m.content && <span>{m.content}</span>}
                </div>
              )
              : m.needsAi ? (
                <div key={m.id} className="as-msg is-bot">
                  <p>To answer that I need the AI, which is off. {chatEngine === 'apple' ? 'You picked Apple’s AI, so it works on this iPhone and nothing is sent.' : `Turning it on sends a summary of your numbers and recent activity (no notes or bank logins)${canPhoto ? ', and any photo you attach,' : ''} to the AI when you ask something.`} The quick questions below work without it.</p>
                  <button className="as-turn-on" onClick={turnOnAi}><Sparkles size={15} /> Turn on AI and ask</button>
                </div>
              ) : (
                <div key={m.id} className="as-msg is-bot">
                  {m.content && <Answer text={m.content} />}
                  {m.pick?.options.length > 1 && m.id === messages.at(-1).id && (
                    <div className="as-picks" role="group" aria-label="Which one?">
                      {m.pick.options.map((o) => (
                        <button key={`${o.what}-${o.id}`} className="ad-chip" disabled={loading}
                          onClick={() => ask(o.name, undefined, undefined, undefined, { ...m.pick, options: [o] })}>{placeLabel(o, state)}</button>
                      ))}
                    </div>
                  )}
                  {m.brain && <BrainWorking brain={m.brain} />}
                  {m.proposals?.map((p, i) => (
                    <ProposalCard key={i} p={p} state={state}
                      onAdd={(prepared) => apply(m.id, i, prepared)}
                      onSkip={() => setStatus(m.id, i, 'skipped')} />
                  ))}
                </div>
              )
          ))}
          {writing && <div className="as-msg is-bot as-writing" aria-live="off"><Answer text={writing} /></div>}
          {loading && !writing && <div className="as-msg is-bot as-typing" aria-label="Thinking"><i /><i /><i />{slow && <span className="as-slow">Still thinking…</span>}</div>}
          {errText && (
            <div className="as-msg is-bot as-error" role="alert">
              {errText}
              {canRetry && <button className="as-retry" onClick={() => tryAgain()}>Try again</button>}
              {elsewhere && (
                <>
                  <button className="as-retry" onClick={() => tryAgain(elsewhere)}>Ask {elsewhereName} this once</button>
                  <span className="as-note">That sends this question with a summary of your money.</span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="as-chips" data-no-swipe role="group" aria-label="Quick questions">
          {QUICK_QUESTIONS.map((q) => (
            <button key={q.id} className="ad-chip" onClick={() => ask(q.text, q.id)} disabled={loading}>{q.text}</button>
          ))}
          {BRAIN_QUESTIONS.map((q) => (
            <button key={q.id} className="ad-chip" onClick={() => ask(q.text, null, q.id)} disabled={loading}>{q.text}</button>
          ))}
        </div>
        {(photos.length > 0 || photoNote) && (
          <div className="as-pending" data-no-swipe>
            {photos.map((p) => (
              <div key={p.id} className="as-thumb">
                <img src={p.url} alt="Photo to send" />
                <button type="button" onClick={() => setPhotos((cur) => cur.filter((x) => x.id !== p.id))} aria-label="Remove photo"><X size={13} strokeWidth={2.8} /></button>
              </div>
            ))}
            {photoNote && <span className="as-photo-note" role="status">{photoNote}</span>}
          </div>
        )}
        <form className="as-input" data-kb-dock onSubmit={(e) => { e.preventDefault(); ask(text); }}>
          {canPhoto && (<>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => { pickPhotos(e.target.files); e.target.value = ''; }}
            />
            <button
              type="button"
              className="as-attach"
              aria-label="Add a photo"
              title="Add a photo (receipt, bill, statement)"
              disabled={loading || photos.length >= MAX_PHOTOS}
              onClick={() => { haptic(); fileRef.current?.click(); }}
            >
              <ImagePlus size={19} />
            </button>
          </>)}
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // On a computer Enter sends and Shift+Enter starts a new line. On a phone the
              // return key starts a new line, like Messages, and the arrow button sends.
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || coarse) return;
              e.preventDefault();
              ask(text);
            }}
            placeholder={photos.length ? 'Add a note (optional)…' : canPhoto ? 'Ask, or add a photo…' : 'Ask about your money…'}
            aria-label="Message the assistant"
            enterKeyHint={coarse ? 'enter' : 'send'}
            autoComplete="off"
            maxLength={500}
          />
          <button
            type="submit"
            className="as-send"
            // Sending keeps the keyboard up, so you can carry on typing.
            onMouseDown={(e) => e.preventDefault()}
            aria-label="Send"
            disabled={(!text.trim() && !photos.length) || loading}
          >
            {loading ? <Loader2 size={18} className="as-spin" /> : <ArrowUp size={18} strokeWidth={2.4} />}
          </button>
        </form>
      </div>
    </div>
  );
}

/** An answer to read at a glance: a short line first, then one line per fact, amounts in bold. */
function Answer({ text }) {
  const line = (t) => amountsIn(t).map((x, i) => (x.strong ? <b key={i}>{x.text}</b> : x.text));
  return layOut(text).map((b, i) => (b.type === 'list'
    ? <ul key={i} className="as-points">{b.items.map((t, j) => <li key={j}>{line(t)}</li>)}</ul>
    : <p key={i}>{line(b.text)}</p>));
}

/** The money brain's working: ranked steps and the numbers behind the answer. */
function BrainWorking({ brain }) {
  const steps = brain.steps || [];
  const lines = brain.lines || [];
  return (
    <div className="as-brain">
      {steps.length > 0 && (
        <ol className="as-steps">
          {steps.map((s) => (
            <li key={s.id}>
              <b>{s.title}{s.amount != null && <span className="as-step-amt">{money(s.amount)}</span>}</b>
              <span>{s.detail}</span>
            </li>
          ))}
        </ol>
      )}
      {lines.length > 0 && (
        <details className="as-working">
          <summary>How I worked it out</summary>
          <dl>
            {lines.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </details>
      )}
      {brain.note && <p className="as-brain-note">{brain.note}</p>}
      <p className="as-brain-tag">Worked out on this device from your numbers. Nothing was sent anywhere.</p>
    </div>
  );
}

function ProposalCard({ p, state, onAdd, onSkip }) {
  // Checked against your data as it is now (a debt renamed or already added since).
  const prepared = useMemo(() => prepareProposal(p.raw, state), [p.raw, state]);
  if (p.status === 'skipped') return null;
  if (p.status === 'saved') {
    return <div className="as-card is-saved"><Check size={16} /> <span>{p.raw?.kind?.startsWith('delete_') ? 'Removed' : 'Saved'}</span></div>;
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
        {prepared.kind.startsWith('delete_')
          ? <button className="as-add is-delete" onClick={() => onAdd(prepared)}><Trash2 size={15} strokeWidth={2.4} /> Remove</button>
          : <button className="as-add" onClick={() => onAdd(prepared)}>{prepared.kind.startsWith('add_') ? <Plus size={15} strokeWidth={2.6} /> : <Check size={15} strokeWidth={2.6} />} {prepared.kind.startsWith('add_') ? 'Add' : 'Save'}</button>}
      </div>
    </div>
  );
}
