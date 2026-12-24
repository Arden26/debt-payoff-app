/**
 * "Are you sure?" as an iPhone action sheet instead of the browser's own pop-up, which shows the
 * web address and looks like a website. Drawn by <ConfirmSheet /> (components/ux), mounted once.
 *
 * @typedef {{ message: string, confirmLabel: string, destructive?: boolean }} Question
 * @typedef {Question & { resolve: (yes: boolean) => void }} Pending
 */

/** @type {Pending | null} */
let pending = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

export const subscribeConfirm = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const currentConfirm = () => pending;

/** Ask; resolves true only if the person taps the confirm button. */
export function confirmSheet(/** @type {Question} */ question) {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...question, resolve };
    emit();
  });
}

export function answerConfirm(yes) {
  const q = pending;
  pending = null;
  emit();
  q?.resolve(yes);
}
