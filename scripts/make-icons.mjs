// Builds the application icon: a cargo container cut into layers. Not part of
// the build: the results are committed. Run it after changing the design:
//
//   node scripts/make-icons.mjs
//
// Needs Playwright with Chromium to rasterise the SVGs (see the docs
// screenshots script). The colours are the Primer palette, the same hues as
// the instruction chips in the layers timeline.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url).pathname;

// [roof, door end, long side, line] per layer.
const BLUE = ['#79c0ff', '#388bfd', '#1f6feb', '#0d419d'];
const GREEN = ['#7ee787', '#3fb950', '#238636', '#0f5323'];
const PURPLE = ['#d2a8ff', '#a371f7', '#8957e5', '#5a32a3'];

// An isometric container, seen from near its doors, in `n` slabs with a gap
// between them. `detail` adds the corrugation, corner castings and door bars,
// which only read at large sizes.
function container({ detail, bg = 'squircle', size = 64, pad = 4, gap = 0.16 }) {
  const colors = [BLUE, GREEN, PURPLE];
  const n = colors.length;
  const [Wd, Ln, H] = [1.0, 2.4, 1.06];
  const phi = (28 * Math.PI) / 180;
  const [cp, sp] = [Math.cos(phi), Math.sin(phi)];
  const h = (H - gap * (n - 1)) / n;
  const project = (a, b, z) => [a * cp - b * sp, (a * sp + b * cp) * 0.5 - z * 0.866];
  const corners = [0, Wd].flatMap((a) => [0, Ln].flatMap((b) => [0, H].map((z) => project(a, b, z))));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const [minx, maxx, miny, maxy] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min((size - 2 * pad) / (maxx - minx), (size - 2 * pad) / (maxy - miny));
  const [ox, oy] = [size / 2 - ((minx + maxx) / 2) * s, size / 2 - ((miny + maxy) / 2) * s];
  const P = (a, b, z) => { const [x, y] = project(a, b, z); return [ox + x * s, oy + y * s]; };
  const f = (v) => v.toFixed(2);
  const poly = (pts, fill, extra = '') => `<path d="M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z" fill="${fill}"${extra}/>`;
  const line = (p, q, stroke, w, op = 1) => `<path d="M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}" stroke="${stroke}" stroke-width="${w}" stroke-opacity="${op}" stroke-linecap="round"/>`;

  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`];
  if (bg) out.push(`<rect width="${size}" height="${size}"${bg === 'squircle' ? ' rx="14"' : ''} fill="#1f2328"/>`);
  const cw = 0.17;
  const cast = '#0d1117';
  for (let k = 0; k < n; k++) {
    const [top, left, right, dark] = colors[k];
    const z0 = k * (h + gap);
    const z1 = z0 + h;
    out.push(poly([P(Wd, 0, z0), P(Wd, Ln, z0), P(Wd, Ln, z1), P(Wd, 0, z1)], right));
    out.push(poly([P(0, Ln, z0), P(Wd, Ln, z0), P(Wd, Ln, z1), P(0, Ln, z1)], left));
    out.push(poly([P(0, 0, z1), P(Wd, 0, z1), P(Wd, Ln, z1), P(0, Ln, z1)], top));
    if (!detail) { out.push(line(P(Wd, Ln, z0), P(Wd, Ln, z1), '#ffffff', 0.8, 0.3)); continue; }
    for (let i = 1; i < 10; i++) {
      const b = cw + ((Ln - 2 * cw) * i) / 10;
      out.push(line(P(Wd, b, z0 + h * 0.14), P(Wd, b, z1 - h * 0.14), dark, 0.75, 0.5));
    }
    if (k === n - 1) for (let i = 1; i < 8; i++) out.push(line(P(0.12, (Ln * i) / 8, z1), P(Wd - 0.12, (Ln * i) / 8, z1), dark, 0.6, 0.18));
    for (const at of [0.3, 0.7]) out.push(line(P(Wd * at, Ln, z0 + h * 0.12), P(Wd * at, Ln, z1 - h * 0.12), dark, 1.0, 0.65));
    out.push(line(P(Wd * 0.5, Ln, z0), P(Wd * 0.5, Ln, z1), dark, 0.7, 0.45));
    const ch = Math.min(0.1, h * 0.36);
    for (const zc of [z0, z1 - ch]) {
      const shade = (pts) => out.push(poly(pts, cast, ' fill-opacity="0.55"'));
      shade([P(Wd, Ln - cw, zc), P(Wd, Ln, zc), P(Wd, Ln, zc + ch), P(Wd, Ln - cw, zc + ch)]);
      shade([P(Wd - cw, Ln, zc), P(Wd, Ln, zc), P(Wd, Ln, zc + ch), P(Wd - cw, Ln, zc + ch)]);
      shade([P(Wd, 0, zc), P(Wd, cw, zc), P(Wd, cw, zc + ch), P(Wd, 0, zc + ch)]);
      shade([P(0, Ln, zc), P(cw, Ln, zc), P(cw, Ln, zc + ch), P(0, Ln, zc + ch)]);
    }
    if (k === n - 1) {
      for (const [a0, b0] of [[0, 0], [Wd - cw, 0], [0, Ln - cw], [Wd - cw, Ln - cw]]) {
        out.push(poly([P(a0, b0, z1), P(a0 + cw, b0, z1), P(a0 + cw, b0 + cw, z1), P(a0, b0 + cw, z1)], cast, ' fill-opacity="0.45"'));
      }
    }
    out.push(line(P(Wd, Ln, z0), P(Wd, Ln, z1), '#ffffff', 0.8, 0.3));
  }
  out.push('</svg>');
  return out.join('');
}

const simple = container({ detail: false, gap: 0.2, pad: 3 });
const full = container({ detail: true });
// Operating systems draw their own mask over an app icon, so these are square and full bleed.
const square = container({ detail: true, bg: 'square', pad: 9 });
const maskable = container({ detail: true, bg: 'square', pad: 14 });

const write = (path, data) => { mkdirSync(new URL(path, `file://${root}`).pathname.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(root + path, data); };
write('public/favicon.svg', simple);
write('public/icon.svg', full);
write('docs/assets/logo.svg', simple);
write('docs/assets/favicon.svg', simple);

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(svg, px) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px}</style>${svg}`);
  return page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
}
write('public/apple-touch-icon.png', await png(square, 180));
write('public/icon-192.png', await png(full, 192));
write('public/icon-512.png', await png(full, 512));
write('public/icon-maskable-512.png', await png(maskable, 512));

// favicon.ico: PNG images inside an ICO container, for browsers without SVG favicons.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((px) => png(simple, px)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((px, i) => {
  const at = 6 + 16 * i;
  head.writeUInt8(px, at);
  head.writeUInt8(px, at + 1);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(images[i].length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
write('public/favicon.ico', Buffer.concat([head, ...images]));
await browser.close();

write('public/site.webmanifest', `${JSON.stringify({
  name: 'cargopeek',
  short_name: 'cargopeek',
  description: 'Explore the layers, files and configuration of public container images.',
  start_url: './',
  display: 'standalone',
  background_color: '#1f2328',
  theme_color: '#1f2328',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2)}\n`);
console.log('Icons written to public/ and docs/assets/');
