/**
 * financeos-reminders: the clock behind reminders that arrive when the app is closed.
 *
 * Cloudflare Pages can't run on a schedule, and this account's free plan has no cron triggers
 * left (5 per account, used by other projects). So the clock is a Durable Object alarm: it
 * wakes every 5 minutes, asks the app to read new bank alert emails (POST /api/mail-run) and, on
 * the hour and half hour, to do one reminder run (POST /api/reminders-run), then sets the next alarm. Alarms
 * survive deploys and restarts; a failed run is retried by Cloudflare.
 *
 * The app keeps the clock wound: whenever a device turns reminders on, the Pages project calls
 * this Worker through its REMINDERS service binding, which sets an alarm if none is set.
 * All the reminder logic lives in the app (server/push.js).
 *
 * Secret REMINDERS_CRON_SECRET: the same value as the Pages project's. See docs/REMINDERS.md.
 */
import { DurableObject } from 'cloudflare:workers';

const EVERY_MS = 5 * 60 * 1000;
const REMIND_EVERY_MS = 30 * 60 * 1000;
/** Reminders go out on the hour and half hour; bank emails are read on every tick. */
export const isReminderTick = (now = Date.now()) => now % REMIND_EVERY_MS < EVERY_MS;
/** The next five-minute mark, at least a minute away. */
export const nextTick = (now = Date.now()) => Math.ceil((now + 60_000) / EVERY_MS) * EVERY_MS;

export class Clock extends DurableObject {
  /** Sets an alarm if there isn't one. Returns when it rings. */
  async ensure() {
    const at = await this.ctx.storage.getAlarm();
    if (at != null) return at;
    const next = nextTick();
    await this.ctx.storage.setAlarm(next);
    return next;
  }

  async alarm() {
    try {
      // A failed mail read must not stop reminders, and the next tick tries again anyway.
      await call(this.env, '/api/mail-run', 'mail run').catch((err) => console.error('mail run failed', String(err?.message || err).slice(0, 120)));
      if (isReminderTick()) await call(this.env, '/api/reminders-run', 'reminders run');
    } finally {
      await this.ctx.storage.setAlarm(nextTick());
    }
  }
}

async function call(env, path, label) {
  if (!env.REMINDERS_CRON_SECRET) {
    console.error('reminders: REMINDERS_CRON_SECRET is not set');
    return;
  }
  const res = await fetch(`${env.APP_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.REMINDERS_CRON_SECRET}` },
  });
  const text = await res.text();
  // Counts only ({ accounts, messages, delivered, errors }), never anyone's data.
  console.log(label, res.status, text.slice(0, 200));
}

export default {
  // Only reachable through the Pages project's service binding (no public URL): "keep the clock
  // wound". It can only set an alarm that isn't set, so it's harmless however often it's called.
  async fetch(_request, env) {
    const clock = env.CLOCK.get(env.CLOCK.idFromName('main'));
    const next = await clock.ensure();
    return Response.json({ next: new Date(next).toISOString() });
  },
};
