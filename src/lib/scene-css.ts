// The timeline of the loading scene, written as CSS keyframes (src/scene.css,
// built by scripts/make-scene.mjs). It is plain CSS on purpose: no script runs
// per frame, the strict CSP has nothing to object to and prefers-reduced-motion
// is one rule. One cycle builds one container:
//
//   1. a container is waiting at the dock, the hook comes down on its top layer
//   2. the layer goes up, crosses to the belt, comes down on it (bottom first)
//   3. the same for the second and the third layer
//   4. the belt takes the finished container away while the crane goes back and
//      the next container arrives at the dock
//
// A layer shows up to four times (at the dock, on the hook in its source look,
// on the hook in its own colour, on the belt) and each copy is only visible
// while the layer is in that place, so the layer itself never moves between
// groups. Every property is chosen so that the end of the cycle equals its
// start and the loop has no jump.
//
// Imported with the .ts extension so that Node can run it as it is.
import { CABLE_MAX, DASH_PERIOD, SCENE, hookDrop } from './scene.ts';

type Props = Record<string, string | number>;
interface Keyframe { t: number; props: Props; ease: string }

const EPS = 0.001;
const IO = 'cubic-bezier(.45,0,.25,1)';
const SINE = 'cubic-bezier(.37,0,.63,1)';
const OUT = 'cubic-bezier(.2,.7,.3,1)';
const EXIT = 'cubic-bezier(.55,0,.55,1)';

const n = (v: number): string => String(Math.round(v * 100) / 100);

// Values of one element over the cycle. `to` goes to a value, easing on the way;
// `jump` holds the last value and then changes at once.
class Track {
  readonly keyframes: Keyframe[];
  private current: Props;
  private readonly first: Props;

  constructor(start: Props) {
    this.keyframes = [{ t: 0, props: { ...start }, ease: 'linear' }];
    this.current = { ...start };
    this.first = { ...start };
  }

  to(t: number, props: Props = {}, ease = 'linear'): this {
    const last = this.keyframes[this.keyframes.length - 1];
    last.ease = ease;
    this.current = { ...this.current, ...props };
    this.keyframes.push({ t: Math.max(t, last.t + EPS), props: { ...this.current }, ease: 'linear' });
    return this;
  }

  jump(t: number, props: Props): this {
    return this.to(t - EPS).to(t, props);
  }

  // Closes the cycle, which must end where it started.
  close(duration: number, name: string): this {
    this.to(duration);
    if (JSON.stringify(this.current) !== JSON.stringify(this.first)) throw new Error(`${name} does not end where it starts`);
    return this;
  }
}

export const BEATS = {
  // Before the first move.
  lead: 0.3,
  // Hook down on the layer, hook closes, layer up.
  down: 0.4,
  grab: 0.1,
  up: 0.4,
  // Crossing from the dock to the belt: depends on the distance.
  cross: 0.45 + (SCENE.beltX - SCENE.dockX) / 800,
  // Hook down on the stack, hook opens.
  place: 0.4,
  release: 0.1,
  // The crane goes back, the hook rises first.
  back: Math.max(0.7, 0.45 + (SCENE.beltX - SCENE.dockX) / 800),
  rise: 0.4,
  // The new container slides in, and the finished one leaves.
  arrive: 0.6,
  leave: Math.max(0.9, SCENE.exit / 270),
  // Rest at the end of the cycle.
  tail: 0.35,
} as const;

export interface Pick {
  start: number;
  hookDown: number;
  grab: number;
  hookUp: number;
  across: number;
  release: number;
  free: number;
}

export interface Timeline {
  picks: readonly Pick[];
  arrivalStart: number;
  arrivalEnd: number;
  leaveStart: number;
  leaveEnd: number;
  duration: number;
}

export function timeline(): Timeline {
  const b = BEATS;
  const picks: Pick[] = [];
  let t = b.lead;
  for (let i = 0; i < 3; i++) {
    const p: Pick = {
      start: t,
      hookDown: t + b.down,
      grab: t + b.down + b.grab,
      hookUp: t + b.down + b.grab + b.up,
      across: t + b.down + b.grab + b.up + b.cross,
      release: t + b.down + b.grab + b.up + b.cross + b.place,
      free: t + b.down + b.grab + b.up + b.cross + b.place + b.release,
    };
    picks.push(p);
    t = p.free + b.back;
  }
  const last = picks[2];
  // The next container comes in as soon as the last layer has left the dock.
  const arrivalStart = last.hookUp + 0.1;
  const leaveStart = last.free;
  const leaveEnd = leaveStart + b.leave;
  const duration = Math.max(leaveEnd, last.free + b.back) + b.tail;
  return { picks, arrivalStart, arrivalEnd: arrivalStart + b.arrive, leaveStart, leaveEnd, duration };
}

const tx = (x: number): Props => ({ transform: `translateX(${n(x)}px)` });
const ty = (y: number): Props => ({ transform: `translateY(${n(y)}px)` });
const rotate = (deg: number): Props => ({ transform: `rotate(${deg}deg)` });
const cable = (drop: number): Props => ({ transform: `scaleY(${Math.round(((SCENE.cableMin + drop) / CABLE_MAX) * 10000) / 10000})` });
const dash = (x: number): Props => ({ 'stroke-dashoffset': `${n(x)}px` });

// The names are the suffixes of the classes CargoScene gives the elements.
export function tracks(tl: Timeline): Record<string, Track> {
  const b = BEATS;
  const { dockX, beltX, exit, arrive } = SCENE;
  const out: Record<string, Track> = {};

  const trolley = new Track(tx(0));
  const hook = new Track(ty(0));
  const rope = new Track(cable(0));
  const sway = new Track(rotate(0));
  tl.picks.forEach((p, i) => {
    trolley.to(p.hookUp, tx(0)).to(p.across, tx(beltX - dockX), IO).to(p.free, tx(beltX - dockX)).to(p.free + b.back, tx(0), IO);
    // Pick i takes the layer that is i-th from the top of the container at the
    // dock, and puts it i-th from the bottom on the belt.
    const [atDock, onBelt] = [hookDrop(2 - i), hookDrop(i)];
    for (const [track, value] of [[hook, (v: number) => ty(v)], [rope, cable]] as const) {
      track.to(p.start, value(0)).to(p.hookDown, value(atDock), IO).to(p.grab, value(atDock)).to(p.hookUp, value(0), IO)
        .to(p.across, value(0)).to(p.release, value(onBelt), IO).to(p.free, value(onBelt)).to(p.free + b.rise, value(0), IO).to(p.free + b.back, value(0));
    }
    // The load swings when the trolley starts and stops, and the empty hook a little on its way back.
    sway.to(p.hookUp, rotate(0)).to(p.hookUp + b.cross * 0.32, rotate(3), SINE).to(p.across, rotate(-2.4), SINE)
      .to(p.across + 0.17, rotate(1.1), SINE).to(p.across + 0.32, rotate(-0.4), SINE).to(p.release, rotate(0), SINE)
      .to(p.free + 0.2, rotate(1.2), SINE).to(p.free + 0.5, rotate(-0.5), SINE).to(p.free + b.back, rotate(0), SINE);
  });
  out.tr = trolley.close(tl.duration, 'tr');
  out.dr = hook.close(tl.duration, 'dr');
  out.cb = rope.close(tl.duration, 'cb');
  out.sw = sway.close(tl.duration, 'sw');

  // The container at the dock: layer `level` leaves with pick 2 - level, and the
  // whole container slides in again after the last one.
  for (let level = 0; level < 3; level++) {
    const p = tl.picks[2 - level];
    const k = new Track({ opacity: 1, ...tx(0) });
    k.jump(p.grab, { opacity: 0 }).jump(tl.arrivalStart, { opacity: 1, ...tx(-arrive) }).to(tl.arrivalEnd, tx(0), OUT);
    out[`dk${level}`] = k.close(tl.duration, `dk${level}`);
  }

  for (let i = 0; i < 3; i++) {
    const p = tl.picks[i];
    const fadeStart = p.hookUp + b.cross * 0.2;
    const fadeEnd = p.hookUp + b.cross * 0.7;
    // On the hook: first as it was at the dock, then it takes its own colour
    // (the source copy stays underneath until the colour is complete).
    const source = new Track({ opacity: 0 });
    source.jump(p.grab, { opacity: 1 }).jump(fadeEnd, { opacity: 0 });
    out[`crg${i}`] = source.close(tl.duration, `crg${i}`);
    const colour = new Track({ opacity: 0 });
    colour.jump(fadeStart, { opacity: 0 }).to(fadeEnd, { opacity: 1 }, SINE).jump(p.release, { opacity: 0 });
    out[`cr${i}`] = colour.close(tl.duration, `cr${i}`);
    const sling = new Track({ opacity: 0 });
    sling.jump(p.grab, { opacity: 1 }).jump(p.release, { opacity: 0 });
    out[`sl${i}`] = sling.close(tl.duration, `sl${i}`);
    // On the belt, until the belt takes the container away.
    const placed = new Track({ opacity: 0, ...tx(0) });
    placed.jump(p.release, { opacity: 1 }).to(tl.leaveStart, tx(0)).to(tl.leaveEnd, tx(exit), EXIT).jump(tl.leaveEnd + 0.01, { opacity: 0, ...tx(0) });
    out[`pl${i}`] = placed.close(tl.duration, `pl${i}`);
  }

  // The marks of the belts move with what they carry, with the same easing.
  const leaving = new Track(dash(0));
  leaving.to(tl.leaveStart).to(tl.leaveEnd, dash(-exit), EXIT).jump(tl.leaveEnd + 0.01, dash(0));
  out.mb = leaving.close(tl.duration, 'mb');
  const arriving = new Track(dash(0));
  arriving.to(tl.arrivalStart).to(tl.arrivalEnd, dash(-arrive), OUT).jump(tl.arrivalEnd + 0.01, dash(0));
  out.mf = arriving.close(tl.duration, 'mf');
  return out;
}

function keyframes(name: string, track: Track, duration: number): string {
  const lines = track.keyframes.map((k) => {
    const declarations = Object.entries(k.props).map(([prop, value]) => `${prop}:${value}`).join(';');
    return `${((k.t / duration) * 100).toFixed(3)}%{${declarations};animation-timing-function:${k.ease}}`;
  });
  return `@keyframes cs-${name} {\n${lines.join('\n')}\n}`;
}

// What the file src/scene.css holds.
export function sceneCss(): string {
  if (SCENE.exit % DASH_PERIOD || SCENE.arrive % DASH_PERIOD) throw new Error('the belts must move a whole number of dashes');
  const tl = timeline();
  const all = tracks(tl);
  const names = Object.keys(all);
  const hidden = names.filter((name) => /^(dk|crg|cr|sl)\d$/.test(name)).map((name) => `.cs-${name}`);
  return `/* Generated by scripts/make-scene.mjs from src/lib/scene-css.ts. Do not edit. */
/* The loading scene: one cycle builds one container. See CargoScene. */
.cs-an { animation-duration: ${tl.duration.toFixed(3)}s; animation-iteration-count: infinite; animation-timing-function: linear; }
${names.map((name) => `.cs-${name} { animation-name: cs-${name}; }`).join('\n')}

/* Without animation (reduced motion) the scene shows the finished container on the belt. */
${hidden.join(', ')} { opacity: 0; }
.cs-sway { transform-origin: 0 0; }
.cs-cable { transform-box: fill-box; transform-origin: 50% 0; transform: ${String(cable(0).transform)}; }
@media (prefers-reduced-motion: reduce) {
  .cs-an { animation: none; }
}

${names.map((name) => keyframes(name, all[name], tl.duration)).join('\n')}
`;
}
