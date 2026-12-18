// Takes the screenshots used in docs/. Not part of the build and not a
// dependency: it needs Playwright with Chromium installed (for example
// `npx playwright install chromium`), and a running instance with internet
// access (`npm run build && npm run build:server && npm start`).
//
//   BASE=http://localhost:8080 node scripts/docs-screenshots.mjs
//
// The images are of public images only, apart from the Secrets one (see
// SECRETS_REF below). Shrink them afterwards with a PNG optimizer (pngquant,
// oxipng, or Pillow's quantize) to keep the repository small.
//
// Settings, all optional:
//   BASE          the instance to shoot (default http://localhost:8080)
//   ONLY          comma separated sections to take, such as ONLY=overview,packages
//                 (default: all). The names are the first argument of `section`.
//   SECRETS_REF   an image full of fake secrets, from scripts/demo-registry.mjs
//   VULN_REF      the image of the Overview and Vulnerabilities screenshots. Pick
//                 one old enough to have findings (default below). The scan asks
//                 api.osv.dev from the browser, so the machine needs to reach it.
//   PROGRESS_WAIT milliseconds to wait before the progress card is shot
//   DEBUG_DIR     a folder where a section that fails leaves a screenshot of the page
//   SCHEMES       light, dark or both (default: light,dark)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.env.BASE || 'http://localhost:8080';
const out = new URL('../docs/assets/screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const only = process.env.ONLY ? new Set(process.env.ONLY.split(',').map((s) => s.trim())) : null;
const SMALL = 'gcr.io/distroless/static-debian12:nonroot';
const DOTNET = 'mcr.microsoft.com/dotnet/aspnet:8.0-alpine';
const VULN_REF = process.env.VULN_REF || 'mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17';
// Two tags of one repository that differ (the old image of VULN_REF and a current one).
const TAG_A = VULN_REF;
const TAG_B = DOTNET;
// A repository that does not exist answers like a private one, so the page offers to sign in.
const PRIVATE = 'ghcr.io/acme/billing:2.3';

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });

const image = (ref, extra = '') => `${base}/#/image?ref=${encodeURIComponent(ref)}${extra}`;
const compare = (from, to) => `${base}/#/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
const failed = [];

for (const scheme of (process.env.SCHEMES || 'light,dark').split(",")) {
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 720 }, colorScheme: scheme })).newPage();
  const shot = (name, options = {}) => page.screenshot({ path: `${out}${name}-${scheme}.png`, ...options });
  const tall = (height) => page.setViewportSize({ width: 1100, height });
  const tab = (name) => page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  const calm = () => page.mouse.move(1000, 700);
  // A section that fails is reported and the others still run.
  const section = async (name, run) => {
    if (only && !only.has(name)) return;
    try {
      await tall(720);
      await run();
      console.log(`${scheme} ${name}: ok`);
    } catch (error) {
      failed.push(`${scheme} ${name}`);
      console.error(`${scheme} ${name}: FAILED: ${String(error.message).split('\n')[0]}`);
      if (process.env.DEBUG_DIR) await page.screenshot({ path: `${process.env.DEBUG_DIR}/failed-${scheme}-${name}.png` }).catch(() => {});
    }
  };
  // The cards of the Overview fill in as the layers are read and the scan runs.
  const settled = (panel, words) => page.waitForFunction(
    ([id, pattern]) => {
      const text = document.querySelector(id)?.textContent ?? '';
      return text.length > 0 && !new RegExp(pattern).test(text) && !document.querySelector(`${id} .spinner`);
    },
    [panel, words],
    { timeout: 180000 },
  );

  await section('home', async () => {
    await page.goto(`${base}/`);
    await page.waitForSelector('.hero');
    await shot('home');
  });

  await section('overview', async () => {
    // An old image, so that the cards and the notes have something to say.
    await tall(1000);
    await page.goto(image(VULN_REF));
    await page.waitForSelector('#panel-overview .summary-list');
    await settled('#panel-overview', 'Reading the layers|Checking|Looking up');
    await calm();
    await shot('overview');
  });

  await section('layers', async () => {
    await page.goto(image(SMALL));
    await tab('Layers');
    await page.waitForSelector('.step');
    // Let the base image lookup finish, so the timeline does not shift under the shot.
    await page.waitForFunction(() => !document.querySelector('#panel-layers .lookup'), null, { timeout: 60000 });
    await calm();
    await page.locator('.step-head').nth(6).click();
    await page.waitForSelector('.step-body .owners');
    await page.locator('.step-body').scrollIntoViewIfNeeded();
    await shot('layer');
    await page.locator('.step-head').nth(6).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('layers');
  });

  await section('files', async () => {
    await page.goto(image(SMALL));
    await tab('Files');
    await page.waitForSelector('.crumbs', { timeout: 120000 });
    await page.locator('tbody .file-name button:text-is("home")').click();
    await page.waitForTimeout(200);
    await shot('files');
    await page.locator('#panel-files').getByRole('button', { name: 'Step', exact: true }).click();
    await shot('layer-picker');
    await page.keyboard.press('Escape');
  });

  await section('viewer', async () => {
    // A shell script of the base image: long enough to show the colours and the marks.
    await page.goto(image(DOTNET, '&tab=files&file=etc/profile'));
    await page.waitForSelector('dialog[open] .code-text', { timeout: 120000 });
    // Mark lines 6 to 9 with a click and a Shift click on the numbers (a line is 20 px high).
    const gutter = await page.locator('dialog[open] .code-gutter').boundingBox();
    const line = (n) => gutter.y + 17 + 20 * (n - 1);
    if (gutter) {
      await page.mouse.click(gutter.x + gutter.width / 2, line(6));
      await page.keyboard.down('Shift');
      await page.mouse.click(gutter.x + gutter.width / 2, line(9));
      await page.keyboard.up('Shift');
    }
    await page.mouse.move(5, 5);
    await shot('viewer');
  });

  await section('bases', async () => {
    await page.goto(image(DOTNET));
    await tab('Layers');
    await page.waitForSelector('.step');
    // The layers are grouped by base image once the lookup answers.
    await page.waitForSelector('.base-head', { timeout: 60000 });
    await calm();
    await shot('bases');
  });

  // Layer diff and History read every layer, so use a small image with several.
  await section('layer-diff', async () => {
    await page.goto(image(DOTNET));
    await tab('Layer diff');
    await page.waitForSelector('.compare-stats', { timeout: 120000 });
    // The first step is the base image, and a later one installs packages: the net effect
    // of everything in between includes a rewrite of the package database.
    await page.locator('#panel-compare').getByRole('button', { name: 'From step' }).click();
    await page.getByRole('option').first().click();
    await page.locator('#panel-compare').getByRole('button', { name: 'To step' }).click();
    await page.getByRole('option').nth(1).click();
    await calm();
    await shot('compare');
    await page.locator('#panel-compare').getByRole('button', { name: '/lib/apk/db/installed' }).click();
    await page.waitForSelector('dialog[open] .diff');
    await shot('compare-diff');
    await page.locator('dialog[open]').getByRole('button', { name: 'History' }).click();
    await page.waitForSelector('#panel-history .timeline');
    await page.getByRole('button', { name: 'Expand all' }).click();
    await page.waitForSelector('#panel-history .diff');
    await calm();
    await shot('history');
    await page.getByRole('button', { name: 'Back to search' }).click();
    await page.getByLabel('Find a file').fill('apk/db');
    await shot('history-search');
  });

  // The Environment tab only needs the image config, no layers.
  await section('environment', async () => {
    await page.goto(image(DOTNET));
    await tab('Environment');
    await page.locator('#panel-environment .env-toggle', { hasText: 'ASPNET_VERSION' }).click();
    await calm();
    await shot('environment');
    await page.locator('#panel-environment').getByRole('button', { name: 'Step' }).click();
    await shot('environment-step');
    await page.keyboard.press('Escape');
  });

  await section('packages', async () => {
    await tall(820);
    await page.goto(image(DOTNET));
    await tab('Packages');
    await page.waitForSelector('#panel-packages .pkg-table', { timeout: 180000 });
    await calm();
    await shot('packages');
  });

  // The scan asks api.osv.dev from the browser, so this needs that host reachable.
  await section('vulnerabilities', async () => {
    await tall(900);
    await page.goto(image(VULN_REF));
    await tab('Vulnerabilities');
    await page.waitForSelector('#panel-vulnerabilities .chips', { timeout: 240000 });
    // The spinner stays while the scan runs and while the base images are looked up.
    await page.waitForFunction(() => !document.querySelector('#panel-vulnerabilities .spinner'), null, { timeout: 240000 });
    await calm();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('vulnerabilities');
  });

  // The same findings by the image they come from: the base images, then this one.
  await section('vulnerabilities-image', async () => {
    await tall(900);
    await page.goto(image(VULN_REF));
    await tab('Vulnerabilities');
    await page.waitForSelector('#panel-vulnerabilities .chips', { timeout: 240000 });
    await page.waitForFunction(() => !document.querySelector('#panel-vulnerabilities .spinner'), null, { timeout: 240000 });
    await page.locator('#panel-vulnerabilities').getByRole('button', { name: 'Group by' }).click();
    await page.getByRole('option', { name: 'Image' }).click();
    // Open the last group, the image itself: its note says what to change.
    await page.locator('#panel-vulnerabilities .group-toggle').last().click();
    await calm();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('vulnerabilities-image');
  });

  // The Secrets tab needs an image that has some. Public images rarely do, so it
  // takes one from `node scripts/demo-registry.mjs` (see that file), and is
  // skipped without SECRETS_REF.
  if (process.env.SECRETS_REF) {
    await section('secrets', async () => {
      await page.goto(image(process.env.SECRETS_REF));
      await tab('Secrets');
      await page.waitForFunction(() => /\/opt\/app\/application\.properties/.test(document.querySelector('#panel-secrets')?.textContent ?? ''), null, { timeout: 120000 });
      await page.waitForFunction(() => !document.querySelector('#panel-secrets .spinner'));
      await calm();
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot('secrets');
    });
  }

  await section('config', async () => {
    await page.goto(image(DOTNET));
    await tab('Config');
    await shot('config');
  });

  await section('tags', async () => {
    await page.goto(image(DOTNET));
    await tab('Tags');
    await page.waitForSelector('.tag-row', { timeout: 90000 });
    await page.waitForFunction(() => !document.querySelector('.box-head .spinner'), null, { timeout: 90000 });
    await shot('tags');
  });

  await section('sign-in', async () => {
    await tall(860);
    await page.goto(image(PRIVATE));
    await page.waitForSelector('input[type=password]', { timeout: 60000 });
    await calm();
    await shot('sign-in');
  });

  await section('compare-tags', async () => {
    await tall(900);
    await page.goto(compare(TAG_A, TAG_B));
    await page.waitForSelector('#panel-overview .summary-list', { timeout: 120000 });
    await settled('#panel-overview', 'Reading the layers|Checking|Looking up');
    await calm();
    await shot('compare-tags');
  });

  // The loading card only shows while layers are being read, so use a bigger image.
  await section('progress', async () => {
    await page.goto(image('gcr.io/kaniko-project/executor'));
    await page.waitForSelector('.step, #panel-overview');
    await page.waitForSelector('.loadcard');
    await page.waitForTimeout(Number(process.env.PROGRESS_WAIT || 1500));
    await shot('progress');
  });

  await page.close();
}
await browser.close();
if (failed.length) {
  console.error(`Failed: ${failed.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log(`Screenshots written to ${out}`);
}
