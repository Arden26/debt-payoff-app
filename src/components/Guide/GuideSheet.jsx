import { ChevronDown } from 'lucide-react';
import { Modal } from '../Shared/Modal.jsx';
import { useAssistantAllowed } from '../AI/Assistant.jsx';
import { GUIDE } from '../../data/guide.js';

/** Settings → How it works. */
export function GuideSheet({ onClose, onNavigate }) {
  const assistant = useAssistantAllowed();
  const sections = GUIDE.filter((s) => !s.aiOnly || assistant);
  return (
    <Modal title="How it works" onClose={onClose}>
      <div className="divide-y divide-border">
        {sections.map((s) => (
          <details key={s.id} className="group py-1">
            <summary className="flex items-center justify-between min-h-[44px] cursor-pointer list-none text-sm font-semibold text-foreground">
              {s.title}
              <ChevronDown className="w-4 h-4 text-muted-foreground group-open:rotate-180 transition-transform" />
            </summary>
            <ul className="space-y-1.5 pb-3 pl-4 list-disc text-sm text-muted-foreground">
              {s.tips.map((t) => <li key={t}>{t}</li>)}
            </ul>
            {s.page && (
              <button type="button" className="mb-3 text-xs font-semibold text-primary hover:underline" onClick={() => { onClose(); onNavigate?.(s.page); }}>
                Open {s.title}
              </button>
            )}
          </details>
        ))}
      </div>
    </Modal>
  );
}
