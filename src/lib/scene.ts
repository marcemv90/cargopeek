// Geometry of the loading scene shown while layers are read: a tower crane takes
// a container apart, one layer at a time, and builds it again on the belt to the
// right, which then carries it away. The layers are drawn like the application
// icon (scripts/make-icons.mjs). Pure data: CargoScene draws it and
// scene-css.ts animates it, so every number the two share lives here.

export const SCENE = {
  width: 330,
  height: 168,
  // Scale of a layer, which is 52.7 units wide in the icon.
  scale: 0.85,
  // Top of the belts, how thick they are, and the top of the floor under them.
  ground: 142,
  beltHeight: 11,
  floor: 158,
  // Where the container arrives and is taken apart, and where it is built again.
  dockX: 118,
  beltX: 250,
  feederEnd: 152,
  beltStart: 196,
  mastX: 40,
  // Shortest cable, when the hook is up.
  cableMin: 10,
  // How far the finished container goes, and how far the new one comes in. Both
  // are a whole number of DASH_PERIOD, so the marks of the belts move with them.
  exit: 112,
  arrive: 144,
} as const;

// The belts are drawn with a dashed line: a dash of 2 and a gap of 14.
export const DASH_PERIOD = 16;

const S = SCENE.scale;
const THICKNESS = 5;
// Vertical distance between two layers of a stack, as in the icon.
const PITCH = 9.54;
// Lowest point of a layer, under the centre of its top face.
const BOTTOM = (16.96 + THICKNESS) * S;
// Corners of the top face around its centre.
const CORNERS: ReadonlyArray<readonly [number, number]> = [[3.2, -16.97], [26.34, -10.81], [-3.2, 16.96], [-26.34, 10.81]];

const n = (v: number): string => String(Math.round(v * 100) / 100);
const point = ([x, y]: readonly [number, number]): string => `${n(x * S)} ${n(y * S)}`;
const poly = (pts: ReadonlyArray<readonly [number, number]>): string => `M${pts.map(point).join('L')}Z`;

export interface LayerPaths {
  right: string;
  left: string;
  top: string;
  // The vertical edge between the two sides.
  edge: string;
}

// One layer centred on the middle of its top face.
export const LAYER: LayerPaths = {
  right: poly([[26.34, -10.81], [-3.2, 16.96], [-3.2, 16.96 + THICKNESS], [26.34, -10.81 + THICKNESS]]),
  left: poly([[-26.34, 10.81], [-3.2, 16.96], [-3.2, 16.96 + THICKNESS], [-26.34, 10.81 + THICKNESS]]),
  top: poly(CORNERS),
  edge: `M${point([-3.2, 16.96])}L${point([-3.2, 16.96 + THICKNESS])}`,
};

// The sling that hangs a layer from the hook, hook at the origin.
export const SLING_HEIGHT = 24 * S;
export const SLING = CORNERS.map(([x, y]) => `M0 0L${n(x * S)} ${n(y * S + SLING_HEIGHT)}`).join('');

// Centre of the top face of the layer at `level` (0 is the bottom) of a stack
// standing on a belt.
export const layerY = (level: number): number => SCENE.ground - BOTTOM - PITCH * S * level;

// A layer carried over a full stack clears it by 6 units.
const stackTop = SCENE.ground - (16.96 + THICKNESS + 2 * PITCH + 16.97) * S;
const carryY = stackTop - 6 - BOTTOM;
// Hook, when up, and the point of the trolley it hangs from.
export const HOOK_UP = carryY - SLING_HEIGHT;
export const PIVOT_Y = HOOK_UP - SCENE.cableMin;
// How far the hook goes down to reach the layer at `level`.
export const hookDrop = (level: number): number => layerY(level) - SLING_HEIGHT - HOOK_UP;
// Longest cable: the one that reaches the bottom layer.
export const CABLE_MAX = SCENE.cableMin + hookDrop(0);

// Where the posts under the belts stand.
export const POSTS: readonly number[] = [2, SCENE.feederEnd - 50, SCENE.beltStart + 40];

// The operator's cab: a round window on the jib, against the mast, where the
// progress is written. Its centre is on the bottom chord of the jib.
export const CAB = { cx: SCENE.mastX + 8 + 17, cy: PIVOT_Y - 7, r: 17, ring: 14.2 } as const;

// The progress of the work, drawn along the lower lip of the two belts: a groove
// that the progress fills from left to right, first the feeder and then the belt
// that carries the finished container away. `x` and `length` are in picture
// units, short of both ends so the rounded end of a belt stays clear.
const RAIL_MARGIN = 6;
export const RAIL = {
  y: SCENE.ground + 6.3,
  height: 3.6,
  feeder: { x: RAIL_MARGIN, length: SCENE.feederEnd - 2 * RAIL_MARGIN },
  exit: { x: SCENE.beltStart + RAIL_MARGIN, length: SCENE.width - SCENE.beltStart - 2 * RAIL_MARGIN },
} as const;

// How much of each stretch of the rail a percentage fills, from 0 to 1. The two
// stretches are one bar: the feeder fills first, with the gap between them
// counting for nothing.
export function railFill(percent: number): { feeder: number; exit: number } {
  const share = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0)) / 100;
  const filled = share * (RAIL.feeder.length + RAIL.exit.length);
  const part = (length: number, from: number) => Math.max(0, Math.min(1, (filled - from) / length));
  return { feeder: part(RAIL.feeder.length, 0), exit: part(RAIL.exit.length, RAIL.feeder.length) };
}

export interface CraneDrawing {
  // Every line of the frame, as one path.
  lines: string;
  // Filled boxes: x, y, width, height.
  boxes: ReadonlyArray<readonly [number, number, number, number]>;
}

function zigzag(x0: number, x1: number, top: number, bottom: number, step: number): string {
  let d = `M${n(x0)} ${n(top)}`;
  for (let x = x0; x < x1 - 0.1; x += step) d += `L${n(x + step / 2)} ${n(bottom)}L${n(Math.min(x + step, x1))} ${n(top)}`;
  return d;
}

// The tower crane: a lattice mast on the left, a jib that reaches over the belt
// and a short one behind it with its counterweight.
export function crane(): CraneDrawing {
  const jibBottom = PIVOT_Y - 7;
  const jibTop = jibBottom - 10;
  const { floor, mastX } = SCENE;
  const [left, right] = [mastX - 8, mastX + 8];
  const [x0, x1, peak] = [2, 324, 2];
  let braces = `M${left} ${n(jibBottom)}`;
  let toRight = true;
  for (let y = jibBottom; y < floor - 1; y += 14) {
    braces += `L${toRight ? right : left} ${n(Math.min(y + 14, floor))}`;
    toRight = !toRight;
  }
  const lines = [
    `M${left} ${n(jibBottom)}L${left} ${floor}M${right} ${n(jibBottom)}L${right} ${floor}`,
    braces,
    `M${mastX - 7} ${n(jibTop)}L${mastX} ${peak}L${mastX + 7} ${n(jibTop)}`,
    `M${mastX} ${peak}L${x1} ${n(jibTop + 1)}M${mastX} ${peak}L${x0 + 2} ${n(jibTop + 1)}`,
    `M${x0} ${n(jibTop)}L${x1} ${n(jibTop)}M${x0} ${n(jibBottom)}L${x1} ${n(jibBottom)}`,
    zigzag(x0, x1, jibTop, jibBottom, 14),
  ].join('');
  return {
    lines,
    // The counterweight. The cab is round and drawn on top (CAB).
    boxes: [[x0 + 2, jibBottom + 2, 18, 15]],
  };
}
