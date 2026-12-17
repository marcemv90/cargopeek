// "Files" tab: merged filesystem and per-layer changes. The layers come from
// the store shared with the Layers tab, so nothing is downloaded twice.
import { FileDirectoryFillIcon, FileIcon, FileSymlinkFileIcon, SearchIcon } from '@primer/octicons-react';
import { Fragment, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { ownerIds, ownerLabel } from '../lib/accounts';
import type { Accounts } from '../lib/accounts';
import { findNode, formatMode, mergeLayers, search } from '../lib/fs';
import type { Change, DirNode, FsNode } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { ImageRef } from '../lib/ref';
import { FilePreview } from './FilePreview';
import { LayersGate } from './LayersGate';
import { opKind } from './op';
import { layerOptions } from './layerOptions';
import type { ReadyState } from './LayersGate';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';

// What the tab shows. Kept by the page so it survives switching tabs.
export interface FilesView {
  // Index of the layer whose changes are listed, or null for the merged filesystem.
  layer: number | null;
  query: string;
  path: string;
  // The file open in the viewer, in the merged filesystem. In the view so that the
  // address of the page can name it.
  file: string | null;
}

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  view: FilesView;
  onView: (view: FilesView) => void;
  onHistory: (path: string) => void;
}

export function FilesTab({ image, owners, store, states, active, view, onView, onHistory }: Props) {
  return (
    <LayersGate owners={owners} store={store} states={states} active={active} purpose="Browsing files">
      {(layers) => <FilesLoaded image={image} owners={owners} layers={layers} view={view} onView={onView} onHistory={onHistory} />}
    </LayersGate>
  );
}

function FilesLoaded({ image, owners, layers, view, onView, onHistory }: {
  image: ImageRef;
  owners: OwnerStep[];
  layers: readonly ReadyState[];
  view: FilesView;
  onView: (view: FilesView) => void;
  onHistory: (path: string) => void;
}) {
  const merged = useMemo(() => mergeLayers(layers), [layers]);
  return <FilesBrowser image={image} owners={owners} tree={merged.tree} changes={merged.changes} accounts={merged.accounts} view={view} onView={onView} onHistory={onHistory} />;
}

function FilesBrowser({ image, owners, tree, changes, accounts, view, onView, onHistory }: {
  image: ImageRef;
  owners: OwnerStep[];
  tree: DirNode;
  changes: Change[][];
  accounts: Accounts;
  view: FilesView;
  onView: (view: FilesView) => void;
  onHistory: (path: string) => void;
}) {
  // The file named by the view, if it is still a file of the merged filesystem.
  const preview = useMemo(() => {
    const node = view.layer === null && view.file !== null ? findNode(tree, view.file) : null;
    return node?.type === 'file' && owners[node.layer] ? { path: view.file!, layer: owners[node.layer].layer } : null;
  }, [tree, owners, view.layer, view.file]);
  const parts = view.path.split('/').filter(Boolean);

  const options = useMemo<MenuOption[]>(() => layerOptions(owners, [
    { value: 'all', label: <span className="pick">All layers <span className="size">merged filesystem</span></span>, buttonLabel: 'All layers', search: 'all layers merged' },
  ]), [owners]);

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
        ? <TreeTable owners={owners} tree={tree} accounts={accounts} view={view} onView={onView} onPreview={(path) => onView({ ...view, file: path })} />
        : <ChangesTable changes={changes[view.layer]} accounts={accounts} query={view.query} />}
      {preview && <FilePreview key={preview.path} image={image} layer={preview.layer} path={preview.path} onHistory={onHistory} onClose={() => onView({ ...view, file: null })} />}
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
  onPreview: (path: string) => void;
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
    <Table head={[{ label: 'Name' }, { label: 'Step' }, { label: 'Instruction', className: 'cmd' }, { label: 'Mode' }, { label: 'Owner' }, { label: 'Size', className: 'num' }]}>
      {rows.map(({ name, path, node }) => {
        const owner = owners[node.layer];
        const open = () => {
          if (node.type === 'dir') onView({ ...view, path, query: '' });
          else if (node.type === 'file') onPreview(path);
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
            <td><span className="badge" title={`Step ${owner.number}: ${owner.op} ${owner.args}`}>{owner.number}</span></td>
            <td className="cmd"><span className={`op op-${opKind(owner.op)}`}>{owner.op}</span> {owner.args}</td>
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
