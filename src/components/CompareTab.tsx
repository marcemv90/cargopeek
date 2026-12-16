// "Compare" tab: what changed in the filesystem between the state after one
// layer and the state after another, and for each file how its contents differ.
import { ArrowSwitchIcon, FileDirectoryFillIcon, FileIcon, FileSymlinkFileIcon, HistoryIcon, SearchIcon, XIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import type { Accounts } from '../lib/accounts';
import { compareLayers, describeChange, formatDelta, sizeDeltaOf } from '../lib/compare';
import type { ChangeStatus, FileChange, FileState } from '../lib/compare';
import { accountsOf } from '../lib/fs';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { ImageRef } from '../lib/ref';
import { FileDiff } from './FileDiff';
import { LayersGate } from './LayersGate';
import type { ReadyState } from './LayersGate';
import { layerOptions } from './layerOptions';
import { SelectMenu } from './ui/SelectMenu';

// What the tab shows. Kept by the page so it survives switching tabs.
export interface CompareView {
  // 0-based layer indexes: the state after `from` against the state after `to`.
  from: number;
  to: number;
  status: ChangeStatus | 'all';
  query: string;
  // The path whose diff is open.
  open: string | null;
}

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  view: CompareView;
  onView: (view: CompareView) => void;
  onHistory: (path: string) => void;
}

const LIMIT = 1000;

export function CompareTab({ image, owners, store, states, active, view, onView, onHistory }: Props) {
  return (
    <LayersGate owners={owners} store={store} states={states} active={active} purpose="Comparing layers">
      {(layers) => <Comparer image={image} owners={owners} layers={layers} view={view} onView={onView} onHistory={onHistory} />}
    </LayersGate>
  );
}

const STATUSES: { id: ChangeStatus | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'added', label: 'Added' },
  { id: 'modified', label: 'Modified' },
  { id: 'deleted', label: 'Deleted' },
];

function Comparer({ image, owners, layers, view, onView, onHistory }: {
  image: ImageRef;
  owners: OwnerStep[];
  layers: readonly ReadyState[];
  view: CompareView;
  onView: (view: CompareView) => void;
  onHistory: (path: string) => void;
}) {
  const options = useMemo(() => layerOptions(owners), [owners]);
  const accounts = useMemo(() => accountsOf(layers), [layers]);
  const comparison = useMemo(() => compareLayers(layers, view.from, view.to), [layers, view.from, view.to]);
  const same = view.from === view.to;
  const from = owners[view.from];
  const to = owners[view.to];

  const matching = useMemo(() => {
    const needle = view.query.trim().toLowerCase();
    return comparison.changes.filter((c) => (view.status === 'all' || c.status === view.status) && (!needle || c.path.toLowerCase().includes(needle)));
  }, [comparison, view.status, view.query]);
  const shown = matching.slice(0, LIMIT);
  const opened = view.open === null ? null : comparison.changes.find((c) => c.path === view.open) ?? null;

  const count = (id: ChangeStatus | 'all') => (id === 'all' ? comparison.changes.length : comparison.counts[id]);

  return (
    <div>
      <div className="toolbar">
        <span className="toolbar-label">From</span>
        <SelectMenu ariaLabel="From layer" value={String(view.from)} options={options} searchable={owners.length > 8} onChange={(v) => onView({ ...view, from: Number(v), open: null })} />
        <button className="btn btn-icon" aria-label="Swap the layers" title="Swap the layers" onClick={() => onView({ ...view, from: view.to, to: view.from, open: null })}><ArrowSwitchIcon /></button>
        <span className="toolbar-label">To</span>
        <SelectMenu ariaLabel="To layer" value={String(view.to)} options={options} searchable={owners.length > 8} onChange={(v) => onView({ ...view, to: Number(v), open: null })} />
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input className="input" type="search" placeholder="Find in changes" aria-label="Find in changes" value={view.query} onChange={(e) => onView({ ...view, query: e.target.value })} />
        </div>
      </div>
      <p className="muted list-note">
        {same
          ? 'Both sides are the same layer, so nothing differs. Pick two different layers.'
          : `What the filesystem gained, lost and rewrote between the state after layer ${from.number} and the state after layer ${to.number}.`}
      </p>
      {!same && (
        <>
          <div className="stats compare-stats">
            <div className="stat"><strong className="text-success">{comparison.counts.added.toLocaleString()}</strong><span>Added</span></div>
            <div className="stat"><strong className="text-attention">{comparison.counts.modified.toLocaleString()}</strong><span>Modified</span></div>
            <div className="stat"><strong className="text-danger">{comparison.counts.deleted.toLocaleString()}</strong><span>Deleted</span></div>
            <div className="stat"><strong>{formatDelta(comparison.sizeDelta)}</strong><span>Files, uncompressed</span></div>
          </div>
          <div className="chips" role="group" aria-label="Kind of change">
            {STATUSES.map((s) => (
              <button key={s.id} className="chip" aria-pressed={view.status === s.id} onClick={() => onView({ ...view, status: s.id })}>
                {s.label} <span className="count">{count(s.id).toLocaleString()}</span>
              </button>
            ))}
          </div>
          {matching.length === 0 ? (
            <div className="box"><p className="empty">{comparison.changes.length ? 'No change matches.' : 'The filesystem is the same at both layers.'}</p></div>
          ) : (
            <>
              {shown.length < matching.length && <p className="muted list-note">Showing the first {shown.length.toLocaleString()} of {matching.length.toLocaleString()} changes.</p>}
              <ChangesList changes={shown} onOpen={(path) => onView({ ...view, open: path })} />
            </>
          )}
        </>
      )}
      {opened && (
        <DiffDialog key={opened.path} change={opened} image={image} owners={owners} accounts={accounts} from={owners[view.from]} to={owners[view.to]} onHistory={onHistory} onClose={() => onView({ ...view, open: null })} />
      )}
    </div>
  );
}

const iconFor = (state: FileState | null): ReactNode =>
  state?.type === 'dir' ? <FileDirectoryFillIcon /> : state?.type === 'symlink' || state?.type === 'hardlink' ? <FileSymlinkFileIcon /> : <FileIcon />;

function ChangesList({ changes, onOpen }: { changes: FileChange[]; onOpen: (path: string) => void }) {
  return (
    <div className="box">
      <div className="scroll">
        <table>
          <thead>
            <tr><th>Change</th><th>Path</th><th className="detail">What changed</th><th className="num">Size</th></tr>
          </thead>
          <tbody>
            {changes.map((change) => {
              const delta = sizeDeltaOf(change);
              const state = change.after ?? change.before;
              return (
                <tr key={change.path}>
                  <td><span className={`change ${change.status}`}>{change.status}</span></td>
                  <td>
                    <span className={`file-name${state?.type === 'dir' ? ' is-dir' : ''}`}>
                      {iconFor(state)}
                      <button className="mono" onClick={() => onOpen(change.path)}>{`/${change.path}`}</button>
                    </span>
                  </td>
                  <td className="detail muted">{describeChange(change)}</td>
                  <td className="num">{delta || state?.type === 'file' ? formatDelta(delta) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DiffDialog({ change, image, owners, accounts, from, to, onHistory, onClose }: {
  change: FileChange;
  image: ImageRef;
  owners: OwnerStep[];
  accounts: Accounts;
  from: OwnerStep;
  to: OwnerStep;
  onHistory: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-label={`Changes to /${change.path}`}>
      <header>
        <span className={`change ${change.status}`}>{change.status}</span>
        <strong>/{change.path}</strong>
        <button className="btn btn-sm" onClick={() => { dialog.current?.close(); onHistory(change.path); }}><HistoryIcon /> History</button>
        <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close" onClick={() => dialog.current?.close()}><XIcon /></button>
      </header>
      <div className="dialog-body">
        <p className="muted file-diff-note">Layer {from.number} to layer {to.number}</p>
        <FileDiff image={image} owners={owners} accounts={accounts} path={change.path} before={change.before} after={change.after} />
      </div>
    </dialog>
  );
}
