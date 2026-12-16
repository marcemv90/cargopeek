import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

describe('theme', () => {
  const styles = read('styles.css');
  const theme = read('theme.css');
  const used = [...new Set([...styles.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))].filter((name) => !name.startsWith('--cp-'));

  it('defines every color token that styles.css uses, in light and dark', () => {
    // Run `npm run theme` when this fails.
    const [light, dark] = theme.split('[data-color-mode="dark"]');
    for (const name of used) {
      expect(light, name).toContain(`${name}:`);
      expect(dark, name).toContain(`${name}:`);
    }
  });

  it('defines the own properties that styles.css uses', () => {
    const own = new Set([...styles.matchAll(/^\s*(--cp-[\w-]+):/gm)].map((m) => m[1]));
    for (const name of [...styles.matchAll(/var\((--cp-[\w-]+)/g)].map((m) => m[1])) expect(own.has(name), name).toBe(true);
  });

  it('has no inline style or script in the page, which the CSP forbids', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).not.toMatch(/<style|style=/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });
});

describe('theme.css', () => {
  it('defines every token that its own values refer to', () => {
    const theme = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
    const defined = new Set([...theme.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]));
    for (const [, name] of theme.matchAll(/var\((--[\w-]+)/g)) expect(defined.has(name), name).toBe(true);
  });
});
