/**
 * The money coach: what to do now and what could be cut, worked out by the app from the person's
 * own numbers. No AI writes any of it, so it is always up to date and works offline.
 *
 * coachPlan(state) → { moves, subs, total, asks, gap, impact } (each may be empty)
 *   moves:  brain.js nextMoves, most important first
 *   subs:   subscriptions they could cancel, with what each really costs a month
 *   asks:   bills worth asking a lower price for. No saving given: only the company knows it.
 *   gap:    how much more goes out than comes in each month (0 when it doesn't)
 *   impact: months and interest saved if all of `subs` went to debt (null while there's a gap)
 */
import { nextMoves } from './brain.js';
import { whatToCut, cutWorth } from './cuts.js';

export function coachPlan(state, { today = new Date() } = {}) {
  const cut = whatToCut(state, { today });
  let moves = [];
  try { moves = nextMoves(state, { today }).slice(0, 3); } catch { /* not enough logged yet */ }
  return { moves, ...cut, ...cutWorth(state, cut.total, { today }) };
}
