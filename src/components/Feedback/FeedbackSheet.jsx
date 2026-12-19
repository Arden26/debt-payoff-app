import { useState } from 'react';
import { Bug, Lightbulb, MessageCircle, Loader2, Check, Send } from 'lucide-react';
import { Modal } from '../Shared/Modal.jsx';
import { APP_VERSION } from '../../lib/version.js';
import { haptic } from '../../lib/native.js';
import { track } from '../../lib/usage.js';
import { cn } from '../../lib/utils.js';

export const FEEDBACK_KINDS = [
  { id: 'bug', label: 'Something’s wrong', short: 'Problem', Icon: Bug },
  { id: 'idea', label: 'An idea', short: 'Idea', Icon: Lightbulb },
  { id: 'other', label: 'Something else', short: 'Other', Icon: MessageCircle },
];

const PLACES = [
  ['', 'Anywhere / not sure'], ['dashboard', 'Today'], ['transactions', 'Activity'], ['budget', 'Budget'],
  ['debt', 'Debt'], ['savings', 'Savings goals'], ['planned', 'Planned expenses'], ['subscriptions', 'Recurring'], ['plan', 'Your plan'],
  ['split', 'Split calculator'], ['checkin', 'Weekly check-in'], ['recap', 'Monthly recap'], ['settings', 'Settings'],
];

const ERRORS = {
  too_short: 'Write a few words so it’s clear what you mean.',
  too_long: 'That’s a bit long. Keep it under 2,000 characters.',
  too_many: 'You’ve sent a lot today. Try again tomorrow.',
};

/** Report a problem or suggest something. Anyone signed in can send; the owner reads it in Admin. */
export function FeedbackSheet({ onClose }) {
  const [kind, setKind] = useState('bug');
  const [place, setPlace] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function send(e) {
    e.preventDefault();
    if (message.trim().length < 3) { setError(ERRORS.too_short); return; }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, message: message.trim(), page: place || undefined, version: APP_VERSION }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(ERRORS[body.error] ?? 'Couldn’t send. Check your connection and try again.'); return; }
      track('feedback:sent');
      haptic();
      setSent(true);
    } catch {
      setError('Couldn’t send. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Modal title="Thanks!" onClose={onClose} size="sm">
        <div className="text-center space-y-3 py-2">
          <div className="mx-auto w-12 h-12 rounded-full bg-income/15 text-income flex items-center justify-center">
            <Check className="w-6 h-6" strokeWidth={2.5} />
          </div>
          <p className="text-sm text-foreground font-semibold">Your feedback was sent.</p>
          <p className="text-xs text-muted-foreground">It goes straight to the person who runs FinanceOS.</p>
          <button onClick={onClose} className="btn-primary w-full text-sm">Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Send feedback" onClose={onClose}>
      <form onSubmit={send} className="space-y-4">
        <div role="radiogroup" aria-label="What kind of feedback" className="grid grid-cols-3 gap-2">
          {FEEDBACK_KINDS.map(({ id, short, Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={kind === id}
              onClick={() => setKind(id)}
              className={cn(
                'min-h-[64px] rounded-xl border px-2 py-2.5 flex flex-col items-center justify-center gap-1.5 text-xs font-semibold transition-colors',
                kind === id ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="w-5 h-5" /> {short}
            </button>
          ))}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="fb-place" className="text-sm font-medium text-foreground">Where in the app?</label>
          <select id="fb-place" className="input w-full" value={place} onChange={(e) => setPlace(e.target.value)}>
            {PLACES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="fb-message" className="text-sm font-medium text-foreground">
            {kind === 'bug' ? 'What happened?' : kind === 'idea' ? 'What would make it better?' : 'What’s on your mind?'}
          </label>
          <textarea
            id="fb-message"
            className="input w-full resize-y"
            rows={5}
            style={{ height: 'auto', minHeight: 132 }}
            maxLength={2000}
            placeholder={kind === 'bug' ? 'What you tapped, what you expected, what you saw instead…' : 'Tell us in your own words…'}
            value={message}
            onChange={(e) => { setMessage(e.target.value); setError(''); }}
          />
          <p className="text-xs text-muted-foreground">
            Your username comes with it so we can follow up. Please don’t include passwords or card numbers.
          </p>
        </div>

        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

        <button type="submit" disabled={busy || !message.trim()} className="btn-primary w-full text-sm flex items-center justify-center gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send feedback
        </button>
      </form>
    </Modal>
  );
}
