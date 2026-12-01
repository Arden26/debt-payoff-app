/**
 * The FinanceOS mark: a small, slightly hand-stacked pile of coins (money in order) with a
 * spark. Shared by the in-app logo and scripts/build-icons.mjs so they never drift apart.
 * Drawn on a 32×32 grid; `colors` are any CSS colours (CSS variables in the app).
 */
export function markSvg({ bottom, middle, top, spark }) {
  const r = (n) => Math.round(n * 100) / 100;
  const coin = (cx, cy, fill) => {
    const rx = 9.5, ry = 3.2, h = 3.6;
    return `<path d="M${r(cx - rx)} ${cy}v${h}a${rx} ${ry} 0 0 0 ${2 * rx} 0v-${h}z" fill="${fill}"/>`
      + `<path d="M${r(cx - rx)} ${r(cy + h)}a${rx} ${ry} 0 0 0 ${2 * rx} 0" fill="none" stroke="#000" stroke-opacity=".18" stroke-width=".8"/>`
      + `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"/>`
      + `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#fff" fill-opacity=".26"/>`;
  };
  return coin(14.8, 21.6, bottom) + coin(16.6, 15.4, middle) + coin(15.4, 9.2, top)
    + `<path d="M26.2 3.4l.75 1.75 1.75.75-1.75.75-.75 1.75-.75-1.75-1.75-.75 1.75-.75z" fill="${spark}"/>`;
}

/** Fixed colours for icons outside the app (Evening palette). */
export const ICON_COLORS = { bottom: '#7F9669', middle: '#E8A87C', top: '#D9A852', spark: '#F3D9A4' };
export const ICON_BG = '#1B1815';
