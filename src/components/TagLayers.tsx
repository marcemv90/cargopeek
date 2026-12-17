// The build of two tags, step by step: the steps lined up on what each one does, with
// those that were added, removed, changed or rebuilt marked. No layer is read for it:
// the history and the layer sizes come with the manifest and the config.
import { useMemo, useState } from 'react';
import { inlineDiff } from '../lib/diff';
import type { Segment } from '../lib/diff';
import { formatSize } from '../lib/image';
import type { Step } from '../lib/image';
import { changedSteps } from '../lib/layerdiff';
import type { LayersDiff, StepPair, StepStatus } from '../lib/layerdiff';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { opKind } from './op';

const PAGE = 100;
const STATUSES: StepStatus[] = ['changed', 'rebuilt', 'added', 'removed', 'same'];
const LABEL: Record<StepStatus, string> = { changed: 'Changed', rebuilt: 'Rebuilt', added: 'Added', removed: 'Removed', same: 'Unchanged' };
const MEANING: Record<StepStatus, string> = {
  same: 'The same instruction and the same layer',
  rebuilt: 'The same instruction, but it wrote another layer: its result changed',
  changed: 'The instruction is different from the one it replaces',
  added: 'Only the new image has this step',
  removed: 'Only the old image has this step',
};

// The text of a step with the part that differs from the other side marked.
function Args({ text, parts, kind }: { text: string; parts?: readonly Segment[]; kind: 'del' | 'add' }) {
  if (!parts) return <code title={text}>{text}</code>;
  return (
    <code title={text}>
      {parts.map((part, i) => (part.changed ? <span key={i} className={`word is-${kind}`}>{part.text}</span> : part.text))}
    </code>
  );
}

// `kind` also says which image it is: on a narrow screen the two sides stack and carry a word.
function Side({ step, parts, kind, missing }: { step: Step | null; parts?: readonly Segment[]; kind: 'del' | 'add'; missing: string }) {
  const side = <span className="layer-side-label muted">{kind === 'del' ? 'Before' : 'After'}</span>;
  if (!step) return <div className="layer-side is-empty">{side}<span className="muted">{missing}</span></div>;
  return (
    <div className="layer-side">
      {side}
      <span className="badge">{step.number}</span>
      <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
      <Args text={step.args} parts={parts} kind={kind} />
      {step.layer && <span className="step-size">{formatSize(step.layer.size)}</span>}
    </div>
  );
}

function Row({ pair }: { pair: StepPair }) {
  const marks = pair.status === 'changed' && pair.before && pair.after ? inlineDiff(pair.before.args, pair.after.args) : null;
  return (
    <li className={`layer-row is-${pair.status}`}>
      <span className={`change ${pair.status}`} title={MEANING[pair.status]}>{LABEL[pair.status].toLowerCase()}</span>
      <Side step={pair.before} parts={marks?.before} kind="del" missing="not in the old image" />
      <Side step={pair.after} parts={marks?.after} kind="add" missing="not in the new image" />
    </li>
  );
}

export function TagLayers({ diff, from, to }: { diff: LayersDiff; from: ImageRef; to: ImageRef }) {
  const [status, setStatus] = useState<StepStatus | 'differ'>('differ');
  const [visible, setVisible] = useState(PAGE);
  const differing = changedSteps(diff);
  const rows = useMemo(
    () => diff.pairs.filter((p) => (status === 'differ' ? p.status !== 'same' : p.status === status)),
    [diff, status],
  );
  const page = rows.slice(0, visible);
  const [before, after] = diff.size;

  return (
    <section aria-label="Layers">
      <div className="toolbar">
        <h2 className="section-title">Build steps</h2>
        <span className="muted">
          {differing.toLocaleString()} of {diff.pairs.length.toLocaleString()} {diff.pairs.length === 1 ? 'step differs' : 'steps differ'}
          {' · '}{diff.sharedLayers.toLocaleString()} {diff.sharedLayers === 1 ? 'layer is' : 'layers are'} in both
          {' · '}{formatSize(before)} to {formatSize(after)}
        </span>
      </div>
      <div className="chips" role="group" aria-label="Kind of change">
        <button className="chip" aria-pressed={status === 'differ'} onClick={() => { setStatus('differ'); setVisible(PAGE); }}>
          Differences <span className="count">{differing.toLocaleString()}</span>
        </button>
        {STATUSES.filter((id) => diff.counts[id] > 0).map((id) => (
          <button key={id} className="chip" title={MEANING[id]} aria-pressed={status === id} onClick={() => { setStatus(id); setVisible(PAGE); }}>
            {LABEL[id]} <span className="count">{diff.counts[id].toLocaleString()}</span>
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="box">
          <p className="empty">
            {diff.pairs.length === 0
              ? 'Neither image has a history to compare.'
              : status === 'differ' ? 'The two images were built from the same steps and hold the same layers.' : 'No step is in this group.'}
          </p>
        </div>
      ) : (
        <div className="box">
          <div className="layer-row layer-head" aria-hidden="true">
            <span />
            <span className="mono" title={formatRef(from)}>{formatRef(from)}</span>
            <span className="mono" title={formatRef(to)}>{formatRef(to)}</span>
          </div>
          <ul className="layer-list">
            {page.map((pair, i) => <Row key={`${pair.before?.number ?? '-'}:${pair.after?.number ?? '-'}:${i}`} pair={pair} />)}
          </ul>
          {rows.length > page.length && (
            <div className="list-foot">
              <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, rows.length - page.length)} more</button>
              <span>Showing {page.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
