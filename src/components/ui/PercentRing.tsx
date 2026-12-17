// A ring that fills as the work goes, with the percentage inside. Decorative: the
// page keeps a real progress bar for assistive technology (LoadProgress). The
// offset goes through the style property, a number we compute, which the CSP allows.
const SIZE = 72;
const RADIUS = 30;

const clamp = (value: number): number => Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

export function PercentRing({ percent }: { percent: number }) {
  const value = clamp(percent);
  const centre = SIZE / 2;
  return (
    <svg className="ring" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
      <circle className="ring-track" cx={centre} cy={centre} r={RADIUS} />
      <circle
        className="ring-arc"
        cx={centre}
        cy={centre}
        r={RADIUS}
        pathLength={100}
        transform={`rotate(-90 ${centre} ${centre})`}
        style={{ strokeDashoffset: Math.round((100 - value) * 100) / 100 }}
      />
      {/* Three digits are set smaller to stay inside the ring. */}
      <text className={`ring-text${value >= 100 ? ' is-full' : ''}`} x={centre} y={centre} dy=".35em">{Math.floor(value)}%</text>
    </svg>
  );
}
