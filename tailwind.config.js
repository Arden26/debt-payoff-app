/** @type {import('tailwindcss').Config} */

// Theme-aware scale: each step reads a CSS variable that flips between Paper and Evening.
const scale = (name) => Object.fromEntries(
  [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => [
    s, `rgb(var(--${name}-${Math.min(s, 900)}) / <alpha-value>)`,
  ])
);

// Tailwind's stock palette names, re-pointed so every existing class follows the theme.
// Each colour has one job — see src/index.css.
const sage = scale('sage'), fern = scale('fern'), gold = scale('gold');
const clay = scale('clay'), peach = scale('peach'), plum = scale('plum'), stone = scale('stone');
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      screens: {
        // Precise pointer that can hover (mouse/trackpad). Touch-only iPads and phones don't match.
        'can-hover': { raw: '(hover: hover) and (pointer: fine)' },
      },
      colors: {
        sage, fern, gold, clay, peach, plum, stone,
        blue: sage, indigo: sage, sky: sage, cyan: sage,
        emerald: fern, green: fern, teal: fern, lime: fern,
        amber: gold, yellow: gold, orange: gold,
        red: clay, rose: peach, pink: peach,
        violet: plum, purple: plum,
        slate: stone, gray: stone, zinc: stone, neutral: stone,
        white: 'rgb(var(--white) / <alpha-value>)',
        heart: 'rgb(var(--heart) / <alpha-value>)',
        income: 'rgb(var(--income) / <alpha-value>)',
        expense: 'rgb(var(--expense) / <alpha-value>)',
        attention: 'rgb(var(--gold) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',
        primary: {
          DEFAULT: 'rgb(var(--primary) / <alpha-value>)',
          foreground: 'rgb(var(--primary-foreground) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'rgb(var(--secondary) / <alpha-value>)',
          foreground: 'rgb(var(--secondary-foreground) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'rgb(var(--destructive) / <alpha-value>)',
          foreground: 'rgb(var(--destructive-foreground) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'rgb(var(--muted) / <alpha-value>)',
          foreground: 'rgb(var(--muted-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          foreground: 'rgb(var(--accent-foreground) / <alpha-value>)',
        },
        card: {
          DEFAULT: 'rgb(var(--card) / <alpha-value>)',
          foreground: 'rgb(var(--card-foreground) / <alpha-value>)',
        },
      },
      // Corner radius, border weight and shadows come from the active style (see src/themes).
      borderRadius: {
        sm: 'calc(var(--radius) * 0.35)',
        DEFAULT: 'calc(var(--radius) * 0.5)',
        md: 'calc(var(--radius) * 0.6)',
        lg: 'calc(var(--radius) * 0.75)',
        xl: 'var(--radius)',
        '2xl': 'calc(var(--radius) * 1.25)',
        '3xl': 'calc(var(--radius) * 1.6)',
        full: 'var(--pill)',
      },
      borderWidth: {
        DEFAULT: 'var(--bw)',
      },
      boxShadow: {
        sm: 'var(--shadow)',
        DEFAULT: 'var(--shadow)',
        md: 'var(--shadow)',
        lg: 'var(--shadow-lg)',
        xl: 'var(--shadow-lg)',
        '2xl': 'var(--shadow-lg)',
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        display: ['var(--font-display)'],
        mono: ['var(--font-mono)'],
        hand: ['var(--font-hand)'],
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        'slide-in-from-bottom': {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        'slide-out-to-bottom': {
          from: { transform: 'translateY(0)' },
          to: { transform: 'translateY(100%)' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-out': {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'slide-in-from-bottom': 'slide-in-from-bottom 0.3s cubic-bezier(0.32, 0.72, 0, 1)',
        'slide-out-to-bottom': 'slide-out-to-bottom 0.3s cubic-bezier(0.32, 0.72, 0, 1)',
        'fade-in': 'fade-in 0.2s ease-out',
        'fade-out': 'fade-out 0.2s ease-out',
      },
    },
  },
  plugins: [],
};
