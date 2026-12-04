/**
 * Regenerates public/favicon.svg and the PNG app icons from src/brand/mark.js.
 * Run: npm run icons
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { markSvg, ICON_GRID } from '../src/brand/mark.js';

const svg = (opts, size) => `<svg xmlns="http://www.w3.org/2000/svg"${size ? ` width="${size}" height="${size}"` : ''} viewBox="0 0 ${ICON_GRID} ${ICON_GRID}">${markSvg(opts)}</svg>`;

const out = new URL('../public/', import.meta.url);
fs.writeFileSync(new URL('favicon.svg', out), svg({ rx: 230 }) + '\n');

const pngs = [
  ['icon-192.png', 192, { rx: 230 }],
  ['icon-512.png', 512, { rx: 230 }],
  ['apple-touch-icon.png', 180, { rx: 0, edge: false }], // iOS rounds the corners itself
  ['icon-maskable-512.png', 512, { rx: 0, edge: false, scale: 0.86 }], // the launcher crops it; keep to the safe zone
];
for (const [name, size, opts] of pngs) {
  await sharp(Buffer.from(svg(opts, size)), { density: 72 }).resize(size, size).png({ compressionLevel: 9 }).toFile(fileURLToPath(new URL(name, out)));
  console.log('wrote', name);
}
