import { formatSize } from '../lib/image';
import type { Step } from '../lib/image';

export function LayersTab({ steps, onOpenLayer }: { steps: Step[]; onOpenLayer: (index: number) => void }) {
  const max = Math.max(1, ...steps.map((s) => s.layer?.size || 0));
  return (
    <ol className="layers">
      {steps.map((s) => (
        <li key={s.number}>
          <details>
            <summary>
              <span className="badge">{s.number}</span>
              <span className={`op ${s.op.toLowerCase()}`}>{s.op}</span>
              <code>{s.args}</code>
              <span className="num muted">{s.layer ? formatSize(s.layer.size) : ''}</span>
              {s.layer ? <meter max={max} value={s.layer.size} /> : <span />}
            </summary>
            <pre>{`${s.op} ${s.args}`}</pre>
            {s.layer && <p className="mono muted">{s.layer.digest}</p>}
            {s.layer && <button onClick={() => onOpenLayer(s.layer!.index)}>View files changed</button>}
          </details>
        </li>
      ))}
    </ol>
  );
}
