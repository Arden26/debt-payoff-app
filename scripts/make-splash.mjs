// Draws the launch screens an iPhone shows while the home-screen app starts (public/splash) and
// writes their <link> tags into index.html. Without them iOS opens on a blank screen.
// Run again after changing the icon or adding a screen size: node scripts/make-splash.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

// [width, height, pixel ratio] in points, portrait.
const SCREENS = [
  [440, 956, 3], [430, 932, 3], [428, 926, 3], [420, 912, 3], [414, 896, 3], [414, 896, 2],
  [402, 874, 3], [393, 852, 3], [390, 844, 3], [375, 812, 3], [375, 667, 2],
];
const BG = '#0D0B1E'; // the manifest's background_color

const icon = `data:image/svg+xml;base64,${readFileSync('public/favicon.svg').toString('base64')}`;
mkdirSync('public/splash', { recursive: true });
const browser = await chromium.launch();
const tags = [];
for (const [w, h, r] of SCREENS) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: r });
  await page.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:${BG}"><img src="${icon}" width="96" height="96"></body>`);
  const file = `splash/${w * r}x${h * r}.png`;
  await page.screenshot({ path: `public/${file}` });
  tags.push(`    <link rel="apple-touch-startup-image" href="/${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)" />`);
  await page.close();
}
await browser.close();

const html = readFileSync('index.html', 'utf8');
writeFileSync('index.html', html.replace(/(<!-- splash -->\n)[\s\S]*?( *<!-- \/splash -->)/, `$1${tags.join('\n')}\n$2`));
