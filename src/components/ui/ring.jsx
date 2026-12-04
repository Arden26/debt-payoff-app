import { useEffect, useState } from 'react';
import { cn } from '../../lib/utils.js';
import { reducedMotion } from '../../lib/motion.js';

/** A circular progress ring (0–100) that fills when it first shows. Colours come from CSS. */
export function ProgressRing({ pct, size = 72, stroke = 7, className, children, label }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0));
  const [shown, setShown] = useState(() => (reducedMotion() ? p : 0));
  useEffect(() => {
    const t = setTimeout(() => setShown(p), 120);
    return () => clearTimeout(t);
  }, [p]);
  return (
    <div className={cn('ring-progress relative shrink-0', className)} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 overflow-visible">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="ring-track" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - shown / 100)}
          className="ring-arc"
          style={{ transition: 'stroke-dashoffset 1.4s cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}
