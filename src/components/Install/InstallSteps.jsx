import { useState } from 'react';
import { Modal } from '../Shared/Modal.jsx';
import { cn } from '../../lib/utils.js';
import { embedded } from '../../lib/embedded.js';
import { inApp } from '../../lib/iosApp.js';

/** 'ios' or 'android' when this is a phone or tablet browser tab; null once installed or on a computer. */
export function installPlatform(nav = window.navigator) {
  if (inApp() || nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches) return null;
  if (/android/i.test(nav.userAgent)) return 'android';
  // iPadOS calls itself a Mac, but has a touch screen.
  if (/iP(hone|ad|od)/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)) return 'ios';
  return null;
}

const STEPS = {
  ios: [
    <>Tap the <b>Share</b> button (the square with an arrow). In some browsers it’s behind <b>•••</b>.</>,
    <>Scroll down and tap <b>Add to Home Screen</b>.</>,
    <>Tap <b>Add</b>, then open FinanceOS from your home screen and sign in.</>,
  ],
  android: [
    <>Tap the <b>⋮</b> menu in your browser.</>,
    <>Tap <b>Add to Home screen</b> or <b>Install app</b>.</>,
    <>Open FinanceOS from your home screen and sign in.</>,
  ],
};

/** A link that opens the Add to Home Screen steps. Shows nothing where it isn't needed. */
export function InstallLink({ className, children = 'Add FinanceOS to your home screen' }) {
  const [open, setOpen] = useState(false);
  const platform = embedded() ? null : installPlatform(); // in a frame, Share would add the page around us
  if (!platform) return null;
  return (
    <>
      <button type="button" className={cn('font-semibold text-primary hover:underline', className)} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && (
        <Modal title="Add to your home screen" onClose={() => setOpen(false)} size="sm">
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">It opens full screen like any app, and can send you reminders.</p>
            <ol className="space-y-3">
              {STEPS[platform].map((step, i) => (
                <li key={i} className="flex gap-3 text-sm text-foreground">
                  <span className="w-6 h-6 rounded-full bg-primary/15 text-primary text-xs font-semibold flex items-center justify-center shrink-0">{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => setOpen(false)} className="btn-primary w-full text-sm">Got it</button>
          </div>
        </Modal>
      )}
    </>
  );
}
