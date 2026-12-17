import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CargoScene } from '../src/components/CargoScene';
import { CABLE_MAX, DASH_PERIOD, HOOK_UP, PIVOT_Y, POSTS, SCENE, SLING_HEIGHT, crane, hookDrop, layerY } from '../src/lib/scene';
import { sceneCss, timeline, tracks } from '../src/lib/scene-css';

const css = sceneCss();
const markup = renderToStaticMarkup(createElement(CargoScene));
const blocks = [...css.matchAll(/@keyframes (cs-\w+) \{\n([\s\S]*?)\n\}/g)].map((m) => ({ name: m[1], lines: m[2].split('\n') }));

describe('scene.css', () => {
  it('is up to date', () => {
    // Run `npm run scene` when this fails.
    expect(readFileSync(new URL('../src/scene.css', import.meta.url), 'utf8')).toBe(css);
  });

  it('closes every loop: the last keyframe equals the first', () => {
    expect(blocks.length).toBeGreaterThan(10);
    const body = (line: string) => line.replace(/^[\d.]+%/, '');
    for (const { name, lines } of blocks) {
      // The easing of the last keyframe is never used.
      const [first, last] = [body(lines[0]), body(lines[lines.length - 1])].map((l) => l.replace(/animation-timing-function:[^}]*/, ''));
      expect(last, name).toBe(first);
      expect(lines[0], name).toMatch(/^0\.000%/);
      expect(lines[lines.length - 1], name).toMatch(/^100\.000%/);
    }
  });

  it('keeps the keyframes in order', () => {
    for (const { name, lines } of blocks) {
      const at = lines.map((l) => Number(l.slice(0, l.indexOf('%'))));
      for (let i = 1; i < at.length; i++) expect(at[i], `${name} ${i}`).toBeGreaterThan(at[i - 1]);
    }
  });

  it('only moves, fades and slides dashes, with nothing a registry could reach', () => {
    for (const { name, lines } of blocks) {
      for (const line of lines) {
        const properties = [...line.matchAll(/([\w-]+):/g)].map((m) => m[1]);
        for (const property of properties) expect(['transform', 'opacity', 'stroke-dashoffset', 'animation-timing-function'], `${name} ${property}`).toContain(property);
      }
    }
    expect(css).not.toMatch(/var\(|url\(|@import|expression/);
  });

  it('stops moving when the user asks for less motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.cs-an \{ animation: none; \}/);
  });
});

describe('CargoScene', () => {
  it('has an animated element for every set of keyframes and the other way round', () => {
    const used = new Set([...markup.matchAll(/cs-an cs-(\w+)[ "]/g)].map((m) => `cs-${m[1]}`));
    const defined = new Set(blocks.map((b) => b.name));
    expect([...used].sort()).toEqual([...defined].sort());
    for (const name of defined) expect(css, name).toContain(`.${name} { animation-name: ${name}; }`);
  });

  it('is decorative and styled by classes only, which the CSP allows', () => {
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toMatch(/\sstyle=|<style|<script|href=|<image|foreignObject/);
  });

  it('draws what it animates: three layers at the dock, three on the belt, one hook', () => {
    for (const name of ['dk', 'pl', 'cr', 'crg', 'sl']) expect([...markup.matchAll(new RegExp(`cs-an cs-${name}\\d`, 'g'))]).toHaveLength(3);
    expect(markup.match(/cs-hook/g)).toHaveLength(1);
  });
});

describe('scene geometry', () => {
  const s = SCENE.scale;
  const stackTop = layerY(2) - 16.97 * s;

  it('lets a carried layer clear a full stack', () => {
    const carriedBottom = HOOK_UP + SLING_HEIGHT + (16.96 + 5) * s;
    expect(stackTop - carriedBottom).toBeGreaterThanOrEqual(5);
  });

  it('keeps the hook below the trolley and above the layers', () => {
    expect(HOOK_UP).toBeGreaterThan(PIVOT_Y);
    expect(hookDrop(2)).toBeGreaterThan(0);
    expect(hookDrop(0)).toBeGreaterThan(hookDrop(1));
    expect(hookDrop(1)).toBeGreaterThan(hookDrop(2));
    expect(CABLE_MAX).toBeCloseTo(SCENE.cableMin + hookDrop(0));
  });

  it('fits in the picture', () => {
    expect(layerY(0) + (16.96 + 5) * s).toBeLessThanOrEqual(SCENE.ground);
    expect(stackTop).toBeGreaterThan(0);
    expect(PIVOT_Y - 17).toBeGreaterThan(2);
    expect(SCENE.floor).toBeLessThan(SCENE.height);
    for (const x of POSTS) expect(x).toBeLessThan(SCENE.width);
    expect(crane().lines.length).toBeGreaterThan(100);
  });

  it('moves the belts a whole number of dashes, so their marks go with the layers', () => {
    expect(SCENE.exit % DASH_PERIOD).toBe(0);
    expect(SCENE.arrive % DASH_PERIOD).toBe(0);
  });

  it('puts the container, once it arrives, out of the picture when it is still coming and when it has left', () => {
    const half = 26.34 * s;
    expect(SCENE.dockX - SCENE.arrive + half).toBeLessThan(0);
    expect(SCENE.beltX - half + SCENE.exit).toBeGreaterThan(SCENE.width);
  });
});

describe('scene timeline', () => {
  const tl = timeline();
  const all = tracks(tl);
  const at = (name: string, t: number) => all[name].keyframes.find((k) => Math.abs(k.t - t) < 1e-6);

  it('takes three layers one after another and ends after the container has left', () => {
    expect(tl.picks).toHaveLength(3);
    tl.picks.forEach((p, i) => {
      expect(p.grab).toBeGreaterThan(p.hookDown);
      expect(p.release).toBeGreaterThan(p.across);
      if (i) expect(p.start).toBeGreaterThan(tl.picks[i - 1].free);
    });
    expect(tl.duration).toBeGreaterThan(tl.leaveEnd);
  });

  it('shows a layer on the hook at the moment it leaves the dock and on the belt when it is let go', () => {
    tl.picks.forEach((p, i) => {
      // The top layer of the container goes first.
      expect(at(`dk${2 - i}`, p.grab)?.props.opacity, `dock ${2 - i}`).toBe(0);
      expect(at(`crg${i}`, p.grab)?.props.opacity, `hook ${i}`).toBe(1);
      expect(at(`sl${i}`, p.grab)?.props.opacity, `sling ${i}`).toBe(1);
      expect(at(`cr${i}`, p.release)?.props.opacity, `colour ${i}`).toBe(0);
      expect(at(`pl${i}`, p.release)?.props.opacity, `belt ${i}`).toBe(1);
    });
  });

  it('brings the next container once the dock is empty, and the belt takes the finished one when the last layer is down', () => {
    expect(tl.arrivalStart).toBeGreaterThan(tl.picks[2].grab);
    expect(tl.leaveStart).toBeGreaterThanOrEqual(tl.picks[2].release);
  });

  it('closes every track on its own start', () => {
    // close() throws when a track does not end where it began, and sceneCss ran it.
    expect(Object.keys(all)).toHaveLength(21);
  });
});
