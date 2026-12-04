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
  fraunces: "'Fraunces Variable', Georgia, serif",
  manrope: "'Manrope Variable', system-ui, sans-serif",
  plexMono: "'IBM Plex Mono', ui-monospace, monospace",
  caveat: "'Caveat', cursive",
  jakarta: "'Plus Jakarta Sans Variable', system-ui, sans-serif",
  instrument: "'Instrument Serif', Georgia, serif",
  interTight: "'Inter Tight Variable', system-ui, sans-serif",
  grotesk: "'Space Grotesk Variable', system-ui, sans-serif",
  spaceMono: "'Space Mono', ui-monospace, monospace",
  sora: "'Sora Variable', system-ui, sans-serif",
  spartan: "'League Spartan Variable', system-ui, sans-serif",
  poppins: "'Poppins', system-ui, sans-serif",
};

export const THEMES = [
  {
    id: 'evening',
    name: 'Evening',
    description: 'Warm and quiet. Soft serif titles, sage and peach on a warm dark.',
    fonts: { display: FONTS.fraunces, sans: FONTS.manrope, mono: FONTS.plexMono, hand: FONTS.caveat },
    shape: { radius: '1rem', pill: '9999px', border: '1px', displayWeight: 400, displayTracking: '-0.01em', eyebrowTracking: '0.14em' },
    light: {
      background: '#F6F2E9', foreground: '#2A241E', card: '#FFFDF8', muted: '#ECE6DA', mutedForeground: '#70665A',
      border: '#E2DACB', input: '#D8CFBE', primary: '#5C6E4E', primaryForeground: '#F6F2E9',
      destructive: '#AC522E', destructiveForeground: '#FFFDF8', gold: '#A0711E', heart: '#C1633C',
      income: '#4E8366', expense: '#BE7445',
      hues: { sage: '#657A55', fern: '#4E8366', gold: '#B8842A', clay: '#C1633C', peach: '#D98A5C', plum: '#8A6A8F' },
      backgroundImage: 'radial-gradient(60rem 40rem at 0% -10%, rgb(101 122 85 / 0.16), transparent 60%), radial-gradient(50rem 40rem at 110% 30%, rgb(217 138 92 / 0.10), transparent 60%)',
      shadow: '0 1px 2px rgb(42 36 30 / 0.06)',
      shadowLg: '0 20px 40px -16px rgb(42 36 30 / 0.25)',
    },
    dark: {
      background: '#1B1815', foreground: '#EFE8DB', card: '#231F1B', muted: '#2B2621', mutedForeground: '#A69C8D',
      border: '#37312A', input: '#423B33', primary: '#97AC83', primaryForeground: '#1B1815',
      destructive: '#E0875F', destructiveForeground: '#1B1815', gold: '#D9A852', heart: '#E0875F',
      income: '#86C29F', expense: '#ECAE84',
      hues: { sage: '#97AC83', fern: '#86C29F', gold: '#D9A852', clay: '#E0875F', peach: '#ECAE84', plum: '#C2A3C6' },
      backgroundImage: 'radial-gradient(60rem 40rem at 0% -10%, rgb(92 110 78 / 0.16), transparent 60%), radial-gradient(50rem 40rem at 110% 30%, rgb(193 99 60 / 0.10), transparent 60%)',
      shadow: '0 1px 2px rgb(0 0 0 / 0.3)',
      shadowLg: '0 24px 48px -16px rgb(0 0 0 / 0.6)',
    },
  },
  {
    id: 'calm',
    name: 'Calm',
    description: 'Soft mist and sea-glass. Rounded, airy, low contrast borders, nothing shouting.',
    fonts: { display: FONTS.jakarta, sans: FONTS.jakarta, mono: FONTS.plexMono, hand: FONTS.jakarta },
    shape: { radius: '1.35rem', pill: '9999px', border: '1px', displayWeight: 500, displayTracking: '-0.02em', eyebrowTracking: '0.1em' },
    light: {
      background: '#F2F6F5', foreground: '#22302C', card: '#FFFFFF', muted: '#E7EEEC', mutedForeground: '#62726D',
      border: '#DFE8E5', input: '#D3DEDA', primary: '#4F7F78', primaryForeground: '#FFFFFF',
      destructive: '#B5584A', destructiveForeground: '#FFFFFF', gold: '#9A7424', heart: '#C9746A',
      income: '#4C8A66', expense: '#C87B5F',
      hues: { sage: '#5B8C85', fern: '#5E9C76', gold: '#C9A44C', clay: '#C96F5E', peach: '#D9896B', plum: '#8E88B8' },
      backgroundImage: 'radial-gradient(70rem 45rem at 50% -20%, rgb(91 140 133 / 0.12), transparent 65%)',
      shadow: '0 2px 12px -4px rgb(34 48 44 / 0.08)',
      shadowLg: '0 24px 48px -20px rgb(34 48 44 / 0.2)',
    },
    dark: {
      background: '#161D1C', foreground: '#E2ECE9', card: '#1D2624', muted: '#24302D', mutedForeground: '#93A6A1',
      border: '#2C3936', input: '#36443F', primary: '#8CC0B7', primaryForeground: '#161D1C',
      destructive: '#E59A8B', destructiveForeground: '#161D1C', gold: '#D9BC72', heart: '#E89A90',
      income: '#8BC9A2', expense: '#E8A88E',
      hues: { sage: '#8CC0B7', fern: '#8BC9A2', gold: '#D9BC72', clay: '#E59A8B', peach: '#E8A88E', plum: '#B3ADDB' },
      backgroundImage: 'radial-gradient(70rem 45rem at 50% -20%, rgb(140 192 183 / 0.08), transparent 65%)',
      shadow: '0 2px 12px -4px rgb(0 0 0 / 0.35)',
      shadowLg: '0 24px 48px -20px rgb(0 0 0 / 0.6)',
    },
  },
  {
    id: 'ledger',
    name: 'Ledger',
    description: 'Editorial print. Big serif headlines, ink on newsprint, hairline rules, one red accent.',
    fonts: { display: FONTS.instrument, sans: FONTS.interTight, mono: FONTS.plexMono, hand: FONTS.instrument },
    shape: { radius: '0.3rem', pill: '9999px', border: '1px', displayWeight: 400, displayTracking: '-0.02em', eyebrowTracking: '0.2em' },
    light: {
      background: '#F3F0E8', foreground: '#141210', card: '#FBF9F4', muted: '#E8E3D7', mutedForeground: '#5F5A52',
      border: '#CFC8B8', input: '#BDB5A3', primary: '#141210', primaryForeground: '#F3F0E8',
      destructive: '#C23A22', destructiveForeground: '#FBF9F4', gold: '#9A6A12', heart: '#D8432A',
      income: '#2F6B4F', expense: '#C23A22',
      hues: { sage: '#3C4A44', fern: '#2F6B4F', gold: '#B7791F', clay: '#D8432A', peach: '#C9603E', plum: '#6B4E71' },
      backgroundImage: 'none',
      shadow: 'none',
      shadowLg: '0 18px 40px -18px rgb(20 18 16 / 0.35)',
    },
    dark: {
      background: '#121110', foreground: '#EDE8DD', card: '#1A1917', muted: '#24221F', mutedForeground: '#A39C90',
      border: '#3A3631', input: '#4A453E', primary: '#EDE8DD', primaryForeground: '#121110',
      destructive: '#FF6B4F', destructiveForeground: '#121110', gold: '#E2B254', heart: '#FF6B4F',
      income: '#7CC4A0', expense: '#FF8566',
      hues: { sage: '#B9C4BE', fern: '#7CC4A0', gold: '#E2B254', clay: '#FF6B4F', peach: '#FF8566', plum: '#C7A6CE' },
      backgroundImage: 'none',
      shadow: 'none',
      shadowLg: '0 18px 40px -18px rgb(0 0 0 / 0.7)',
    },
  },
  {
    id: 'block',
    name: 'Block',
    description: 'Neo-brutalist. Thick outlines, hard shadows, square corners and loud colour.',
    fonts: { display: FONTS.grotesk, sans: FONTS.grotesk, mono: FONTS.spaceMono, hand: FONTS.spaceMono },
    shape: { radius: '0rem', pill: '0rem', border: '2px', displayWeight: 700, displayTracking: '-0.035em', eyebrowTracking: '0.08em' },
    light: {
      background: '#FFF8E7', foreground: '#0E0E0E', card: '#FFFFFF', muted: '#F2ECDC', mutedForeground: '#4A463E',
      border: '#0E0E0E', input: '#0E0E0E', primary: '#FFD23F', primaryForeground: '#0E0E0E',
      destructive: '#E5484D', destructiveForeground: '#0E0E0E', gold: '#B36B00', heart: '#FF4F79',
      income: '#16834F', expense: '#D93F2E',
      hues: { sage: '#3A86FF', fern: '#2BB673', gold: '#FFB703', clay: '#FF5D5D', peach: '#FF8C42', plum: '#9B5DE5' },
      backgroundImage: 'none',
      shadow: '4px 4px 0 0 #0E0E0E',
      shadowLg: '8px 8px 0 0 #0E0E0E',
    },
    dark: {
      background: '#111111', foreground: '#F7F3E8', card: '#1B1B1B', muted: '#262626', mutedForeground: '#BDB8AC',
      border: '#F7F3E8', input: '#F7F3E8', primary: '#FFD23F', primaryForeground: '#0E0E0E',
      destructive: '#FF6B6B', destructiveForeground: '#0E0E0E', gold: '#FFC23D', heart: '#FF7A9C',
      income: '#4ADE94', expense: '#FF8A6B',
      hues: { sage: '#6FA8FF', fern: '#4ADE94', gold: '#FFC23D', clay: '#FF6B6B', peach: '#FFA266', plum: '#B68CF0' },
      backgroundImage: 'none',
      shadow: '4px 4px 0 0 #F7F3E8',
      shadowLg: '8px 8px 0 0 #F7F3E8',
    },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Night glass. Frosted cards floating over drifting violet and aqua light.',
    fonts: { display: FONTS.sora, sans: FONTS.sora, mono: FONTS.plexMono, hand: FONTS.sora },
    shape: { radius: '1.1rem', pill: '9999px', border: '1px', displayWeight: 600, displayTracking: '-0.03em', eyebrowTracking: '0.14em' },
    light: {
      background: '#F3F1FF', foreground: '#1B1840', card: '#FFFFFF', muted: '#E9E6FB', mutedForeground: '#5E5A86',
      border: '#DEDAF7', input: '#CFCAF0', primary: '#5B4BDB', primaryForeground: '#FFFFFF',
      destructive: '#C2366F', destructiveForeground: '#FFFFFF', gold: '#946100', heart: '#E0457F',
      income: '#0B8A73', expense: '#C93C77',
      hues: { sage: '#6C5CE7', fern: '#0F9D84', gold: '#C68A1D', clay: '#E04F4F', peach: '#D6457F', plum: '#9B6BDF' },
      backgroundImage: 'radial-gradient(50rem 35rem at 10% -5%, rgb(108 92 231 / 0.22), transparent 60%), radial-gradient(45rem 35rem at 100% 20%, rgb(15 157 132 / 0.16), transparent 60%), radial-gradient(40rem 30rem at 40% 110%, rgb(214 69 127 / 0.14), transparent 60%)',
      shadow: '0 8px 30px -12px rgb(91 75 219 / 0.25)',
      shadowLg: '0 30px 60px -20px rgb(91 75 219 / 0.4)',
    },
    dark: {
      background: '#0A0A14', foreground: '#ECEBFF', card: '#14142A', muted: '#1C1C36', mutedForeground: '#A3A1C8',
      border: '#2A2A4A', input: '#36365A', primary: '#9D8FFF', primaryForeground: '#0A0A14',
      destructive: '#FF7A9C', destructiveForeground: '#0A0A14', gold: '#FFCB66', heart: '#FF7AB6',
      income: '#4FE3C1', expense: '#FF8FC0',
      hues: { sage: '#9D8FFF', fern: '#4FE3C1', gold: '#FFCB66', clay: '#FF7A7A', peach: '#FF8FC0', plum: '#C29BFF' },
      backgroundImage: 'radial-gradient(50rem 35rem at 10% -5%, rgb(108 92 231 / 0.35), transparent 60%), radial-gradient(45rem 35rem at 100% 20%, rgb(79 227 193 / 0.18), transparent 60%), radial-gradient(40rem 30rem at 40% 110%, rgb(255 122 182 / 0.16), transparent 60%)',
      shadow: '0 8px 30px -12px rgb(0 0 0 / 0.7)',
      shadowLg: '0 30px 60px -20px rgb(0 0 0 / 0.8)',
    },
  },
  {
    id: 'mint',
    name: 'Mint',
    description: 'Fresh and friendly. Mint green, pale honeydew and deep teal, with soft round cards.',
    fonts: { display: FONTS.spartan, sans: FONTS.poppins, mono: FONTS.poppins, hand: FONTS.spartan },
    shape: { radius: '1.6rem', pill: '9999px', border: '1px', displayWeight: 600, displayTracking: '-0.015em', eyebrowTracking: '0.06em' },
    light: {
      background: '#F1FFF3', foreground: '#052224', card: '#FFFFFF', muted: '#DFF7E2', mutedForeground: '#47615E',
      border: '#D2EDD7', input: '#BFE3C7', primary: '#00D09E', primaryForeground: '#052224',
      destructive: '#D23A4E', destructiveForeground: '#FFFFFF', gold: '#996A00', heart: '#E0557C',
      income: '#00916E', expense: '#0068FF',
      hues: { sage: '#00B88C', fern: '#00A67E', gold: '#E5A72E', clay: '#E9555A', peach: '#3299FF', plum: '#7A6CF0' },
      backgroundImage: 'linear-gradient(180deg, rgb(0 208 158 / 0.30) 0, rgb(0 208 158 / 0.12) 16rem, transparent 30rem)',
      shadow: '0 2px 10px -4px rgb(5 34 36 / 0.10)',
      shadowLg: '0 24px 48px -20px rgb(5 34 36 / 0.25)',
    },
    dark: {
      background: '#031314', foreground: '#F1FFF3', card: '#0B2B2C', muted: '#0E3E3E', mutedForeground: '#9DC6BD',
      border: '#174A48', input: '#1F5B57', primary: '#00D09E', primaryForeground: '#031314',
      destructive: '#FF7A85', destructiveForeground: '#031314', gold: '#F5C451', heart: '#FF8FAB',
      income: '#00D09E', expense: '#6DB6FE',
      hues: { sage: '#00D09E', fern: '#3FDDB3', gold: '#F5C451', clay: '#FF7A85', peach: '#6DB6FE', plum: '#A99CFF' },
      backgroundImage: 'radial-gradient(90rem 26rem at 50% -8rem, rgb(0 208 158 / 0.20), transparent 70%)',
      shadow: '0 2px 10px -4px rgb(0 0 0 / 0.5)',
      shadowLg: '0 24px 48px -20px rgb(0 0 0 / 0.7)',
    },
  },
];

export const DEFAULT_THEME = 'evening';

export function getTheme(id) {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
