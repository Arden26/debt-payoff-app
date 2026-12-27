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

// The iPhone app (ios/): Apple wants 1024x1024 with no transparency, and a launch image.
const assets = new URL('../ios/App/App/Assets.xcassets/', import.meta.url);
const BG = '#0D0B1E'; // same as the home-screen app's launch screens (make-splash.mjs)
await sharp(Buffer.from(svg({ rx: 0, edge: false }, 1024))).flatten({ background: BG }).removeAlpha().png({ compressionLevel: 9 })
  .toFile(fileURLToPath(new URL('AppIcon.appiconset/AppIcon-512@2x.png', assets)));
const mark = await sharp(Buffer.from(svg({ rx: 230 }, 280))).png().toBuffer();
for (const n of ['', '-1', '-2']) {
  await sharp({ create: { width: 2732, height: 2732, channels: 3, background: BG } }).composite([{ input: mark }]).removeAlpha().png({ compressionLevel: 9 })
    .toFile(fileURLToPath(new URL(`Splash.imageset/splash-2732x2732${n}.png`, assets)));
}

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
