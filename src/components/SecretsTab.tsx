// "Secrets" tab: credentials an image carries. The environment and the build
// history are read at once, with no layer downloaded. The files need every
// layer, read by the same indexer the other tabs use, which also looks for
// secrets and keeps only a masked sample of each.
import { FileIcon, HistoryIcon, KeyIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { mergeLayers } from '../lib/fs';
import type { Step } from '../lib/image';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { ImageRef } from '../lib/ref';
import { SEVERITIES, countBySeverity, fileFindings, maskInstruction, sortFindings, withPresence } from '../lib/secrets';
import type { Finding, FindingSource, Severity } from '../lib/secrets';
import { FilePreview } from './FilePreview';
import { LayerLink } from './LayerLink';
import { LayersGate } from './LayersGate';
import type { ReadyState } from './LayersGate';
import { opKind } from './op';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';
import { plural } from '../lib/plural';

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  steps: readonly Step[];
  // What the environment and the build history hold, found without any layer.
  base: readonly Finding[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  // The file a finding opened in the viewer, if any. The page keeps it in the address.
  open: OpenFile | null;
  onOpen: (open: OpenFile | null) => void;
  onOpenLayer: (index: number) => void;
  onHistory: (path: string) => void;
}

// A file of a layer, and the line to mark in it (0 for none).
export interface OpenFile {
  layer: number;
  path: string;
  line: number;
}

export function SecretsTab({ image, owners, steps, base, store, states, active, open, onOpen, onOpenLayer, onHistory }: Props) {
  const report = { image, owners, steps, base, open, onOpen, onOpenLayer, onHistory };
  // An image with no layers (a config only image) still has an environment.
  if (!owners.length) return <Report {...report} layers={[]} status={null} />;
  // The same component in both branches, so what the person chose stays when
  // the layers arrive and the findings in the files join the list.
  return (
    <LayersGate
      owners={owners}
      store={store}
      states={states}
      active={active}
      purpose="Looking for secrets in the files"
      partial={(status) => <Report {...report} layers={null} status={status} />}
    >
      {(layers) => <Report {...report} layers={layers} status={null} />}
    </LayersGate>
  );
}

const PAGE = 100;

export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const SOURCES: MenuOption[] = [
  { value: 'all', label: 'All sources', buttonLabel: <span><span className="muted">Source:</span> All</span> },
  { value: 'env', label: 'Environment', buttonLabel: <span><span className="muted">Source:</span> Environment</span> },
  { value: 'history', label: 'Build history', buttonLabel: <span><span className="muted">Source:</span> Build history</span> },
  { value: 'file', label: 'Files', buttonLabel: <span><span className="muted">Source:</span> Files</span> },
];

const searchable = (f: Finding): string => [f.title, f.name, f.path, f.snippet, f.rule].filter(Boolean).join(' ').toLowerCase();

function Report({ image, owners, steps, base, layers, status, open, onOpen, onOpenLayer, onHistory }: Omit<Props, 'store' | 'states' | 'active'> & { layers: readonly ReadyState[] | null; status: ReactNode }) {
  const [text, setText] = useState('');
  const [source, setSource] = useState('all');
  const [severities, setSeverities] = useState<ReadonlySet<Severity>>(new Set());
  const [onlyFinal, setOnlyFinal] = useState(false);

  // Whether a file is still there needs the merged filesystem, which is only
  // worth building when some file has a finding.
  const all = useMemo(() => {
    const files = layers ? fileFindings(layers) : [];
    return sortFindings([...base, ...(files.length && layers ? withPresence(files, mergeLayers(layers).tree) : files)]);
  }, [base, layers]);

  const counts = useMemo(() => countBySeverity(all), [all]);
  const needle = text.trim().toLowerCase();
  const shown = useMemo(
    () => all.filter((f) =>
      (source === 'all' || f.source === source) &&
      (!severities.size || severities.has(f.severity)) &&
      (!onlyFinal || f.presence === 'final' || f.presence === null) &&
      (!needle || searchable(f).includes(needle))),
    [all, source, severities, onlyFinal, needle],
  );
  const gone = useMemo(() => all.filter((f) => f.presence === 'replaced' || f.presence === 'deleted').length, [all]);

  const toggleSeverity = (severity: Severity) => setSeverities((current) => {
    const next = new Set(current);
    if (!next.delete(severity)) next.add(severity);
    return next;
  });

  const step = (f: Finding): Step | undefined => (f.step === null ? undefined : steps[f.step - 1]);
  const owner = (layer: number | null): OwnerStep | undefined => (layer === null ? undefined : owners[layer]);
  // The viewer is open while the address names a file of a layer this image has.
  const preview = open && owners[open.layer] ? { layer: owners[open.layer].layer, path: open.path, line: open.line } : null;

  return (
    <div>
      <div className="notes">
        <p className="muted">
          Credentials the image carries, found in its environment variables, in the commands that built it and in its files. It looks for known token formats, private keys,
          and settings whose name says password or secret, so it misses what it does not know and it can flag something harmless. Values are masked here and nothing leaves your browser.
        </p>
        <p className="muted">
          Anyone who pulls the image gets every layer: a secret that a later step deletes or replaces is still in the layer that wrote it.
        </p>
      </div>
      {all.length > 0 && (
        <div className="toolbar">
          <div className="input-wrap">
            <SearchIcon size={16} />
            <input className="input" type="search" placeholder="Filter by name, path or rule" aria-label="Filter secrets" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <SelectMenu ariaLabel="Source" value={source} options={SOURCES} onChange={setSource} />
          {gone > 0 && (
            <label className="check">
              <input type="checkbox" checked={onlyFinal} onChange={(e) => setOnlyFinal(e.target.checked)} />
              Only what is in the final image ({(all.length - gone).toLocaleString()})
            </label>
          )}
        </div>
      )}
      {all.length > 0 && (
        <div className="chips" role="group" aria-label="Severity">
          {SEVERITIES.filter((s) => counts[s] > 0).map((s) => (
            <button key={s} className="chip" aria-pressed={severities.has(s)} onClick={() => toggleSeverity(s)}>
              {SEVERITY_LABEL[s]} <span className="count">{counts[s].toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
      <div className="box">
        <div className="box-head">
          <KeyIcon size={16} />
          <h2>
            {all.length
              ? `${plural(shown.length, 'finding', 'findings')}${shown.length < all.length ? ` of ${all.length.toLocaleString()}` : ''}`
              : layers ? 'No secrets found' : 'Nothing found yet'}
          </h2>
          {!layers && <span className="muted">environment and build history, files still to read</span>}
        </div>
        {all.length === 0 && layers && (
          <p className="empty">cargopeek found nothing it recognises. That is not proof there are no secrets: it knows the patterns listed in the documentation, no more.</p>
        )}
        {all.length === 0 && !layers && <p className="empty">The environment and the build history are clean. The files are next.</p>}
        {all.length > 0 && shown.length === 0 && <p className="empty">No finding matches.</p>}
        {shown.length > 0 && (
          <List
            key={`${source}|${[...severities].join()}|${onlyFinal}|${needle}`}
            findings={shown}
            stepOf={step}
            ownerOf={owner}
            onOpenLayer={onOpenLayer}
            onView={(f) => { if (f.layer !== null && owner(f.layer) && f.path) onOpen({ layer: f.layer, path: f.path, line: f.line }); }}
            onHistory={onHistory}
          />
        )}
      </div>
      {status}
      {preview && <FilePreview key={preview.path} image={image} layer={preview.layer} path={preview.path} line={preview.line} onHistory={onHistory} onClose={() => onOpen(null)} />}
    </div>
  );
}

function List({ findings, stepOf, ownerOf, onOpenLayer, onView, onHistory }: {
  findings: readonly Finding[];
  stepOf: (f: Finding) => Step | undefined;
  ownerOf: (layer: number | null) => OwnerStep | undefined;
  onOpenLayer: (index: number) => void;
  onView: (f: Finding) => void;
  onHistory: (path: string) => void;
}) {
  const [visible, setVisible] = useState(PAGE);
  const rows = findings.slice(0, visible);
  return (
    <>
      <ul className="vuln-list">
        {rows.map((f) => (
          <li key={f.key}>
            <Row finding={f} step={stepOf(f)} owner={ownerOf(f.layer)} onOpenLayer={onOpenLayer} onView={() => onView(f)} onHistory={onHistory} />
          </li>
        ))}
      </ul>
      {rows.length < findings.length && (
        <div className="list-foot">
          <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, findings.length - rows.length)} more</button>
          <span>{rows.length.toLocaleString()} of {findings.length.toLocaleString()}</span>
        </div>
      )}
    </>
  );
}

const PRESENCE: Record<'replaced' | 'deleted', Record<FindingSource, string>> = {
  replaced: { env: 'Replaced by a later step', history: 'Replaced by a later step', file: 'Rewritten by a later layer' },
  deleted: { env: 'Removed by a later step', history: 'Removed by a later step', file: 'Deleted by a later layer' },
};

// Instructions are shown with the secrets in them masked: the finding says
// where one is, and the line that holds it must not give it away.
// `bare` leaves the instruction out, for a row that already says what it is about.
export function StepRef({ step, bare = false }: { step: Step; bare?: boolean }) {
  const args = maskInstruction(step.op, step.args);
  return (
    <span className="step-ref" title={`Step ${step.number}: ${step.op} ${args}`}>
      <span className="badge">{step.number}</span>
      <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
      {!bare && <code>{args}</code>}
    </span>
  );
}

function Row({ finding: f, step, owner, onOpenLayer, onView, onHistory }: {
  finding: Finding;
  step: Step | undefined;
  owner: OwnerStep | undefined;
  onOpenLayer: (index: number) => void;
  onView: () => void;
  onHistory: (path: string) => void;
}) {
  return (
    <div className="vuln-row secret-row">
      <div className="vuln-main">
        <div className="vuln-head">
          <span className={`label sev sev-${f.severity}`}>{SEVERITY_LABEL[f.severity]}</span>
          <span className="vuln-title">{f.title}</span>
          {f.sample && <span className="label" title="The path looks like a test, an example or documentation, so the severity is lowered.">Test or example</span>}
        </div>
        <div className="where">
          {f.source === 'env' && (
            <>
              <span className="where-place">
                <span className="muted">Variable</span>
                <code className="where-name" title={f.name ?? undefined}>{f.name}</code>
              </span>
              <span className="where-step">
                {step ? <><span className="where-verb">set in</span><StepRef step={step} bare /></> : <span className="muted">set by the base image</span>}
              </span>
            </>
          )}
          {f.source === 'history' && step && (
            <>
              <span className="where-place"><span className="muted">Build step</span></span>
              <span className="where-step">
                <span className="where-verb">run in</span>{owner ? <LayerLink step={owner} args={maskInstruction(owner.op, owner.args)} onOpen={() => onOpenLayer(owner.layer.index)} /> : <StepRef step={step} />}
              </span>
            </>
          )}
          {f.source === 'file' && (
            <>
              <span className="where-place">
                <code className="where-name" title={`/${f.path}`}>/{f.path}</code>
                {f.line > 0 && <span className="muted where-version">line {f.line.toLocaleString()}</span>}
              </span>
              {owner && <span className="where-step"><span className="where-verb">written in</span><LayerLink step={owner} args={maskInstruction(owner.op, owner.args)} onOpen={() => onOpenLayer(owner.layer.index)} /></span>}
            </>
          )}
        </div>
      </div>
      <div className="vuln-side">
        {(f.presence === 'replaced' || f.presence === 'deleted') && (
          <span className="label label-attention" title="Still readable in the layer that wrote it: anyone who pulls the image gets every layer.">{PRESENCE[f.presence][f.source]}</span>
        )}
        {f.source === 'file' && f.path && (
          <span className="secret-actions">
            <button type="button" className="btn btn-sm" onClick={onView} disabled={!owner}><FileIcon size={16} /> View file</button>
            <button type="button" className="btn btn-sm" onClick={() => onHistory(f.path!)}><HistoryIcon size={16} /> History</button>
          </span>
        )}
      </div>
      {f.snippet && <code className="secret-snippet">{f.snippet}</code>}
    </div>
  );
}
