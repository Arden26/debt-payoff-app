import { useState, useEffect } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { disablePush, enablePush, pushActiveHere, pushSupported, sendTestPush } from '../../lib/push.js';
import { DEFAULT_REMINDER_HOUR, HOUR_CHOICES, hourLabel } from '../../utils/pushReminders.js';
import { notify } from '../../lib/notify.js';
import { inApp } from '../../lib/iosApp.js';
import { appPermission, appRemindersOn, startAppReminders, stopAppReminders, testAppReminder } from '../../lib/appReminders.js';

// Our own iPhone app keeps its reminders on the phone (lib/appReminders.js), not Web Push.
const APP = inApp();
const SUPPORTED = APP || (typeof window !== 'undefined' && 'Notification' in window);

// iOS Safari never exposes window.Notification in an ordinary browser tab —
// it only becomes available once the site is added to the Home Screen
// (iOS 16.4+) and opened from there as a standalone "app". Detect that case
// so we can tell the person what to actually do instead of just "Unsupported".
const IS_IOS = typeof navigator !== 'undefined' && (
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  // iPadOS 13+ reports as "Mac" but has touch support, unlike real macOS
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
);
const IS_STANDALONE = typeof window !== 'undefined' && (
  window.navigator.standalone === true ||
  window.matchMedia?.('(display-mode: standalone)').matches
);

export function ReminderSettings({ inline = false }) {
  const { state, dispatch } = useFinance();
  const { notificationsEnabled, reminderDaysBefore } = state.settings;
  const reminderHour = Number.isInteger(state.settings.reminderHour) ? state.settings.reminderHour : DEFAULT_REMINDER_HOUR;
  const [permission, setPermission] = useState(APP ? 'prompt' : SUPPORTED ? Notification.permission : 'unsupported');
  const [requesting, setRequesting] = useState(false);
  // 'on': reminders reach this device even when the app is closed. 'off': only while it's open.
  const [push, setPush] = useState(() => (APP || pushActiveHere() ? 'on' : 'off'));
  const [appOn, setAppOn] = useState(appRemindersOn);
  const [pushNote, setPushNote] = useState('');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!SUPPORTED) return;
    const sync = () => (APP ? appPermission().then(setPermission) : setPermission(Notification.permission));
    sync();
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  const enabled = (APP ? appOn : !!notificationsEnabled) && permission === 'granted';

  const setSetting = (payload) => dispatch({ type: 'UPDATE_SETTINGS', payload });

  // Signs this device up for reminders from the server (they arrive when the app is closed).
  const startPush = async () => {
    if (!pushSupported()) return;
    const result = await enablePush();
    setPush(result === 'ok' ? 'on' : 'off');
    setPushNote(result === 'ok' ? '' : result === 'not_configured'
      ? 'Reminders show while FinanceOS is open. Reminders with the app closed aren’t set up on the server yet.'
      : 'This device couldn’t sign up for reminders with the app closed. They’ll show while FinanceOS is open. Try turning reminders off and on again.');
  };

  const handleToggle = async () => {
    if (!SUPPORTED) return;

    if (APP) {
      if (enabled) { setAppOn(false); stopAppReminders(); return; }
      setRequesting(true);
      const result = await startAppReminders(state);
      setPermission(result);
      setAppOn(result === 'granted');
      setRequesting(false);
      return;
    }

    if (enabled) {
      setSetting({ notificationsEnabled: false });
      setPush('off');
      setPushNote('');
      disablePush().catch(() => {});
      return;
    }

    setRequesting(true);
    try {
      const result = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        setSetting({ notificationsEnabled: true });
        await startPush();
      }
    } finally {
      setRequesting(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    const result = await (APP ? testAppReminder() : sendTestPush());
    setTesting(false);
    notify(result === 'ok'
      ? { id: 'reminder-test', title: 'Test reminder sent', text: 'It should pop up on this device in a few seconds.' }
      : { id: 'reminder-test', tone: 'error', title: 'Couldn’t send a test', text: 'Turn reminders off and on again, then try once more.' });
  };

  const body = (
    <div className={inline ? '' : 'p-4'}>
      <div className="flex items-center justify-between mb-1">
        <div>
          <div className="text-sm font-semibold text-slate-800">Payment Reminders</div>
          <div className="text-xs text-slate-400">Bills, subscriptions, debt payments, paydays & savings deadlines</div>
        </div>
        {SUPPORTED ? (
          <button
            onClick={handleToggle}
            disabled={requesting}
            role="switch"
            aria-checked={enabled}
            aria-label="Payment reminders"
            className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 disabled:opacity-40 ${
              enabled ? 'bg-blue-600' : 'bg-slate-200'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 bg-card rounded-full shadow transition-transform ${
                enabled ? 'translate-x-5' : ''
              }`}
            />
          </button>
        ) : (
          <span className="text-xs text-slate-400">Unsupported</span>
        )}
      </div>

      {!SUPPORTED && IS_IOS && !IS_STANDALONE && (
        <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-2.5 py-1.5 mt-2">
          iPhone/iPad only allow reminders for apps added to the Home Screen.
          Tap the Share icon in Safari, then <strong>Add to Home Screen</strong>,
          and open FinanceOS from there to turn this on.
        </p>
      )}

      {!SUPPORTED && IS_IOS && IS_STANDALONE && (
        <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-2.5 py-1.5 mt-2">
          Reminders need iOS 16.4 or later. Update iOS in Settings → General → Software Update to turn this on.
        </p>
      )}

      {!SUPPORTED && !IS_IOS && (
        <p className="text-xs text-slate-400 mt-2">
          This browser doesn't support notifications.
        </p>
      )}

      {SUPPORTED && permission === 'denied' && (
        <p className="text-xs text-amber-600 bg-amber-50 rounded-lg px-2.5 py-1.5 mt-2">
          {APP
            ? 'Notifications are off for FinanceOS. Turn them on in iPhone Settings → Apps → FinanceOS → Notifications.'
            : 'Notifications are blocked for this site. Enable them in your browser\'s site settings to turn this on.'}
        </p>
      )}

      {SUPPORTED && enabled && (
        <>
          <div className="mt-3">
            <div className="flex justify-between items-center mb-1">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Remind me</label>
              <span className="text-xs font-semibold text-blue-600">
                {reminderDaysBefore} day{reminderDaysBefore === 1 ? '' : 's'} before
              </span>
            </div>
            <input
              type="range"
              aria-label="Days before a payment to remind me"
              min="1"
              max="14"
              step="1"
              value={reminderDaysBefore}
              onChange={(e) => setSetting({ reminderDaysBefore: parseInt(e.target.value, 10) })}
            />
            <div className="flex justify-between text-xs text-slate-400 mt-0.5">
              <span>1 day</span>
              <span>14 days</span>
            </div>
          </div>
          {push === 'on' && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <label htmlFor="reminder-hour" className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Send them at</label>
              <select
                id="reminder-hour"
                value={reminderHour}
                onChange={(e) => setSetting({ reminderHour: parseInt(e.target.value, 10) })}
                className="min-w-0 rounded-lg border border-slate-200 bg-card px-2 py-1 text-sm text-slate-800"
              >
                {HOUR_CHOICES.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </div>
          )}
          {push === 'on' ? (
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                Bills, debt payments and paydays reach this phone even when FinanceOS is closed: once when they’re coming up and again on the day.
              </p>
              <button
                type="button"
                onClick={sendTest}
                disabled={testing}
                className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 disabled:opacity-40"
              >
                {testing ? 'Sending…' : 'Send a test'}
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-3">
              {pushNote || (pushSupported()
                ? 'Reminders show while FinanceOS is open.'
                : 'Reminders fire from this device while FinanceOS is open or running in the background. They won’t arrive if the app and browser are fully closed.')}
            </p>
          )}
          {push === 'off' && !pushNote && pushSupported() && (
            <button type="button" onClick={startPush} className="mt-2 text-xs font-semibold text-blue-600">
              Also get them when the app is closed
            </button>
          )}
        </>
      )}
    </div>
  );

  if (inline) return body;

  return (
    <div className="bg-card border border-slate-200 rounded-xl shadow-lg overflow-hidden">
      {body}
    </div>
  );
}
