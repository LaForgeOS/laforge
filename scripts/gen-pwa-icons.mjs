// Run node scripts/gen-pwa-icons.mjs after replacing the six approved SVGs in
// assets/laforge. Optional --export DIR also writes standalone app icons.
import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const brand = 'assets/laforge';
const ios = 'mobile/ios/App/App/Assets.xcassets';
const android = 'mobile/android/app/src/main/res';
const read = name => fs.readFile(path.join(root, name), 'utf8');
const write = (data, ...names) => Promise.all(names.map(name => fs.writeFile(path.resolve(root, name), data)));
const exportsDir = process.argv[2] === '--export' ? path.resolve(process.argv[3]) : null;

for (const name of ['LaForge-wordmark-white.svg', 'LaForge-mark-white.svg']) {
  await write(await read(`${brand}/${name}`), `site/assets/${name}`);
}

// Only trim the master mark's 26 units of clear space. Its nested paths,
// winding rules, and proportions stay identical at every size.
const marks = {};
for (const [tone, color] of [['dark', 'black'], ['light', 'white']]) {
  const original = await read(`${brand}/LaForge-mark-${color}.svg`);
  const sizing = 'width="252" height="252" viewBox="0 0 252 252"';
  if (!original.includes(sizing)) throw new Error('Check the mark’s clear space');
  marks[tone] = original.replace(sizing, 'viewBox="26 26 200 200"').replaceAll('LaForge Current framed', 'LaForge');
  await write(marks[tone], `${brand}/laforge-mark-${tone}.svg`);
}
const favicon = marks.dark.replace('</title>', '</title><style>@media(prefers-color-scheme:dark){path{fill:#fff}}</style>');
await write(favicon, `${brand}/favicon.svg`, `${brand}/laforge-mark.svg`, 'site/assets/favicon.svg', 'site/assets/laforge-mark.svg');

function tile(width, height, glyphHeight, { background = '#0a0a0a', radius = 0, tone = 'light' } = {}) {
  const surface = background ? `<rect width="${width}" height="${height}" rx="${radius}" fill="${background}"/>` : '';
  const mark = marks[tone].replace('<svg ', `<svg x="${(width-glyphHeight)/2}" y="${(height-glyphHeight)/2}" width="${glyphHeight}" height="${glyphHeight}" `);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${surface}${mark}</svg>\n`;
}
const round = tile(1024, 1024, 620, { radius: 224 });
const square = tile(1024, 1024, 620);
await write(round, `${brand}/laforge-icon.svg`, 'app/icons/icon.svg');
await write(square, `${brand}/laforge-icon-square.svg`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  // Supersample small icons so the frame and the gap survive rasterization.
  // Chromium screenshots without omitBackground produce true RGB (iOS).
  async function png(svg, width, height, transparent, ...names) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async ({ svg, width, height }) => {
      const scale = width < 128 ? 8 : width <= 512 ? 3 : 1;
      const image = new Image();
      const source = svg.replace(/<svg([^>]*)>/, (_, attrs) =>
        `<svg${attrs.replace(/ (width|height)="[^"]*"/g, '')} width="${width*scale}" height="${height*scale}">`);
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      document.body.style.cssText = 'margin:0;overflow:hidden';
      document.body.replaceChildren(canvas);
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
    }, { svg, width, height });
    const data = await page.screenshot({ omitBackground: transparent });
    if (data[25] !== (transparent ? 6 : 2)) throw new Error(`Unexpected color type for ${names[0]}`);
    await write(data, ...names);
  }

  // Desktop, PWA, home screen, and App Store.
  await png(square, 1024, 1024, false, `${brand}/laforge-icon-1024.png`, `${ios}/AppIcon.appiconset/AppIcon-512@2x.png`);
  await png(square, 256, 256, false, 'desktop/icons/app.png');
  if (exportsDir) {
    await fs.mkdir(exportsDir, { recursive: true });
    for (const size of [256, 800, 1024]) {
      await png(square, size, size, false, path.join(exportsDir, `laforge-icon-${size}.png`));
    }
  }
  for (const size of [180, 192, 512]) {
    const name = `laforge-icon-${size}.png`;
    const apple = size === 180;
    await png(apple ? square : round, size, size, !apple,
      `${brand}/${name}`, `site/assets/${name}`, apple ? 'app/icons/apple-touch-icon.png' : `app/icons/icon-${size}.png`);
  }
  for (const [tone, color] of [['dark', 'black'], ['light', 'white']]) {
    for (const size of tone === 'dark' ? [16, 32, 64, 512] : [512]) {
      await png(marks[tone], size, size, true, `${brand}/laforge-mark-${tone}-${size}.png`);
    }
    const lockup = await read(`${brand}/LaForge-${color}.svg`);
    await png(lockup, 1352, 360, true, `${brand}/laforge-lockup-${tone}.png`, `site/assets/laforge-lockup-${tone}.png`);
  }
  // Align both vertical edges of the hexagon to whole pixels at 1x and 2x.
  const tray = tile(22, 22, 18 * 2 / Math.sqrt(3), { background: null, tone: 'dark' });
  await png(tray, 22, 22, true, 'desktop/icons/trayTemplate.png');
  await png(tray, 44, 44, true, 'desktop/icons/trayTemplate@2x.png');
  for (const [name, w, h, glyph] of [
    ['Square44x44Logo', 44, 44, 32], ['StoreLogo', 50, 50, 36], ['SmallTile', 71, 71, 47],
    ['Square150x150Logo', 150, 150, 96], ['Wide310x150Logo', 310, 150, 96], ['LargeTile', 310, 310, 192],
  ]) {
    await png(tile(w, h, glyph), w, h, false, `desktop/build/appx/${name}.png`);
  }

  // Keep the mark in Android's mask-safe area, including themed icons.
  const foreground = tile(108, 108, 52, { background: null });
  const circle = tile(1024, 1024, 620, { radius: 512 });
  const splash = (w, h, glyph) => tile(w, h, glyph, { background: '#080808' });
  for (const [density, scale, w, h] of [
    ['mdpi', 1, 480, 320], ['hdpi', 1.5, 800, 480], ['xhdpi', 2, 1280, 720],
    ['xxhdpi', 3, 1600, 960], ['xxxhdpi', 4, 1920, 1280],
  ]) {
    const prefix = `${android}/mipmap-${density}/ic_launcher`;
    await png(round, 48*scale, 48*scale, true, prefix + '.png');
    await png(circle, 48*scale, 48*scale, true, prefix + '_round.png');
    await png(foreground, 108*scale, 108*scale, true, prefix + '_foreground.png');
    await png(splash(w, h, h/5), w, h, false, `${android}/drawable-land-${density}/splash.png`);
    await png(splash(h, w, h/5), h, w, false, `${android}/drawable-port-${density}/splash.png`);
  }
  await fs.copyFile(path.join(root, android, 'drawable-land-mdpi/splash.png'), path.join(root, android, 'drawable/splash.png'));
  await png(splash(2732, 2732, 300), 2732, 2732, false,
    ...['', '-1', '-2'].map(suffix => `${ios}/Splash.imageset/splash-2732x2732${suffix}.png`));

  // Render the same outlined lockup and bundled site typeface on the social preview.
  const font = await fs.readFile(path.join(root, 'site/assets/fonts/mona-sans.woff2'), 'base64');
  const logo = await read(`${brand}/LaForge-white.svg`);
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(`<!doctype html><style>
    @font-face{font-family:Mona;src:url(data:font/woff2;base64,${font});font-weight:200 900}
    body{background:black;color:#bbb;font:400 37px Mona;text-align:center;margin:0}
    svg{display:block;width:630px;height:auto;margin:194px auto 35px}
    footer{position:absolute;bottom:50px;width:100%;color:#888;font-size:24px}
    </style>${logo}The open-source AI workspace<footer>laforgeos.com</footer>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, 'site/assets/laforge-share.png') });
} finally {
  await browser.close();
}
