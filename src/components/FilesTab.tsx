// "Files" tab: merged filesystem and per-layer changes. The layers come from
// the store shared with the Layers tab, so nothing is downloaded twice.
import { FileDirectoryFillIcon, FileIcon, FileSymlinkFileIcon, SearchIcon } from '@primer/octicons-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { ownerIds, ownerLabel } from '../lib/accounts';
import type { Accounts } from '../lib/accounts';
import { findNode, formatMode, mergeLayers, search } from '../lib/fs';
import type { Change, DirNode, FsNode } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { Layer } from '../lib/image';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { ImageRef } from '../lib/ref';
import { FilePreview } from './FilePreview';
import { LoadProgress } from './LoadProgress';
import { opKind } from './op';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';

const CONFIRM_ABOVE = 500e6;

type ReadyState = Extract<LayerState, { status: 'ready' }>;

// What the tab shows. Kept by the page so it survives switching tabs.
export interface FilesView {
  // Index of the layer whose changes are listed, or null for the merged filesystem.
  layer: number | null;
  query: string;
  path: string;
}

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  view: FilesView;
  onView: (view: FilesView) => void;
}

export function FilesTab({ image, owners, store, states, active, view, onView }: Props) {
  const [confirmed, setConfirmed] = useState(false);
  const remaining = owners.reduce((sum, s, i) => sum + (states[i]?.status === 'ready' ? 0 : s.layer.size), 0);
  const needsConfirm = remaining > CONFIRM_ABOVE && !confirmed;

  // Layers are only downloaded once the tab is shown, and only after asking
  // when they are very large.
  useEffect(() => {
    if (active && store && !needsConfirm) store.loadAll();
  }, [active, store, needsConfirm]);

  const ready = states.length > 0 && states.every((s) => s.status === 'ready');
  const busy = states.some((s) => s.status === 'queued' || s.status === 'loading');
  const failed = states.find((s) => s.status === 'error');

  const merged = useMemo(
    () => (ready ? mergeLayers(states.filter((s): s is ReadyState => s.status === 'ready')) : null),
    [ready, states],
  );

  if (!owners.length) return <div className="box"><p className="empty">This image has no layers.</p></div>;
  if (merged) {
    return <FilesBrowser image={image} owners={owners} tree={merged.tree} changes={merged.changes} accounts={merged.accounts} view={view} onView={onView} />;
  }
  if (busy) return <LoadProgress owners={owners} states={states} />;
  if (failed && failed.status === 'error') {
    return (
      <div className="error-box">
        <p>{failed.message}</p>
        <button className="btn" onClick={() => store?.loadAll()}>Retry</button>
      </div>
    );
  }
  if (needsConfirm) {
    return (
      <div className="box">
        <div className="box-body">
          <p>Browsing files needs to download {formatSize(remaining)} of layers.</p>
          <p className="muted">Every layer is read in your browser and cached for next time.</p>
          <div className="step-actions">
            <button className="btn btn-primary" onClick={() => setConfirmed(true)}>Load files</button>
          </div>
        </div>
      </div>
    );
  }
  return <LoadProgress owners={owners} states={states} />;
}

const layerRow = (step: OwnerStep): ReactNode => (
  <span className="pick">
    <span className="badge">{step.number}</span>
    <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
    <code>{step.args}</code>
    <span className="size">{formatSize(step.layer.size)}</span>
  </span>
);

function FilesBrowser({ image, owners, tree, changes, accounts, view, onView }: {
  image: ImageRef;
  owners: OwnerStep[];
  tree: DirNode;
  changes: Change[][];
  accounts: Accounts;
  view: FilesView;
  onView: (view: FilesView) => void;
}) {
  const [preview, setPreview] = useState<{ path: string; layer: Layer } | null>(null);
  const parts = view.path.split('/').filter(Boolean);

  const options = useMemo<MenuOption[]>(() => [
    { value: 'all', label: <span className="pick">All layers <span className="size">merged filesystem</span></span>, buttonLabel: 'All layers', search: 'all layers merged' },
    ...owners.map((s, i) => ({
      value: String(i),
      label: layerRow(s),
      buttonLabel: <span className="pick"><span className="badge">{s.number}</span><span className={`op op-${opKind(s.op)}`}>{s.op}</span></span>,
      search: `${s.number} ${s.op} ${s.args}`,
    })),
  ], [owners]);

  return (
    <div>
      <div className="toolbar">
        <SelectMenu
          ariaLabel="Layer"
          value={view.layer === null ? 'all' : String(view.layer)}
          options={options}
          searchable={owners.length > 8}
          onChange={(value) => onView({ ...view, layer: value === 'all' ? null : Number(value) })}
        />
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input
            className="input"
            type="search"
            placeholder="Find file"
            aria-label="Find file"
            value={view.query}
            onChange={(e) => onView({ ...view, query: e.target.value })}
          />
        </div>
      </div>
      {view.layer === null && !view.query && (
        <nav className="crumbs" aria-label="Path">
          {parts.length ? <button onClick={() => onView({ ...view, path: '' })}>root</button> : <span className="current">root</span>}
          {parts.map((part, i) => (
            <Fragment key={i}>
              <span className="sep">/</span>
              {i === parts.length - 1
                ? <span className="current">{part}</span>
                : <button onClick={() => onView({ ...view, path: parts.slice(0, i + 1).join('/') })}>{part}</button>}
            </Fragment>
          ))}
        </nav>
      )}
      {view.layer === null
        ? <TreeTable owners={owners} tree={tree} accounts={accounts} view={view} onView={onView} onPreview={(path, node) => setPreview({ path, layer: owners[node.layer].layer })} />
        : <ChangesTable changes={changes[view.layer]} accounts={accounts} query={view.query} />}
      {preview && <FilePreview key={preview.path} image={image} layer={preview.layer} path={preview.path} onClose={() => setPreview(null)} />}
    </div>
  );
}

interface Column {
  label: string;
  className?: string;
}

function Table({ head, children }: { head: Column[]; children: ReactNode }) {
  return (
    <div className="box">
      <div className="scroll">
        <table>
          <thead><tr>{head.map((h) => <th key={h.label} className={h.className}>{h.label}</th>)}</tr></thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

const iconFor = (node: FsNode): ReactNode =>
  node.type === 'dir' ? <FileDirectoryFillIcon /> : node.type === 'symlink' || node.type === 'hardlink' ? <FileSymlinkFileIcon /> : <FileIcon />;

function TreeTable({ owners, tree, accounts, view, onView, onPreview }: {
  owners: OwnerStep[];
  tree: DirNode;
  accounts: Accounts;
  view: FilesView;
  onView: (view: FilesView) => void;
  onPreview: (path: string, node: FsNode) => void;
}) {
  const rows = useMemo(() => {
    if (view.query) return search(tree, view.query).map(({ path, node }) => ({ name: path, path, node }));
    const found = findNode(tree, view.path);
    const dir = found?.children ? found : tree;
    return [...dir.children!]
      .sort(([a, x], [b, y]) => Number(y.type === 'dir') - Number(x.type === 'dir') || a.localeCompare(b))
      .map(([name, node]) => ({ name, path: view.path ? `${view.path}/${name}` : name, node }));
  }, [tree, view.query, view.path]);

  if (!rows.length) return <div className="box"><p className="empty">Nothing here.</p></div>;
  return (
    <Table head={[{ label: 'Name' }, { label: 'Layer' }, { label: 'Instruction', className: 'cmd' }, { label: 'Mode' }, { label: 'Owner' }, { label: 'Size', className: 'num' }]}>
      {rows.map(({ name, path, node }) => {
        const owner = owners[node.layer];
        const open = () => {
          if (node.type === 'dir') onView({ ...view, path, query: '' });
          else if (node.type === 'file') onPreview(path, node);
        };
        return (
          <tr key={path}>
            <td>
              <span className={`file-name${node.type === 'dir' ? ' is-dir' : ''}`}>
                {iconFor(node)}
                {node.type === 'dir' || node.type === 'file' ? <button onClick={open}>{name}</button> : <span>{name}</span>}
                {node.link ? <span className="muted">{`-> ${node.link}`}</span> : null}
              </span>
            </td>
            <td><span className="badge" title={owner.args}>{owner.number}</span></td>
            <td className="cmd">{`${owner.op} ${owner.args}`}</td>
            <td className="mono muted">{formatMode(node.type, node.mode)}</td>
            <td className="mono owner" title={ownerIds(node)}>{ownerLabel(node, accounts)}</td>
            <td className="num">{formatSize(node.size)}</td>
          </tr>
        );
      })}
    </Table>
  );
}

function ChangesTable({ changes, accounts, query }: { changes: Change[]; accounts: Accounts; query: string }) {
  const matching = useMemo(() => changes.filter((c) => c.path.toLowerCase().includes(query.toLowerCase())), [changes, query]);
  const shown = matching.slice(0, 1000);
  return (
    <div>
      <p className="muted list-note">{changes.length.toLocaleString()} {changes.length === 1 ? 'change' : 'changes'}{shown.length < matching.length ? `, showing the first ${shown.length.toLocaleString()}` : ''}.</p>
      <Table head={[{ label: 'Change' }, { label: 'Path' }, { label: 'Owner' }, { label: 'Size', className: 'num' }]}>
        {shown.map((c, i) => (
          <tr key={i}>
            <td><span className={`change ${c.change}`}>{c.change}</span></td>
            <td className="mono">{`/${c.path}`}</td>
            <td className="mono owner" title={c.owner ? ownerIds(c.owner) : undefined}>{c.owner ? ownerLabel(c.owner, accounts) : ''}</td>
            <td className="num">{c.change === 'deleted' ? '' : formatSize(c.size)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
