export const fmt = {
  currency: (n = 0) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n),
  currencyExact: (n = 0) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n),
  percent: (n = 0) => `${Math.round(n)}%`,
  date: (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  dateShort: (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  monthYear: (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
  monthShort: (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
};

const pad2 = (n) => String(n).padStart(2, '0');

// Local-calendar YYYY-MM-DD. toISOString() is UTC and shifts the date near midnight.
export function toISODate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayISO() {
  return toISODate(new Date());
}

export function monthISO(date = new Date()) {
  return toISODate(date).slice(0, 7);
}

// Clamps to the last day of the target month (Jan 31 + 1 month → Feb 28/29, not Mar 3).
export function addMonths(isoDate, n) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(y, m - 1 + n, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return toISODate(target);
}

export function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

export function daysUntil(isoDate) {
  const diff = new Date(isoDate + 'T00:00:00') - new Date(todayISO() + 'T00:00:00');
  return Math.round(diff / (1000 * 60 * 60 * 24));
}

export function isSameMonth(isoDate, isoMonth) {
  return isoDate?.startsWith(isoMonth);
}

/** Given a recurring item's nextDate + frequency, return all occurrence dates in a given YYYY-MM month */
export function getRecurringOccurrences(item, yearMonth) {
  if (!item?.nextDate) return [];
  const [y, m] = yearMonth.split('-').map(Number);

  if (item.frequency === 'weekly' || item.frequency === 'biweekly') {
    const step = FREQ_DAYS[item.frequency];
    const monthStart = new Date(y, m - 1, 1);
    const monthEnd = toISODate(new Date(y, m, 0));
    const anchor = new Date(item.nextDate + 'T00:00:00');
    const offsetDays = Math.round((monthStart - anchor) / 86400000);
    const dates = [];
    for (let k = Math.ceil(offsetDays / step); ; k++) {
      const d = addDays(item.nextDate, k * step);
      if (d > monthEnd) break;
      dates.push(d);
    }
    return dates;
  }

  // Month-based schedules keep the same day-of-month instead of drifting by a fixed 30/91/365 days.
  const stepMonths = MONTH_STEPS[item.frequency] ?? 1;
  const [ay, am] = item.nextDate.split('-').map(Number);
  const diff = (y - ay) * 12 + (m - am);
  if (((diff % stepMonths) + stepMonths) % stepMonths !== 0) return [];
  return [addMonths(item.nextDate, diff)];
}

const MONTH_STEPS = { monthly: 1, quarterly: 3, yearly: 12 };

/**
 * Advance a recurring item's nextDate by exactly one period. Monthly/
 * quarterly/yearly use addMonths (real calendar months) rather than a
 * fixed day count, so e.g. a bill due the 31st doesn't creep earlier
 * every time it's checked off across shorter months.
 */
export function nextOccurrence(item) {
  switch (item.frequency) {
    case 'weekly': return addDays(item.nextDate, 7);
    case 'biweekly': return addDays(item.nextDate, 14);
    case 'quarterly': return addMonths(item.nextDate, 3);
    case 'yearly': return addMonths(item.nextDate, 12);
    case 'monthly':
    default: return addMonths(item.nextDate, 1);
  }
}

export const FREQ_DAYS = {
  weekly: 7,
  biweekly: 14,
  monthly: 30,
  quarterly: 91,
  yearly: 365,
};

export const FREQ_LABELS = {
  weekly: 'Weekly',
  biweekly: 'Biweekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** Monthly cost of a recurring item */
export function monthlyEquivalent(amount, frequency) {
  const map = { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
  return amount * (map[frequency] ?? 1);
}

export function generateId() {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}
