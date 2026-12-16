// "Files" tab: merged filesystem and per-layer changes.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { createTree, applyLayer, computeSizes, findNode, search, formatMode } from '../lib/fs';
import type { Change, DirNode, FsNode } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { Layer, Step } from '../lib/image';
import { indexLayer } from '../lib/layers';
import type { ImageRef } from '../lib/ref';
import { FilePreview } from './FilePreview';

const CONFIRM_ABOVE = 500e6;
const WORKERS = 3;

// What the tab shows. Kept by the page so it survives switching tabs.
export interface FilesView {
  layer: number | null;
  query: string;
  path: string;
}

type OwnerStep = Step & { layer: Layer };

type Loader =
  | { status: 'idle' }
  | { status: 'loading'; done: number; received: number }
  | { status: 'error'; message: string }
  | { status: 'ready'; tree: DirNode; changes: Change[][] };

// Indexes every layer (a few at a time) and merges them. Runs again whenever
// `attempt` changes; 0 means not started. Cleanup aborts the downloads, so
// leaving the page or retrying never leaves work running.
function useLayerLoader(image: ImageRef, owners: OwnerStep[], attempt: number): Loader {
  const [loader, setLoader] = useState<Loader>({ status: 'idle' });

  useEffect(() => {
    if (!attempt) return;
    const abort = new AbortController();
    const received: number[] = new Array(owners.length).fill(0);
    const results = new Array<Awaited<ReturnType<typeof indexLayer>>>(owners.length);
    let next = 0;
    let done = 0;
    const publish = () => setLoader({ status: 'loading', done, received: received.reduce((a, b) => a + b, 0) });

    const work = async () => {
      while (next < owners.length) {
        const i = next++;
        const { layer } = owners[i];
        results[i] = await indexLayer(image, layer, (n) => { received[i] = n; publish(); }, abort.signal);
        received[i] = layer.size;
        done++;
        publish();
      }
    };

    publish();
    Promise.all(Array.from({ length: WORKERS }, work)).then(
      () => {
        if (abort.signal.aborted) return;
        const tree = createTree();
        const changes = results.map((entries, i) => applyLayer(tree, entries, i));
        computeSizes(tree);
        setLoader({ status: 'ready', tree, changes });
      },
      (err: Error) => {
        if (abort.signal.aborted) return;
        // Stop the other downloads too.
        abort.abort();
        setLoader({ status: 'error', message: err.message });
      },
    );
    return () => abort.abort();
  }, [image, owners, attempt]);

  return loader;
}

export function FilesTab({ image, steps, active, view, onView }: {
  image: ImageRef;
  steps: Step[];
  active: boolean;
  view: FilesView;
  onView: (view: FilesView) => void;
}) {
  const owners = useMemo(() => steps.filter((s): s is OwnerStep => s.layer !== null), [steps]);
  const total = owners.reduce((sum, s) => sum + s.layer.size, 0);
  const needsConfirm = total > CONFIRM_ABOVE;
  const [attempt, setAttempt] = useState(0);
  const loader = useLayerLoader(image, owners, attempt);

  // Layers are only downloaded once the tab is shown, and only after asking
  // when they are very large.
  useEffect(() => {
    if (active && !needsConfirm) setAttempt((a) => a || 1);
  }, [active, needsConfirm]);

  if (loader.status === 'ready') {
    return <FilesBrowser image={image} owners={owners} tree={loader.tree} changes={loader.changes} view={view} onView={onView} />;
  }
  if (loader.status === 'loading') {
    return (
      <div>
        <p className="muted">
          Reading layers: {loader.done} of {owners.length} ({formatSize(loader.received)} of {formatSize(total)})
        </p>
        <progress max={total || 1} value={loader.received} />
      </div>
    );
  }
  if (loader.status === 'error') {
    return (
      <div>
        <p className="error">{loader.message}</p>
        <button onClick={() => setAttempt((a) => a + 1)}>Retry</button>
      </div>
    );
  }
  if (needsConfirm) {
    return (
      <div>
        <p>Browsing files needs to download {formatSize(total)} of layers.</p>
        <button className="primary" onClick={() => setAttempt(1)}>Load files</button>
      </div>
    );
  }
  return null;
}

function FilesBrowser({ image, owners, tree, changes, view, onView }: {
  image: ImageRef;
  owners: OwnerStep[];
  tree: DirNode;
  changes: Change[][];
  view: FilesView;
  onView: (view: FilesView) => void;
}) {
  const [preview, setPreview] = useState<{ path: string; layer: Layer } | null>(null);
  const parts = view.path.split('/').filter(Boolean);

  return (
    <div>
      <div className="toolbar">
        <select
          aria-label="Layer"
          value={view.layer === null ? '' : String(view.layer)}
          onChange={(e) => onView({ ...view, layer: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">All layers</option>
          {owners.map((s, i) => <option key={i} value={i}>{`${s.number}. ${s.op} ${s.args.slice(0, 60)}`}</option>)}
        </select>
        <input type="search" placeholder="Find file" value={view.query} onChange={(e) => onView({ ...view, query: e.target.value })} />
      </div>
      {view.layer === null && (
        <nav className="crumbs">
          <button className="link" onClick={() => onView({ ...view, path: '' })}>root</button>
          {parts.map((part, i) => (
            <Fragment key={i}>
              {' / '}
              <button className="link" onClick={() => onView({ ...view, path: parts.slice(0, i + 1).join('/') })}>{part}</button>
            </Fragment>
          ))}
        </nav>
      )}
      {view.layer === null
        ? <TreeTable owners={owners} tree={tree} view={view} onView={onView} onPreview={(path, node) => setPreview({ path, layer: owners[node.layer].layer })} />
        : <ChangesTable changes={changes[view.layer]} query={view.query} />}
      {preview && <FilePreview key={preview.path} image={image} layer={preview.layer} path={preview.path} onClose={() => setPreview(null)} />}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="scroll">
      <table>
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function TreeTable({ owners, tree, view, onView, onPreview }: {
  owners: OwnerStep[];
  tree: DirNode;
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

  if (!rows.length) return <p className="muted">Nothing here.</p>;
  return (
    <Table head={['Name', 'Layer', 'Instruction', 'Mode', 'Size']}>
      {rows.map(({ name, path, node }) => {
        const owner = owners[node.layer];
        const open = () => {
          if (node.type === 'dir') onView({ ...view, path, query: '' });
          else if (node.type === 'file') onPreview(path, node);
        };
        return (
          <tr key={path}>
            <td>
              <span className={`icon ${node.type}`} />
              {node.type === 'dir' || node.type === 'file' ? <button className="link" onClick={open}>{name}</button> : name}
              {node.link ? <span className="muted">{` -> ${node.link}`}</span> : null}
            </td>
            <td><span className="badge" title={owner.args}>{owner.number}</span></td>
            <td className="cmd">{`${owner.op} ${owner.args}`}</td>
            <td className="mono muted">{formatMode(node.type, node.mode)}</td>
            <td className="num">{formatSize(node.size)}</td>
          </tr>
        );
      })}
    </Table>
  );
}

function ChangesTable({ changes, query }: { changes: Change[]; query: string }) {
  const shown = useMemo(
    () => changes.filter((c) => c.path.toLowerCase().includes(query.toLowerCase())).slice(0, 1000),
    [changes, query],
  );
  return (
    <div>
      <p className="muted">{changes.length} changes. Showing {shown.length}.</p>
      <Table head={['Change', 'Path', 'Size']}>
        {shown.map((c, i) => (
          <tr key={i}>
            <td><span className={`tag ${c.change}`}>{c.change}</span></td>
            <td className="mono">{`/${c.path}`}</td>
            <td className="num">{c.change === 'deleted' ? '' : formatSize(c.size)}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
