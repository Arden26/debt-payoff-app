import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Modal } from '../Shared/Modal.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';

/** A new recovery code, shown this once: after signing up, using one, or asking in Settings. */
export function RecoveryCodeSheet() {
  const { recoveryCode, dismissRecovery } = useAuth();
  if (!recoveryCode) return null;
  return <Code code={recoveryCode} onDone={dismissRecovery} />;
}

function Code({ code, onDone }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch { /* no clipboard access: the code is on screen to write down */ }
  }
  return (
    <Modal title="Save your recovery code" onClose={onDone} size="sm">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          If you forget your password, this code gets you back in. Keep it in your notes or password app. You won’t see it again.
        </p>
        <p data-testid="recovery-code" className="font-mono text-lg font-semibold tracking-wider text-center text-foreground bg-muted/50 rounded-xl py-4 px-2 select-all break-all">
          {code}
        </p>
        <button type="button" onClick={copy} className="btn-secondary w-full text-sm flex items-center justify-center gap-1.5">
          {copied ? <><Check className="w-4 h-4" /> Copied</> : <><Copy className="w-4 h-4" /> Copy code</>}
        </button>
        <button type="button" onClick={onDone} className="btn-primary w-full text-sm">I saved it</button>
      </div>
    </Modal>
  );
}
