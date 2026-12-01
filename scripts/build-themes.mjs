// Regenerates src/styles/themes.css from src/themes/themes.js.  Run: npm run themes
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '../src/themes/themes.js';
import { allThemesCss } from '../src/themes/buildCss.js';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../src/styles/themes.css');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, allThemesCss(THEMES));
console.log(`Wrote ${THEMES.length} themes to ${out}`);
