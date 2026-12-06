import { useSyncExternalStore } from 'react';

/**
 * A tiny store for the "Deleted. Undo" toast. Deleting never asks first; it shows this for a few
 * seconds instead, and Undo puts back exactly what was taken (see useUndo in hooks/useUndo.js).
 */
let current = null;
let timer = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

export function showUndo(message, onUndo, ms = 6500) {
  clearTimeout(timer);
  current = { id: Date.now() + Math.random(), message, onUndo };
  emit();
  timer = setTimeout(dismissUndo, ms);
}

export function dismissUndo() {
  clearTimeout(timer);
  current = null;
  emit();
}

export function useUndoToast() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => current,
    () => null,
  );
}
