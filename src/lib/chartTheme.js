import { themeColor } from '../hooks/useTheme.js';

/**
 * Colours and fonts for Chart.js canvases, read from the live theme.
 * Canvas can't use CSS variables, so charts re-create themselves when the theme changes
 * (pass `theme` from useTheme() into the effect's dependencies).
 */
export function chartTheme() {
  const css = getComputedStyle(document.documentElement);
  const mono = css.getPropertyValue('--font-mono').trim() || 'ui-monospace, monospace';
  const sans = css.getPropertyValue('--font-sans').trim() || 'system-ui, sans-serif';
  return {
    text: themeColor('muted-foreground'),
    grid: themeColor('border', 0.7),
    foreground: themeColor('foreground'),
    income: themeColor('income'),
    expense: themeColor('expense'),
    tick: { font: { size: 10, family: mono }, color: themeColor('muted-foreground') },
    legend: {
      position: 'bottom',
      labels: {
        boxWidth: 8, boxHeight: 8, usePointStyle: true, pointStyle: 'circle', padding: 14,
        font: { size: 11, family: sans },
        color: themeColor('muted-foreground'),
      },
    },
    tooltip: {
      backgroundColor: themeColor('card'),
      borderColor: themeColor('border'),
      borderWidth: 1,
      titleColor: themeColor('foreground'),
      bodyColor: themeColor('muted-foreground'),
      titleFont: { size: 12, family: sans, weight: '600' },
      bodyFont: { size: 11, family: mono },
      padding: 10,
      cornerRadius: 12,
      boxPadding: 4,
      usePointStyle: true,
    },
  };
}

/** `#rrggbb` or `rgb(...)` colour with an alpha — for chart fills. */
export function withAlpha(color, alpha) {
  if (color.startsWith('#') && color.length === 7) {
    return color + Math.round(alpha * 255).toString(16).padStart(2, '0');
  }
  return color.replace(/\)$/, '').replace(/\s*\/\s*[\d.]+$/, '') + ` / ${alpha})`;
}
