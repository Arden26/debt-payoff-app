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
  bricolage: "'Bricolage Grotesque Variable', 'Inter Tight Variable', system-ui, sans-serif",
  inter: "'Inter Tight Variable', -apple-system, BlinkMacSystemFont, system-ui, sans-serif",
  system: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Inter Tight Variable', system-ui, sans-serif",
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
    id: 'tide',
    name: 'Tide',
    layout: 'tide',
    description: 'Your month as a tank of water that rises as you spend. Frosted glass over slow sea light, large titles.',
    fonts: { display: FONTS.system, sans: FONTS.system, mono: FONTS.system, hand: FONTS.system },
    shape: { radius: '1.5rem', pill: '9999px', border: '1px', displayWeight: 700, displayTracking: '-0.025em', eyebrowTracking: '0em' },
    light: {
      background: '#EAF3F4', foreground: '#0C2330', card: '#FFFFFF', muted: '#DDEAEC', mutedForeground: '#4A6470',
      border: '#D2E2E5', input: '#B7CED3', primary: '#08707A', primaryForeground: '#FFFFFF',
      destructive: '#B8301D', destructiveForeground: '#FFFFFF', gold: '#8A5600', heart: '#D4487E',
      income: '#0A7A58', expense: '#B8501A',
      hues: { sage: '#0E9AA0', fern: '#0E9A6C', gold: '#D99A1F', clay: '#E8523D', peach: '#E8743A', plum: '#6B7BE8' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(12 35 48 / 0.05)',
      shadowLg: '0 30px 70px -30px rgb(8 80 96 / 0.35)',
    },
    dark: {
      background: '#04131B', foreground: '#E8F5F6', card: '#0C222C', muted: '#12303B', mutedForeground: '#8FAAB4',
      border: '#183845', input: '#2A4E5C', primary: '#4FD8D1', primaryForeground: '#04131B',
      destructive: '#FF7A64', destructiveForeground: '#04131B', gold: '#F2B34B', heart: '#FF8FB1',
      income: '#55DFA6', expense: '#FF9A6B',
      hues: { sage: '#4FD8D1', fern: '#55DFA6', gold: '#F2B34B', clay: '#FF7A64', peach: '#FF9A6B', plum: '#9DB0FF' },
      backgroundImage: 'none',
      shadow: '0 1px 2px rgb(0 0 0 / 0.3)',
      shadowLg: '0 30px 70px -30px rgb(0 0 0 / 0.9)',
    },
  },
  {
    id: 'envelope',
    name: 'Envelope',
    layout: 'envelope',
    description: 'Your money in five bold envelopes you can open. The month said in one big sentence, bills as tickets, buttons that press down.',
    fonts: { display: FONTS.bricolage, sans: FONTS.bricolage, mono: FONTS.bricolage, hand: FONTS.bricolage },
    shape: { radius: '1.25rem', pill: '0.9rem', border: '1px', displayWeight: 800, displayTracking: '-0.03em', eyebrowTracking: '0em' },
    light: {
      background: '#ECEDEF', foreground: '#15161A', card: '#FFFFFF', muted: '#E1E2E5', mutedForeground: '#565860',
      border: '#DADBDF', input: '#BFC1C8', primary: '#15161A', primaryForeground: '#FFFFFF',
      destructive: '#C92D10', destructiveForeground: '#FFFFFF', gold: '#8A5A00', heart: '#D4487E',
      income: '#0A7A5A', expense: '#C2380F',
      hues: { sage: '#2D4BFF', fern: '#0E9D76', gold: '#FFB21E', clay: '#F4472A', peach: '#F27A3A', plum: '#A98BFF' },
      backgroundImage: 'none',
      shadow: '0 2px 0 rgb(21 22 26 / 0.06)',
      shadowLg: '0 24px 50px -24px rgb(21 22 26 / 0.45)',
    },
    dark: {
      background: '#17181C', foreground: '#F3F2EE', card: '#24252B', muted: '#2E2F36', mutedForeground: '#A4A6AE',
      border: '#34353D', input: '#4A4C56', primary: '#FFB21E', primaryForeground: '#1B1400',
      destructive: '#FF6A4A', destructiveForeground: '#1B0500', gold: '#FFB21E', heart: '#FF8FB1',
      income: '#3DD6A5', expense: '#FF8A5C',
      hues: { sage: '#8196FF', fern: '#3DD6A5', gold: '#FFB21E', clay: '#FF6A4A', peach: '#FF9A6B', plum: '#B9A2FF' },
      backgroundImage: 'none',
      shadow: '0 1px 0 rgb(255 255 255 / 0.05) inset',
      shadowLg: '0 24px 50px -24px rgb(0 0 0 / 0.9)',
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

/** Which page layout a style uses: each style has its own (aura, tide, envelope, pulse). */
export function layoutOf(id) {
  return getTheme(id).layout;
}

/** A style that no longer exists (Evening, Mint, Vault…) falls back to Aura. */
export function getTheme(id) {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME);
}
