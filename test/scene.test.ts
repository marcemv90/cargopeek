import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CargoScene } from '../src/components/CargoScene';
import { CAB, CABLE_MAX, DASH_PERIOD, HOOK_UP, PIVOT_Y, POSTS, RAIL, SCENE, SLING_HEIGHT, crane, hookDrop, layerY, railFill } from '../src/lib/scene';
import { sceneCss, timeline, tracks } from '../src/lib/scene-css';

const css = sceneCss();
const draw = (percent: number) => renderToStaticMarkup(createElement(CargoScene, { percent }));
const markup = draw(0);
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

  it('is hidden from assistive technology and styled by classes, with a computed number as the only style', () => {
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toMatch(/<style|<script|href=|<image|foreignObject/);
    // Only the rail and the ring take a style, and it is one number.
    const styles = [...draw(37).matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]);
    expect(styles.length).toBeGreaterThan(0);
    for (const style of styles) expect(style).toMatch(/^(transform:scaleX\(\d+(\.\d+)?\)|stroke-dashoffset:\d+(\.\d+)?)$/);
  });

  it('shows the percentage in the cab and fills the rail and the ring by it', () => {
    expect(draw(0)).toContain('>0%<');
    expect(draw(84.9)).toContain('>84%<');
    expect(draw(100)).toContain('>100%<');
    expect(draw(100)).toContain('cs-cab-text is-full');
    expect(draw(99)).not.toContain('is-full');
    // Out of range or not a number never breaks the picture.
    expect(draw(250)).toContain('>100%<');
    expect(draw(-5)).toContain('>0%<');
    expect(draw(Number.NaN)).toContain('>0%<');
    expect(draw(25)).toContain('stroke-dashoffset:75');
    expect(draw(100)).toContain('stroke-dashoffset:0');
    expect(draw(0)).toContain('transform:scaleX(0)');
    expect(draw(100)).toContain('transform:scaleX(1)');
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

describe('cab and rail', () => {
  const [jibTop, jibBottom] = [PIVOT_Y - 17, PIVOT_Y - 7];

  it('puts the cab on the jib, against the mast, clear of the trolley and of the crane\'s ends', () => {
    expect(CAB.cy).toBeCloseTo(jibBottom);
    // Starts at the mast and stays inside the picture, above the belts.
    expect(CAB.cx - CAB.r).toBeGreaterThanOrEqual(SCENE.mastX + 8 - 0.5);
    expect(CAB.cy - CAB.r).toBeGreaterThan(0);
    expect(CAB.cy + CAB.r).toBeLessThan(SCENE.ground);
    // The trolley and the hook move between the dock and the belt, and the container
    // comes in from the left at the height of the belts, well under the cab.
    expect(CAB.cx + CAB.r).toBeLessThan(SCENE.dockX - 11 - 10);
    expect(CAB.cy).toBeGreaterThan(jibTop);
    // The ring is inside the window and leaves room for the digits.
    expect(CAB.ring + 1.3).toBeLessThan(CAB.r);
    // No box of the crane is left where the cab is.
    for (const [x, , w] of crane().boxes) expect(x + w).toBeLessThan(CAB.cx - CAB.r);
  });

  it('keeps the rail on the lower lip of both belts, short of their ends', () => {
    // Under the dashes that move along the middle of the belt (centre at 3.6, 2 wide).
    expect(RAIL.y).toBeGreaterThanOrEqual(SCENE.ground + 3.6 + 1);
    expect(RAIL.y + RAIL.height).toBeLessThanOrEqual(SCENE.ground + SCENE.beltHeight - 1);
    expect(RAIL.feeder.x).toBeGreaterThan(0);
    expect(RAIL.feeder.x + RAIL.feeder.length).toBeLessThan(SCENE.feederEnd);
    expect(RAIL.exit.x).toBeGreaterThan(SCENE.beltStart);
    expect(RAIL.exit.x + RAIL.exit.length).toBeLessThan(SCENE.width);
  });

  it('fills the feeder first and then the other belt, as one bar', () => {
    expect(railFill(0)).toEqual({ feeder: 0, exit: 0 });
    expect(railFill(100)).toEqual({ feeder: 1, exit: 1 });
    const total = RAIL.feeder.length + RAIL.exit.length;
    const at = (percent: number) => railFill(percent);
    expect(at(10).exit).toBe(0);
    expect(at(10).feeder).toBeCloseTo((0.1 * total) / RAIL.feeder.length);
    // The feeder is full at its share of the bar, and from there the exit belt fills.
    const full = (RAIL.feeder.length / total) * 100;
    expect(at(full).feeder).toBeCloseTo(1);
    expect(at(full).exit).toBeCloseTo(0);
    expect(at(full + 10).exit).toBeGreaterThan(0);
    const [a, b] = [at(40), at(60)];
    expect(b.feeder + b.exit).toBeGreaterThan(a.feeder + a.exit);
    // Never outside 0 to 1, whatever it is given.
    for (const value of [-50, 250, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = railFill(value);
      for (const part of [r.feeder, r.exit]) { expect(part).toBeGreaterThanOrEqual(0); expect(part).toBeLessThanOrEqual(1); }
    }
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
