import { CheckCircleFillIcon, DownloadIcon, XCircleFillIcon } from '@primer/octicons-react';
import { useThroughput } from '../hooks/useThroughput';
import type { OwnerStep } from '../hooks/useLayerStore';
import { formatSize } from '../lib/image';
import type { LayerState } from '../lib/layer-store';
import { formatDuration } from '../lib/throughput';
import { CargoScene } from './CargoScene';
import { opKind } from './op';
import { ProgressBar } from './ui/ProgressBar';

const receivedOf = (state: LayerState, size: number): number =>
  state.status === 'ready' ? size : state.status === 'loading' ? Math.min(state.received, size) : 0;

// Overall progress, speed and time left, plus one row per layer.
export function LoadProgress({ owners, states }: { owners: OwnerStep[]; states: readonly LayerState[] }) {
  const total = owners.reduce((sum, s) => sum + s.layer.size, 0);
  const received = owners.reduce((sum, s, i) => sum + receivedOf(states[i], s.layer.size), 0);
  const done = states.filter((s) => s.status === 'ready').length;
  const speed = useThroughput(received);
  const percent = total ? (received / total) * 100 : 0;
  const left = speed ? formatDuration((total - received) / speed) : '';

  return (
    <section className="loadcard" aria-live="polite" aria-label="Reading layers">
      <div className="loadcard-head">
        <div className="loadcard-stage">
          <div className="loadcard-title">
            <DownloadIcon size={20} />
            <h2>Reading layers</h2>
            {/* The picture shows the percentage on wide screens. */}
            <span className="loadcard-pct">{Math.floor(percent)}%</span>
          </div>
          <CargoScene percent={percent} />
          {/* On wide screens the belt is the bar and this one is only for assistive technology. */}
          <div className="loadcard-bar">
            <ProgressBar size="lg" active percent={percent} label="Overall progress" />
          </div>
          <div className="loadcard-stats">
            <span><strong>{formatSize(received)}</strong> of {formatSize(total)}</span>
            <span><strong>{done}</strong> of {owners.length} layers</span>
            {speed ? <span><strong>{formatSize(speed)}/s</strong></span> : null}
            {left ? <span>{left} left</span> : null}
          </div>
        </div>
      </div>
      <ol className="loadcard-layers">
        {owners.map((step, i) => {
          const state = states[i];
          const got = receivedOf(state, step.layer.size);
          return (
            <li key={step.number} className={`loadrow is-${state.status}`}>
              <span className="loadrow-icon" aria-hidden>
                {state.status === 'ready' && <CheckCircleFillIcon className="text-success" />}
                {state.status === 'error' && <XCircleFillIcon className="text-danger" />}
                {state.status === 'loading' && <span className="spinner" />}
                {(state.status === 'queued' || state.status === 'idle') && <span className="dot" />}
              </span>
              <span className="badge">{step.number}</span>
              <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
              <code className="loadrow-cmd" title={step.args}>{step.args}</code>
              <span className="loadrow-size">{formatSize(step.layer.size)}</span>
              <ProgressBar
                size="sm"
                percent={step.layer.size ? (got / step.layer.size) * 100 : 100}
                label={`Layer ${step.number}`}
                active={state.status === 'loading'}
                done={state.status === 'ready'}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
