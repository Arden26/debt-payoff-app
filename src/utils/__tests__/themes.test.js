import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { THEMES, DEFAULT_THEME, getTheme } from '../../themes/themes.js';
import { REQUIRED_TOKENS, HUES, contrast, allThemesCss, modeVars } from '../../themes/buildCss.js';

const MODES = ['light', 'dark'];

describe('themes', () => {
  it('have unique ids and the default exists', () => {
    const ids = THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(getTheme(DEFAULT_THEME).id).toBe(DEFAULT_THEME);
    expect(getTheme('nope').id).toBe(THEMES[0].id);
  });

  it('index.html knows every theme id (it applies the saved one before first paint)', () => {
    const html = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');
    for (const t of THEMES) expect(html).toContain(`'${t.id}'`);
  });

  it('index.html knows which styles have their own layout', () => {
    const html = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');
    const listed = html.match(/\[('[a-z]+'(?:, '[a-z]+')*)\]\.indexOf\(style\) !== -1 \? style/)[1].replace(/'/g, '').split(', ');
    expect(listed.sort()).toEqual(THEMES.filter((t) => t.layout && t.layout !== 'classic').map((t) => t.id).sort());
  });

  for (const theme of THEMES) {
    describe(theme.name, () => {
      it('defines every font, shape value, colour and hue for both modes', () => {
        for (const k of ['display', 'sans', 'mono', 'hand']) expect(theme.fonts[k]).toBeTruthy();
        for (const k of ['radius', 'pill', 'border', 'displayWeight', 'displayTracking', 'eyebrowTracking']) {
          expect(theme.shape[k]).not.toBeUndefined();
        }
        for (const mode of MODES) {
          for (const token of REQUIRED_TOKENS) expect(theme[mode][token], `${mode}.${token}`).toMatch(/^#[0-9a-f]{6}$/i);
          for (const hue of HUES) expect(theme[mode].hues[hue], `${mode}.hues.${hue}`).toMatch(/^#[0-9a-f]{6}$/i);
        }
      });

      for (const mode of MODES) {
        it(`is readable in ${mode} mode (WCAG contrast)`, () => {
          const m = theme[mode];
          // Body text: AA for normal text, comfortably.
          expect(contrast(m.foreground, m.background)).toBeGreaterThanOrEqual(7);
          expect(contrast(m.foreground, m.card)).toBeGreaterThanOrEqual(7);
          // Secondary text and button labels: AA normal text.
          expect(contrast(m.mutedForeground, m.card)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(m.primaryForeground, m.primary)).toBeGreaterThanOrEqual(4.5);
          // Amounts, badges and "needs you" labels: AA large/UI (3:1).
          for (const k of ['income', 'expense', 'gold', 'destructive']) {
            expect(contrast(m[k], m.card), `${k} on card`).toBeGreaterThanOrEqual(3);
          }
        });
      }

      it('emits a complete variable set for both modes', () => {
        for (const mode of MODES) {
          const names = modeVars(theme, mode).map(([k]) => k);
          expect(names).toContain('--background');
          expect(names).toContain('--sage-500');
          expect(names).toContain('--stone-900');
          expect(new Set(names).size).toBe(names.length);
        }
      });
    });
  }

  it('the committed themes.css is up to date (run `npm run themes`)', () => {
    const css = readFileSync(resolve(__dirname, '../../styles/themes.css'), 'utf8');
    expect(css).toBe(allThemesCss(THEMES));
  });
});
