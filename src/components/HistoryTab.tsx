// "History" tab: find a file by path and follow it through every layer that
// adds, rewrites or removes it, with a diff of each version against the last.
import { ArrowLeftIcon, ChevronRightIcon, FileIcon, PackageIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { BasesState } from '../hooks/useBaseImages';
import type { OwnerStep } from '../hooks/useLayerStore';
import type { Accounts } from '../lib/accounts';
import { baseName, groupOfLayer } from '../lib/bases';
import type { BaseGroup } from '../lib/bases';
import { describeChange, fileHistory, formatDelta, indexPaths, searchPaths, sizeDeltaOf } from '../lib/compare';
import type { HistoryEvent } from '../lib/compare';
import { accountsOf } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { LayerState, LayerStore } from '../lib/layer-store';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { FileDiff } from './FileDiff';
import { LayersGate } from './LayersGate';
import type { ReadyState } from './LayersGate';
import { opKind } from './op';
import { CopyButton } from './ui/CopyButton';

// What the tab shows. Kept by the page so it survives switching tabs.
export interface HistoryView {
  query: string;
  // The path being followed, or null for the search.
  path: string | null;
}

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  // Which image each layer comes from, to say where a change was made.
  bases: BasesState;
  view: HistoryView;
  onView: (view: HistoryView) => void;
}

export function HistoryTab({ image, owners, store, states, active, bases, view, onView }: Props) {
  return (
    <LayersGate owners={owners} store={store} states={states} active={active} purpose="Following a file through the layers">
      {(layers) => <Historian image={image} owners={owners} layers={layers} groups={bases.status === 'done' ? bases.groups : null} view={view} onView={onView} />}
    </LayersGate>
  );
}

function Historian({ image, owners, layers, groups, view, onView }: { image: ImageRef; owners: OwnerStep[]; layers: readonly ReadyState[]; groups: readonly BaseGroup[] | null; view: HistoryView; onView: (view: HistoryView) => void }) {
  const index = useMemo(() => indexPaths(layers), [layers]);
  const accounts = useMemo(() => accountsOf(layers), [layers]);
  if (view.path === null) return <Finder index={index} view={view} onView={onView} />;
  return <Timeline key={view.path} image={image} owners={owners} layers={layers} groups={groups} accounts={accounts} path={view.path} onBack={() => onView({ ...view, path: null })} />;
}

const FEATURED = 50;

function Finder({ index, view, onView }: { index: ReadonlyMap<string, number>; view: HistoryView; onView: (view: HistoryView) => void }) {
  const query = view.query.trim();
  const { matches, total } = useMemo(() => {
    const found = searchPaths(index, query, query ? 200 : FEATURED * 4);
    // Without a search, the files that are worth following: rewritten by more than one layer.
    return query ? found : { matches: found.matches.filter((m) => m.layers > 1).slice(0, FEATURED), total: found.matches.filter((m) => m.layers > 1).length };
  }, [index, query]);

  return (
    <div>
      <div className="toolbar">
        <div className="input-wrap wide">
          <SearchIcon size={16} />
          <input
            className="input"
            type="search"
            placeholder="Find a file by path, for example etc/passwd"
            aria-label="Find a file"
            value={view.query}
            onChange={(e) => onView({ ...view, query: e.target.value })}
          />
        </div>
      </div>
      <p className="muted list-note">
        {query
          ? `${total.toLocaleString()} ${total === 1 ? 'file' : 'files'} match${total === 1 ? 'es' : ''}${matches.length < total ? `, showing the first ${matches.length.toLocaleString()}` : ''}. The ones written by more layers come first.`
          : 'Search any path that a layer writes or deletes, including files that are gone from the final image. Below, the files that more than one layer changes.'}
      </p>
      {matches.length === 0 ? (
        <div className="box"><p className="empty">{query ? 'No file matches.' : 'No file is written by more than one layer.'}</p></div>
      ) : (
        <div className="box">
          <ul className="path-list">
            {matches.map((m) => (
              <li key={m.path}>
                <FileIcon />
                <button className="mono" onClick={() => onView({ ...view, path: m.path })}>{`/${m.path}`}</button>
                <span className="label">{m.layers.toLocaleString()} {m.layers === 1 ? 'layer' : 'layers'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Timeline({ image, owners, layers, groups, accounts, path, onBack }: {
  image: ImageRef;
  owners: OwnerStep[];
  layers: readonly ReadyState[];
  groups: readonly BaseGroup[] | null;
  accounts: Accounts;
  path: string;
  onBack: () => void;
}) {
  const history = useMemo(() => fileHistory(layers, path), [layers, path]);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const { events, final } = history;

  const toggle = (layer: number) => {
    const next = new Set(open);
    if (!next.delete(layer)) next.add(layer);
    setOpen(next);
  };
  const last = events[events.length - 1];
  // The events of each image, in order, when the layers are grouped by base image.
  const sections = useMemo(() => {
    if (!groups) return null;
    return groups
      .map((group, i) => ({ group, events: events.filter((e) => groupOfLayer(groups, e.layer) === i) }))
      .filter((section) => section.events.length > 0);
  }, [groups, events]);
  const where = sections ? ` in ${sections.length} ${sections.length === 1 ? 'image' : 'images'}` : '';
  const summary = !last
    ? 'No layer writes this path.'
    : `${events.length} ${events.length === 1 ? 'layer changes' : 'layers change'} this path${where}. ${final
      ? `It is in the final filesystem, last written by layer ${owners[final.layer].number}${final.type === 'file' ? ` (${formatSize(final.size)})` : ''}.`
      : `It is not in the final filesystem: layer ${owners[last.layer].number} removed it.`}`;

  const renderEvent = (event: HistoryEvent) => (
    <EventCard
      key={event.layer}
      event={event}
      owner={owners[event.layer]}
      isOpen={open.has(event.layer)}
      onToggle={() => toggle(event.layer)}
      image={image}
      owners={owners}
      accounts={accounts}
      path={path}
    />
  );

  return (
    <div>
      <div className="toolbar">
        <button className="btn" onClick={onBack}><ArrowLeftIcon /> Back to search</button>
        <code className="history-path">{`/${path}`}</code>
        <CopyButton text={`/${path}`} label="Copy path" />
        {events.length > 1 && (
          <button className="btn" onClick={() => setOpen(open.size === events.length ? new Set() : new Set(events.map((e) => e.layer)))}>
            {open.size === events.length ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      <p className="muted list-note">{summary}</p>
      {sections ? (
        <ol className="base-groups">
          {sections.map(({ group, events: inGroup }) => (
            <li key={group.from} className={`base-group${group.base ? '' : ' is-own'}`}>
              <div className="base-head">
                <span className="base-title">
                  <PackageIcon />
                  <code>{group.base ? baseName(group.base) : formatRef({ ...image, tag: null, digest: null })}</code>
                </span>
                <span className={`label ${group.base ? 'label-accent' : ''}`}>{group.base ? 'base image' : 'this image'}</span>
                <span className="muted base-meta">{inGroup.length} {inGroup.length === 1 ? 'change' : 'changes'}</span>
              </div>
              <ol className="timeline">{inGroup.map(renderEvent)}</ol>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="timeline">{events.map(renderEvent)}</ol>
      )}
    </div>
  );
}

function EventCard({ event, owner, isOpen, onToggle, image, owners, accounts, path }: {
  event: HistoryEvent;
  owner: OwnerStep;
  isOpen: boolean;
  onToggle: () => void;
  image: ImageRef;
  owners: OwnerStep[];
  accounts: Accounts;
  path: string;
}) {
  const delta = sizeDeltaOf(event);
  const detail = describeChange(event);
  return (
    <li className="step has-layer">
      <div className={`step-card${isOpen ? ' is-open' : ''}`}>
        <button className="step-head is-event" aria-expanded={isOpen} onClick={onToggle}>
          <span className="badge">{owner.number}</span>
          <span className={`op op-${opKind(owner.op)}`}>{owner.op}</span>
          <code title={owner.args}>{owner.args}</code>
          <span className={`change ${event.status}`}>{event.status}</span>
          <span className="step-size" title={detail}>{delta || event.after?.type === 'file' || event.before?.type === 'file' ? formatDelta(delta) : ''}</span>
          <ChevronRightIcon className="chev" />
        </button>
        {isOpen && (
          <div className="step-body">
            <pre className="command">{`${owner.op} ${owner.args}`}</pre>
            <FileDiff image={image} owners={owners} accounts={accounts} path={path} before={event.before} after={event.after} />
          </div>
        )}
      </div>
    </li>
  );
}
