/**
 * The FinanceOS mark, "Rise": one smooth line that dips and then climbs, ending in a bright
 * orb, on a deep indigo tile (the Aura palette). Shared by the in-app logo and
 * scripts/build-icons.mjs so they never drift apart. Drawn on a 1024×1024 grid.
 *
 * It is an app icon, so its colours are fixed: it looks the same in every style and mode.
 */
export const ICON_BG = '#0D0B1E';
export const ICON_GRID = 1024;

// The line: a dip, then a climb to the orb. Nudged so line and orb sit centred on the tile.
const LINE = 'M228 600C320 600 360 690 450 660S600 470 790 330';
const OX = 790, OY = 330;
const NUDGE = 'translate(-13 29)';

/**
 * The whole icon as SVG markup (without the outer <svg>).
 * - id: prefix for gradient and filter ids; make it unique when several marks share a page.
 * - rx: corner radius of the tile (0 for a full square; iOS and maskable icons round it themselves).
 * - scale: how much of the tile the line fills (maskable icons keep to the 80% safe zone).
 * - edge: the fine light rim that follows the rounded corners.
 */
export function markSvg({ id = 'fm', rx = 230, scale = 1, edge = true } = {}) {
  const u = (name) => `url(#${id}-${name})`;
  const line = (width) => `<path d="${LINE}" fill="none" stroke="${u('line')}" stroke-width="${width}" stroke-linecap="round"/>`;
  return `<defs>`
    + `<radialGradient id="${id}-bg" cx="50%" cy="18%" r="95%"><stop offset="0" stop-color="#2A2163"/><stop offset=".55" stop-color="#140F33"/><stop offset="1" stop-color="#08061A"/></radialGradient>`
    + `<linearGradient id="${id}-sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>`
    + `<linearGradient id="${id}-line" gradientUnits="userSpaceOnUse" x1="228" y1="690" x2="790" y2="330"><stop offset="0" stop-color="#7B6BFF"/><stop offset=".55" stop-color="#38C8FF"/><stop offset="1" stop-color="#3EE6B5"/></linearGradient>`
    + `<radialGradient id="${id}-orb" cx="40%" cy="35%" r="65%"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#C9FFF0"/><stop offset="1" stop-color="#3EE6B5"/></radialGradient>`
    + `<filter id="${id}-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="46"/></filter>`
    + `<filter id="${id}-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter>`
    + `<clipPath id="${id}-clip"><rect width="1024" height="1024" rx="${rx}"/></clipPath>`
    + `</defs>`
    + `<g clip-path="${u('clip')}">`
    + `<rect width="1024" height="1024" fill="${u('bg')}"/>`
    + `<g transform="translate(512 512) scale(${scale}) translate(-512 -512) ${NUDGE}">`
    + `<g filter="${u('glow')}" opacity=".75">${line(130)}<circle cx="${OX}" cy="${OY}" r="120" fill="#3EE6B5"/></g>`
    + line(84)
    + `<circle cx="${OX}" cy="${OY}" r="120" fill="#3EE6B5" opacity=".55" filter="${u('soft')}"/>`
    + `<circle cx="${OX}" cy="${OY}" r="74" fill="${u('orb')}"/>`
    + `</g>`
    + `<rect width="1024" height="1024" fill="${u('sheen')}"/>`
    + (edge ? `<rect x="3" y="3" width="1018" height="1018" rx="${Math.max(0, rx - 3)}" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="6"/>` : '')
    + `</g>`;
}
