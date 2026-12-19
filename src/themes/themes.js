/**
 * App styles. Each one is a complete design: colours for light and dark, fonts, corner radius,
 * border weight, shadows and background. `npm run themes` turns this file into
 * src/styles/themes.css (CSS variables), so switching style never needs the network.
 *
 * Colour roles are the same in every style (see src/index.css):
 *   primary — buttons, selection     income — money in      expense — money out
 *   gold    — needs your attention   clay   — over / overdue heart  — milestones
 * Hue scales (sage, fern, gold, clay, peach, plum) back Tailwind's palette names and are
 * generated from these base colours; neutrals are generated from background + foreground.
 */

const FONTS = {
  sora: "'Sora Variable', system-ui, sans-serif",
  inter: "'Inter Tight Variable', -apple-system, BlinkMacSystemFont, system-ui, sans-serif",
};

export const THEMES = [
  {
    id: 'aura',
    name: 'Aura',
    layout: 'aura',
    description: 'One number per screen, lit by a slow glow that shows how your money is doing. Your month as a line of days.',
    fonts: { display: FONTS.sora, sans: FONTS.sora, mono: FONTS.sora, hand: FONTS.sora },
    shape: { radius: '1.5rem', pill: '9999px', border: '1px', displayWeight: 400, displayTracking: '-0.03em', eyebrowTracking: '0em' },
    light: {
      background: '#F5F3FA', foreground: '#1B1533', card: '#FFFFFF', muted: '#ECE8F6', mutedForeground: '#5F577D',
      border: '#E4DFF1', input: '#CFC8E4', primary: '#5B45E0', primaryForeground: '#FFFFFF',
      destructive: '#C92359', destructiveForeground: '#FFFFFF', gold: '#8F5A00', heart: '#D4487E',
      income: '#0A7F5D', expense: '#B8501A',
      hues: { sage: '#5B45E0', fern: '#0E9A72', gold: '#D99A1F', clay: '#D42A62', peach: '#E8743A', plum: '#8D5BE8' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(27 21 51 / 0.05)',
      shadowLg: '0 30px 70px -30px rgb(60 40 160 / 0.35)',
    },
    dark: {
      background: '#0D0B1E', foreground: '#EFEBFA', card: '#16132B', muted: '#211D3D', mutedForeground: '#A49DC2',
      border: '#2A2548', input: '#3A3465', primary: '#A99BFF', primaryForeground: '#0D0B1E',
      destructive: '#FF6F97', destructiveForeground: '#0D0B1E', gold: '#FFC062', heart: '#FF8FB1',
      income: '#57EDBC', expense: '#FF9A6B',
      hues: { sage: '#A99BFF', fern: '#57EDBC', gold: '#FFC062', clay: '#FF6F97', peach: '#FF9A6B', plum: '#C9A6FF' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(0 0 0 / 0.3)',
      shadowLg: '0 30px 70px -30px rgb(0 0 0 / 0.9)',
    },
  },
  {
    id: 'pulse',
    name: 'Pulse',
    layout: 'pulse',
    description: 'One big balance that rolls into place and numbers that tick live. Soft light, clean white cards, charts you can scrub, in Aura’s colours.',
    fonts: { display: FONTS.inter, sans: FONTS.inter, mono: FONTS.inter, hand: FONTS.inter },
    shape: { radius: '1.75rem', pill: '9999px', border: '1px', displayWeight: 600, displayTracking: '-0.04em', eyebrowTracking: '0em' },
    light: {
      background: '#F6F5FB', foreground: '#17132E', card: '#FFFFFF', muted: '#EEECF6', mutedForeground: '#5F5A78',
      border: '#E7E4F2', input: '#D2CDE6', primary: '#5B45E0', primaryForeground: '#FFFFFF',
      destructive: '#C92359', destructiveForeground: '#FFFFFF', gold: '#8F5A00', heart: '#D4487E',
      income: '#0A7F5D', expense: '#B8501A',
      hues: { sage: '#5B45E0', fern: '#0E9A72', gold: '#D99A1F', clay: '#D42A62', peach: '#E8743A', plum: '#8D5BE8' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(23 19 46 / 0.04)',
      shadowLg: '0 24px 60px -28px rgb(60 40 160 / 0.28)',
    },
    dark: {
      background: '#0B0A18', foreground: '#F1EEFB', card: '#15132A', muted: '#1F1C38', mutedForeground: '#A6A0C4',
      border: '#26223F', input: '#3A3465', primary: '#A99BFF', primaryForeground: '#0B0A18',
      destructive: '#FF6F97', destructiveForeground: '#0B0A18', gold: '#FFC062', heart: '#FF8FB1',
      income: '#57EDBC', expense: '#FF9A6B',
      hues: { sage: '#A99BFF', fern: '#57EDBC', gold: '#FFC062', clay: '#FF6F97', peach: '#FF9A6B', plum: '#C9A6FF' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(0 0 0 / 0.3)',
      shadowLg: '0 30px 70px -30px rgb(0 0 0 / 0.9)',
    },
  },
];

export const DEFAULT_THEME = 'aura';

/** Which page layout a style uses: each style has its own (aura, pulse). */
export function layoutOf(id) {
  return getTheme(id).layout;
}

/** A style that no longer exists (Evening, Mint, Vault…) falls back to Aura. */
export function getTheme(id) {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME);
}
