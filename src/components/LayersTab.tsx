import { ChevronRightIcon, FileDirectoryIcon, PackageIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { ownerIds, ownerLabel } from '../lib/accounts';
import type { Accounts } from '../lib/accounts';
import type { BasesState } from '../hooks/useBaseImages';
import { assignSteps, baseName } from '../lib/bases';
import type { BaseGroup } from '../lib/bases';
import { accountsOf } from '../lib/fs';
import { plural } from '../lib/plural';
import { DOCKERFILE_NAME, toDockerfile } from '../lib/dockerfile';
import { formatSize } from '../lib/image';
import type { Step } from '../lib/image';
import type { LayerState, LayerStore } from '../lib/layer-store';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { summarizeLayer } from '../lib/summary';
import { imageLink } from '../links';
import { opKind } from './op';
import { CopyButton } from './ui/CopyButton';
import { CopyTextButton } from './ui/CopyTextButton';
import { ProgressBar } from './ui/ProgressBar';

// Layers up to this size are analyzed as soon as they are opened. Bigger ones
// wait for a click, because every byte goes through the gateway.
const AUTO_ANALYZE_BELOW = 2e6;

interface Props {
  steps: Step[];
  store: LayerStore | null;
  states: readonly LayerState[];
  bases: BasesState;
  image: ImageRef;
  onOpenLayer: (index: number) => void;
}

export function LayersTab({ steps, store, states, bases, image, onOpenLayer }: Props) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  // Groups of the timeline that are folded away, by position.
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const groups = bases.status === 'done' ? bases.groups : null;
  const placement = useMemo(() => (groups ? assignSteps(steps, groups) : null), [steps, groups]);
  const max = Math.max(1, ...steps.map((s) => s.layer?.size || 0));
  // Names for owners come from whichever layers are loaded, so they can fill in as more load.
  const accounts = useMemo(() => accountsOf(states.map((s) => (s.status === 'ready' ? s : undefined))), [states]);
  const pending = useMemo(
    () => steps.filter((s) => s.layer && (states[s.layer.index]?.status === 'idle' || states[s.layer.index]?.status === 'error')),
    [steps, states],
  );
  const pendingBytes = pending.reduce((sum, s) => sum + s.layer!.size, 0);
  const layerCount = steps.filter((s) => s.layer).length;

  const toggle = (step: Step) => {
    const next = new Set(open);
    if (next.has(step.number)) {
      next.delete(step.number);
    } else {
      next.add(step.number);
      const layer = step.layer;
      if (layer && layer.size <= AUTO_ANALYZE_BELOW && states[layer.index]?.status === 'idle') store?.load(layer.index);
    }
    setOpen(next);
  };

  const renderStep = (step: Step) => (
    <StepCard
      key={step.number}
      step={step}
      max={max}
      isOpen={open.has(step.number)}
      state={step.layer ? states[step.layer.index] : undefined}
      accounts={accounts}
      store={store}
      onToggle={() => toggle(step)}
      onOpenLayer={onOpenLayer}
    />
  );

  return (
    <div>
      <div className="toolbar">
        <p className="muted grow">
          {steps.length === layerCount
            ? `${plural(steps.length, 'step', 'steps')}.`
            : `${plural(steps.length, 'step', 'steps')}, ${layerCount.toLocaleString()} of them ${layerCount === 1 ? 'writes' : 'write'} a layer.`}
          {' '}Open one to see what it adds to the filesystem.
          {bases.status === 'working' && <span className="lookup"><span className="spinner" /> Looking for base images...</span>}
        </p>
        <CopyTextButton label="Copy as Dockerfile" text={() => toDockerfile(steps, formatRef(image))} fileName={DOCKERFILE_NAME} fileType="text/plain" size="md" />
        {pending.length > 0 && (
          <button className="btn" disabled={!store} title="Downloads every layer that is still pending and reads it in your browser. Nothing is uploaded." onClick={() => store?.loadAll()}>
            Read all layers ({formatSize(pendingBytes)})
          </button>
        )}
      </div>
      {groups && placement ? (
        <ol className="base-groups">
          {groups.map((group, gi) => {
            const members = steps.filter((_, i) => placement[i] === gi);
            const isFolded = folded.has(gi);
            return (
              <li key={gi} className={`base-group${group.base ? '' : ' is-own'}`}>
                <BaseHeader
                  group={group}
                  image={image}
                  steps={members}
                  isFolded={isFolded}
                  onToggle={() => setFolded((prev) => { const next = new Set(prev); if (!next.delete(gi)) next.add(gi); return next; })}
                />
                {!isFolded && <ol className="timeline">{members.map(renderStep)}</ol>}
              </li>
            );
          })}
        </ol>
      ) : (
        <ol className="timeline">{steps.map(renderStep)}</ol>
      )}
    </div>
  );
}

// The title of a run of layers that come from one image: a base image, or
// what the image adds on top of them.
function BaseHeader({ group, image, steps, isFolded, onToggle }: { group: BaseGroup; image: ImageRef; steps: Step[]; isFolded: boolean; onToggle: () => void }) {
  const layers = steps.filter((s) => s.layer);
  const size = layers.reduce((sum, s) => sum + s.layer!.size, 0);
  const name = group.base ? baseName(group.base) : formatRef({ ...image, tag: null, digest: null });
  return (
    <div className="base-head">
      <button className="base-toggle" aria-expanded={!isFolded} onClick={onToggle}>
        <ChevronRightIcon className="chev" />
        <PackageIcon />
        <code>{name}</code>
      </button>
      <span className={`label ${group.base ? 'label-accent' : ''}`}>{group.base ? 'base image' : 'this image'}</span>
      <span className="muted base-meta">{layers.length} {layers.length === 1 ? 'layer' : 'layers'}, {formatSize(size)}</span>
      {group.base?.tag && <a className="base-link" href={`#${imageLink(baseName(group.base))}`}>Explore</a>}
    </div>
  );
}

function StepCard({ step, max, isOpen, state, accounts, store, onToggle, onOpenLayer }: {
  step: Step;
  max: number;
  isOpen: boolean;
  state: LayerState | undefined;
  accounts: Accounts;
  store: LayerStore | null;
  onToggle: () => void;
  onOpenLayer: (index: number) => void;
}) {
  const { layer } = step;
  return (
    <li className={`step${layer ? ' has-layer' : ''}`}>
      <div className={`step-card${isOpen ? ' is-open' : ''}`}>
        <button className="step-head" aria-expanded={isOpen} onClick={onToggle}>
          <span className="badge">{step.number}</span>
          <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
          <code title={step.args}>{step.args}</code>
          <span className="step-size" title={layer ? 'Size of the layer as the registry stores it, compressed' : undefined}>{layer ? formatSize(layer.size) : ''}</span>
          <span className="size-bar">{layer && <span style={{ width: `${(layer.size / max) * 100}%` }} />}</span>
          <ChevronRightIcon className="chev" />
        </button>
        {isOpen && (
          <div className="step-body">
            <pre className="command">{`${step.op} ${step.args}`}</pre>
            {layer ? (
              <>
                <p className="digest">
                  <code>{layer.digest}</code>
                  <CopyButton text={layer.digest} label="Copy digest" />
                </p>
                <LayerAdds size={layer.size} state={state} accounts={accounts} onAnalyze={() => store?.load(layer.index)} />
                <div className="step-actions">
                  <button className="btn" onClick={() => onOpenLayer(layer.index)}>
                    <FileDirectoryIcon /> Browse files
                  </button>
                </div>
              </>
            ) : (
              <p className="muted">This instruction only changes image metadata. It adds no files.</p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function LayerAdds({ size, state, accounts, onAnalyze }: { size: number; state: LayerState | undefined; accounts: Accounts; onAnalyze: () => void }) {
  if (!state || state.status === 'idle') {
    return (
      <div>
        <h3>What this layer adds</h3>
        <button className="btn btn-primary" onClick={onAnalyze}>Read this layer ({formatSize(size)})</button>
      </div>
    );
  }
  if (state.status === 'queued') {
    return (
      <div>
        <h3>What this layer adds</h3>
        <p className="status"><span className="spinner" /> Waiting for a free slot...</p>
      </div>
    );
  }
  if (state.status === 'loading') {
    return (
      <div>
        <h3>What this layer adds</h3>
        <p className="muted">Reading {formatSize(Math.min(state.received, size))} of {formatSize(size)}</p>
        <ProgressBar percent={size ? (state.received / size) * 100 : 0} label="Layer progress" active />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="error-box">
        <p>{state.message}</p>
        <button className="btn" onClick={onAnalyze}>Retry</button>
      </div>
    );
  }
  return <Summary entries={state.entries} accounts={accounts} />;
}

function Summary({ entries, accounts }: { entries: Extract<LayerState, { status: 'ready' }>['entries']; accounts: Accounts }) {
  const summary = useMemo(() => summarizeLayer(entries), [entries]);
  const topMax = Math.max(1, ...summary.topDirs.map((d) => d.bytes));
  const largestMax = Math.max(1, ...summary.largest.map((f) => f.size));
  const stats: { label: string; value: string; removed?: boolean }[] = [
    { label: 'Files', value: summary.files.toLocaleString() },
    { label: 'Directories', value: summary.dirs.toLocaleString() },
    { label: 'Links', value: summary.links.toLocaleString() },
    { label: 'Data written, uncompressed', value: formatSize(summary.bytes) },
  ];
  if (summary.removed || summary.cleared) {
    stats.push({ label: 'Paths removed', value: (summary.removed + summary.cleared).toLocaleString(), removed: true });
  }
  return (
    <div>
      <h3>What this layer adds</h3>
      <div className="stats">
        {stats.map((s) => (
          <div key={s.label} className={`stat${s.removed ? ' is-removed' : ''}`}>
            <strong>{s.value}</strong>
            <span>{s.label}</span>
          </div>
        ))}
      </div>
      {summary.files + summary.dirs + summary.links + summary.removed + summary.cleared === 0 ? (
        <p className="muted">This layer is empty.</p>
      ) : (
        <div className="cols">
          <div>
            <h3>Where it writes</h3>
            {!summary.topDirs.length && <p className="muted">No file data.</p>}
            <ul className="usage">
              {summary.topDirs.map((d) => (
                <li key={d.path}>
                  <code title={d.path}>{d.path === '/' ? '/ (root)' : `/${d.path}`}</code>
                  <span className="muted num">{formatSize(d.bytes)} in {d.files.toLocaleString()} {d.files === 1 ? 'file' : 'files'}</span>
                  <span className="meter"><span style={{ width: `${(d.bytes / topMax) * 100}%` }} /></span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Largest files</h3>
            {summary.largest.length ? (
              <ul className="usage">
                {summary.largest.map((f) => (
                  <li key={f.path}>
                    <code title={f.path}>{`/${f.path}`}</code>
                    <span className="muted num">{formatSize(f.size)}</span>
                    <span className="meter"><span style={{ width: `${(f.size / largestMax) * 100}%` }} /></span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No files with content.</p>
            )}
          </div>
        </div>
      )}
      {summary.owners.length > 0 && (
        <div>
          <h3>Owners</h3>
          <ul className="owners">
            {summary.owners.slice(0, 8).map((o) => (
              <li key={`${o.uid}:${o.gid}:${o.uname}:${o.gname}`} className="label" title={ownerIds(o)}>
                <code>{ownerLabel(o, accounts)}</code>
                <span>{o.count.toLocaleString()} {o.count === 1 ? 'entry' : 'entries'}</span>
              </li>
            ))}
            {summary.owners.length > 8 && <li className="muted">and {summary.owners.length - 8} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
