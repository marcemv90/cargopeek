// The picture next to the loading progress: a tower crane takes a grey container
// apart, one layer at a time, and builds it again on the belt to the right,
// where the layers have the colours of the application icon. Then the belt
// carries the container away and the next one arrives. Decorative: the numbers
// next to it say how far the work is.
//
// The geometry is in lib/scene.ts, the keyframes in scene.css (npm run scene).
// All of it is CSS, which the strict CSP allows: the attributes below are
// presentation attributes, not style, and nothing here comes from the registry.
import { memo } from 'react';
import { CABLE_MAX, LAYER, PIVOT_Y, POSTS, SCENE, SLING, SLING_HEIGHT, crane, layerY } from '../lib/scene';
import '../scene.css';

const { width, height, ground, floor, dockX, beltX, feederEnd, beltStart, cableMin } = SCENE;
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

export const CargoScene = memo(function CargoScene() {
  return (
    <svg className="cargo-scene" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" focusable="false">
      <g className="cs-crane">
        <path d={frame.lines} />
        {frame.boxes.map(([x, y, w, h]) => <rect key={x} className="cs-solid" x={x} y={y} width={w} height={h} />)}
      </g>
      <rect className="cs-belt" x={-20} y={ground} width={feederEnd + 20} height={9} rx={4.5} />
      <rect className="cs-belt" x={beltStart} y={ground} width={width - beltStart + 30} height={9} rx={4.5} />
      <path className={`cs-mark ${animated('mf')}`} d={`M-10 ${ground + 4.5}H${feederEnd - 8}`} />
      <path className={`cs-mark ${animated('mb')}`} d={`M${beltStart + 8} ${ground + 4.5}H${width + 20}`} />
      <rect className="cs-floor" x={0} y={floor} width={width} height={height - floor} />
      {POSTS.map((x) => <rect key={x} className="cs-floor" x={x} y={ground + 9} width={4} height={floor - ground - 9} />)}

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
    </svg>
  );
});
