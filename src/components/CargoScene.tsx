// The picture next to the loading progress: a tower crane takes a grey container
// apart, one layer at a time, and builds it again on the belt to the right,
// where the layers have the colours of the application icon. Then the belt
// carries the container away and the next one arrives. The picture is also the
// progress bar: the belts have a rail that fills from left to right and the
// operator's cab shows the percentage. It is hidden from assistive technology;
// the page keeps a real progress bar for them (LoadProgress).
//
// The geometry is in lib/scene.ts, the keyframes in scene.css (npm run scene).
// All of it is CSS, which the strict CSP allows: the attributes below are
// presentation attributes, not style, and nothing here comes from the registry.
// The only `style` is a number computed here (the scale of the rail, the offset
// of the ring), set by React through the CSSOM.
import { memo } from 'react';
import { CAB, CABLE_MAX, LAYER, PIVOT_Y, POSTS, RAIL, SCENE, SLING, SLING_HEIGHT, crane, layerY, railFill } from '../lib/scene';
import '../scene.css';

const { width, height, ground, beltHeight, floor, dockX, beltX, feederEnd, beltStart, cableMin } = SCENE;
const clamp = (v: number): number => Math.max(0, Math.min(100, Number.isFinite(v) ? v : 0));
const frame = crane();
const levels = [0, 1, 2] as const;
const animated = (name: string): string => `cs-an cs-${name}`;
const round = (v: number): number => Math.round(v * 100) / 100;

// One layer centred on the middle of its top face. `tone` is the colour index
// of the icon (0 blue, 1 green, 2 purple) or `source` for the grey look it has
// before it is read.
function Layer({ tone }: { tone: 0 | 1 | 2 | 'source' }) {
  return (
    <g className={tone === 'source' ? 'cs-source' : `cs-tone-${tone}`}>
      <path className="cs-right" d={LAYER.right} />
      <path className="cs-left" d={LAYER.left} />
      <path className="cs-top" d={LAYER.top} />
      <path className="cs-edge" d={LAYER.edge} />
    </g>
  );
}

// The crane, the belts and the floor.
const Backdrop = memo(function Backdrop() {
  return (
    <>
      <g className="cs-crane">
        <path d={frame.lines} />
        {frame.boxes.map(([x, y, w, h]) => <rect key={x} className="cs-solid" x={x} y={y} width={w} height={h} />)}
      </g>
      <rect className="cs-belt" x={-20} y={ground} width={feederEnd + 20} height={beltHeight} rx={beltHeight / 2} />
      <rect className="cs-belt" x={beltStart} y={ground} width={width - beltStart + 30} height={beltHeight} rx={beltHeight / 2} />
      <path className={`cs-mark ${animated('mf')}`} d={`M-10 ${ground + 3.6}H${feederEnd - 8}`} />
      <path className={`cs-mark ${animated('mb')}`} d={`M${beltStart + 8} ${ground + 3.6}H${width + 20}`} />
      <rect className="cs-floor" x={0} y={floor} width={width} height={height - floor} />
      {POSTS.map((x) => <rect key={x} className="cs-floor" x={x} y={ground + beltHeight} width={4} height={floor - ground - beltHeight} />)}
    </>
  );
});

// The layers and what carries them.
const Load = memo(function Load() {
  return (
    <>
      {/* The container waiting at the dock, bottom layer first. */}
      {levels.map((level) => (
        <g key={level} className={animated(`dk${level}`)}>
          <g transform={`translate(${dockX} ${round(layerY(level))})`}><Layer tone="source" /></g>
        </g>
      ))}
      {/* The layers on the belt. */}
      {levels.map((level) => (
        <g key={level} className={animated(`pl${level}`)}>
          <g transform={`translate(${beltX} ${round(layerY(level))})`}><Layer tone={level} /></g>
        </g>
      ))}

      {/* Trolley, cable and hook. The load hangs from a point under the trolley and sways around it. */}
      <g className={animated('tr')}>
        <g transform={`translate(${dockX} ${round(PIVOT_Y)})`}>
          <rect className="cs-trolley" x={-11} y={-7} width={22} height={7} rx={1.5} />
          <g className={`${animated('sw')} cs-sway`}>
            <line className={`cs-cable ${animated('cb')}`} x1={0} y1={0} x2={0} y2={round(CABLE_MAX)} />
            <g transform={`translate(0 ${cableMin})`}>
              <g className={animated('dr')}>
                {levels.map((i) => (
                  <g key={i}>
                    <g className={animated(`crg${i}`)}><g transform={`translate(0 ${round(SLING_HEIGHT)})`}><Layer tone="source" /></g></g>
                    <g className={animated(`cr${i}`)}><g transform={`translate(0 ${round(SLING_HEIGHT)})`}><Layer tone={i} /></g></g>
                  </g>
                ))}
                {levels.map((i) => <path key={i} className={`cs-rope ${animated(`sl${i}`)}`} d={SLING} />)}
                <rect className="cs-hook" x={-4} y={-3} width={8} height={6} rx={1.5} />
              </g>
            </g>
          </g>
        </g>
      </g>
    </>
  );
});

// Both stretches of the rail: the groove, and the progress filling it. The fill
// is a full length bar scaled from its left end, so it can slide (a transition on
// `transform`) and needs no geometry per update. The scale goes through the style
// property, which the CSP allows for a number we compute.
function Rail({ percent }: { percent: number }) {
  const fill = railFill(percent);
  return (
    <g>
      {(['feeder', 'exit'] as const).map((part) => (
        <g key={part}>
          <rect className="cs-groove" x={RAIL[part].x} y={RAIL.y} width={RAIL[part].length} height={RAIL.height} rx={RAIL.height / 2} />
          <rect className="cs-fill" x={RAIL[part].x} y={RAIL.y} width={RAIL[part].length} height={RAIL.height} style={{ transform: `scaleX(${round(fill[part])})` }} />
        </g>
      ))}
    </g>
  );
}

// The cab: a round window with a ring that fills as the work goes, and the
// percentage inside.
function Cab({ percent }: { percent: number }) {
  const value = clamp(percent);
  return (
    <g>
      <circle className="cs-cab" cx={CAB.cx} cy={CAB.cy} r={CAB.r} />
      <circle className="cs-ring-track" cx={CAB.cx} cy={CAB.cy} r={CAB.ring} />
      <circle
        className="cs-ring"
        cx={CAB.cx}
        cy={CAB.cy}
        r={CAB.ring}
        pathLength={100}
        transform={`rotate(-90 ${CAB.cx} ${CAB.cy})`}
        style={{ strokeDashoffset: round(100 - value) }}
      />
      {/* Three digits are set smaller to stay inside the ring. */}
      <text className={`cs-cab-text${value >= 100 ? ' is-full' : ''}`} x={CAB.cx} y={CAB.cy} dy=".35em">{Math.floor(value)}%</text>
    </g>
  );
}

// `percent` is 0 to 100.
export function CargoScene({ percent }: { percent: number }) {
  return (
    <svg className="cargo-scene" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <Backdrop />
      <Rail percent={percent} />
      <Load />
      <Cab percent={percent} />
    </svg>
  );
}
