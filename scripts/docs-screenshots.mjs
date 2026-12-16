// Takes the screenshots used in docs/. Not part of the build and not a
// dependency: it needs Playwright with Chromium installed (for example
// `npx playwright install chromium`), and a running instance with internet
// access (`npm run build && npm run build:server && npm start`).
//
//   BASE=http://localhost:8080 node scripts/docs-screenshots.mjs
//
// The images are of public images only. Shrink them afterwards with a PNG
// optimizer (pngquant, oxipng) to keep the repository small.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.env.BASE || 'http://localhost:8080';
const out = new URL('../docs/assets/screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });

const open = (image) => `${base}/#/image?ref=${encodeURIComponent(image)}`;

for (const scheme of ['light', 'dark']) {
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 720 }, colorScheme: scheme })).newPage();
  const shot = (name) => page.screenshot({ path: `${out}${name}-${scheme}.png` });

  await page.goto(`${base}/`);
  await page.waitForSelector('.hero');
  await shot('home');

  await page.goto(open('gcr.io/distroless/static-debian12:nonroot'));
  await page.waitForSelector('.step');
  // Let the base image lookup finish, so the timeline does not shift under the shot.
  await page.waitForFunction(() => !document.querySelector('#panel-layers .lookup'), null, { timeout: 60000 });
  await page.mouse.move(1000, 700);
  await page.locator('.step-head').nth(6).click();
  await page.waitForSelector('.step-body .owners');
  await page.locator('.step-body').scrollIntoViewIfNeeded();
  await shot('layer');
  await page.locator('.step-head').nth(6).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('layers');

  await page.getByRole('tab', { name: /Files/ }).click();
  await page.waitForSelector('.crumbs', { timeout: 120000 });
  await page.locator('tbody .file-name button:text-is("home")').click();
  await page.waitForTimeout(200);
  await shot('files');
  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  await shot('layer-picker');
  await page.keyboard.press('Escape');

  // Compare and History read every layer, so use a small image with several.
  await page.goto(open('mcr.microsoft.com/dotnet/aspnet:8.0-alpine'));
  await page.waitForSelector('.step');
  // The layers are grouped by base image once the lookup answers.
  await page.waitForSelector('.base-head', { timeout: 60000 });
  await page.mouse.move(1000, 700);
  await shot('bases');
  await page.getByRole('tab', { name: /Compare/ }).click();
  await page.waitForSelector('.compare-stats', { timeout: 120000 });
  await page.locator('#panel-compare').getByRole('button', { name: 'From layer' }).click();
  await page.getByRole('option').first().click();
  await page.mouse.move(1000, 700);
  await shot('compare');
  await page.locator('#panel-compare').getByRole('button', { name: '/lib/apk/db/installed' }).click();
  await page.waitForSelector('dialog[open] .diff');
  await shot('compare-diff');
  await page.locator('dialog[open]').getByRole('button', { name: 'History' }).click();
  await page.waitForSelector('#panel-history .timeline');
  await page.getByRole('button', { name: 'Expand all' }).click();
  await page.waitForSelector('#panel-history .diff');
  await page.mouse.move(1000, 700);
  await shot('history');
  await page.getByRole('button', { name: 'Back to search' }).click();
  await page.getByLabel('Find a file').fill('apk/db');
  await shot('history-search');

  // The Environment tab only needs the image config, no layers.
  await page.getByRole('tab', { name: /Environment/ }).click();
  await page.locator('#panel-environment .env-toggle', { hasText: 'ASPNET_VERSION' }).click();
  await page.mouse.move(1000, 700);
  await shot('environment');
  await page.locator('#panel-environment').getByRole('button', { name: 'Step' }).click();
  await shot('environment-step');
  await page.keyboard.press('Escape');

  // The Secrets tab needs an image that has some. Public images rarely do, so it
  // takes one from `node scripts/demo-registry.mjs` (see that file), and is
  // skipped without SECRETS_REF.
  if (process.env.SECRETS_REF) {
    await page.goto(open(process.env.SECRETS_REF));
    await page.waitForSelector('.step');
    await page.getByRole('tab', { name: /Secrets/ }).click();
    await page.waitForFunction(() => /\/opt\/app\/application\.properties/.test(document.querySelector('#panel-secrets')?.textContent ?? ''), null, { timeout: 120000 });
    await page.waitForFunction(() => !document.querySelector('#panel-secrets .spinner'));
    await page.mouse.move(1000, 700);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('secrets');
    await page.goto(open('mcr.microsoft.com/dotnet/aspnet:8.0-alpine'));
    await page.waitForSelector('.step');
  }

  await page.getByRole('tab', { name: /Config/ }).click();
  await shot('config');

  await page.getByRole('tab', { name: /Tags/ }).click();
  await page.waitForSelector('.tag-row', { timeout: 90000 });
  await page.waitForFunction(() => !document.querySelector('.box-head .spinner'), null, { timeout: 90000 });
  await shot('tags');

  // The loading card only shows while layers are being read, so use a bigger image.
  await page.goto(open('gcr.io/kaniko-project/executor'));
  await page.waitForSelector('.step');
  await page.getByRole('tab', { name: /Files/ }).click();
  await page.waitForSelector('.loadcard');
  await page.waitForTimeout(Number(process.env.PROGRESS_WAIT || 1500));
  await shot('progress');
  await page.close();
}
await browser.close();
console.log(`Screenshots written to ${out}`);
