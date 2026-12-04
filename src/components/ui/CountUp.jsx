import { useCountUp } from '../../lib/motion.js';

/** A number that counts up on first show and glides when it changes. */
export function CountUp({ value, format = (n) => String(Math.round(n)) }) {
  const shown = useCountUp(Number(value) || 0);
  return <>{format(shown)}</>;
}

// "$1,234", "−$8,270", "48%", "$12.50/mo": a prefix, one number, a suffix.
const NUMBER = /^(\D*?)([\d,]+(?:\.\d+)?)(.*)$/s;

/**
 * Counts up a value that arrives already formatted. Anything that isn't a single number
 * ("—", "None") is shown as it is.
 */
export function CountUpText({ text }) {
  const m = typeof text === 'string' ? text.match(NUMBER) : null;
  const target = m ? Number(m[2].replace(/,/g, '')) : 0;
  const shown = useCountUp(target);
  if (!m) return <>{text}</>;
  const decimals = (m[2].split('.')[1] ?? '').length;
  // A year ("Jun 2030") arrives without a comma and must stay that way.
  const body = shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: m[2].includes(',') || target < 1000 ? undefined : false });
  return <>{m[1]}{body}{m[3]}</>;
}
