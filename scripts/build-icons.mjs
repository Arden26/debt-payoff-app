/**
 * Regenerates public/favicon.svg and the PNG app icons from src/brand/mark.js.
 * Run: npm run icons
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { markSvg, ICON_COLORS, ICON_BG } from '../src/brand/mark.js';

const inner = markSvg(ICON_COLORS);
// scale: how much of the tile the mark fills. Maskable icons keep to the 80% safe zone.
const tile = ({ size, rx = 0, scale = 0.78 }) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">`
  + `<rect width="32" height="32" rx="${rx}" fill="${ICON_BG}"/>`
  + `<g transform="translate(16 16.4) scale(${scale}) translate(-16 -16)">${inner}</g></svg>`;

const out = new URL('../public/', import.meta.url);
fs.writeFileSync(new URL('favicon.svg', out), tile({ size: 32, rx: 7.5 }).replace(/ width="32" height="32"/, '') + '\n');

const pngs = [
  ['icon-192.png', { size: 192, rx: 7 }],
  ['icon-512.png', { size: 512, rx: 7 }],
  ['apple-touch-icon.png', { size: 180 }], // iOS rounds the corners itself
  ['icon-maskable-512.png', { size: 512, scale: 0.62 }],
];
for (const [name, opts] of pngs) {
  await sharp(Buffer.from(tile(opts))).png({ compressionLevel: 9 }).toFile(fileURLToPath(new URL(name, out)));
  console.log('wrote', name);
}
