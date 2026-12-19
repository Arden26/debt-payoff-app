import { notify } from './notify.js';

/**
 * "Deleted. Undo". Deleting never asks first; it shows this instead, and Undo puts back exactly
 * what was taken (see useUndo in hooks/useUndo.js). A notice like any other (lib/notify.js).
 */
export function showUndo(message, onUndo) {
  return notify({
    id: 'undo',
    title: message,
    tone: 'done',
    icon: onUndo ? 'undo' : undefined,
    action: onUndo ? { label: 'Undo', onClick: onUndo } : undefined,
    duration: onUndo ? 6500 : undefined,
  });
}
