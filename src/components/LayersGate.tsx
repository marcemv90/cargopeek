// Shows the retry button or the size warning until every layer is read, then
// hands the layers to its child. Files, Compare and History all need the whole
// image, and share the store with the Layers tab, so nothing is downloaded
// twice. The progress of the download is not here: the page shows it above
// every tab, as it is the same download whichever tab asked for it.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { formatSize } from '../lib/image';
import { LARGE_IMAGE } from '../lib/layer-store';
import type { LayerState, LayerStore } from '../lib/layer-store';

export type ReadyState = Extract<LayerState, { status: 'ready' }>;

interface Props {
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  // Completes "... needs to download 1.2 GB of layers.", e.g. "Browsing files".
  purpose: string;
  // The layers, base first, once every one of them is read.
  children: (layers: readonly ReadyState[]) => ReactNode;
  // What to show while they are not: gets the retry or the size warning (null
  // while the layers are loading) to place where it wants. A tab with something
  // to say before the layers are read uses it. Return the same component as
  // `children` does and its state survives the moment the layers arrive.
  partial?: (status: ReactNode) => ReactNode;
}

export function LayersGate({ owners, store, states, active, purpose, children, partial }: Props) {
  const [confirmed, setConfirmed] = useState(false);
  // The content mounts the first time the tab is shown and stays, so its own
  // work does not run for a tab nobody opened.
  const [seen, setSeen] = useState(active);
  const remaining = owners.reduce((sum, s, i) => sum + (states[i]?.status === 'ready' ? 0 : s.layer.size), 0);
  const needsConfirm = remaining > LARGE_IMAGE && !confirmed;

  // Layers are only downloaded once the tab is shown, and only after asking
  // when they are very large.
  useEffect(() => {
    if (!active) return;
    setSeen(true);
    if (store && !needsConfirm) store.loadAll();
  }, [active, store, needsConfirm]);

  const ready = states.length > 0 && states.every((s) => s.status === 'ready');
  const busy = states.some((s) => s.status === 'queued' || s.status === 'loading');
  const failed = states.find((s) => s.status === 'error');
  const layers = useMemo(() => (ready ? states.filter((s): s is ReadyState => s.status === 'ready') : null), [ready, states]);

  if (!owners.length) return <div className="box"><p className="empty">This image has no layers.</p></div>;
  if (!active && !seen) return null;
  if (layers) return <>{children(layers)}</>;
  const status = busy ? null : failed && failed.status === 'error' ? (
    <div className="error-box">
      <p>{failed.message}</p>
      <button className="btn" onClick={() => store?.loadAll()}>Retry</button>
    </div>
  ) : needsConfirm ? (
    <div className="box">
      <div className="box-body">
        <p>{purpose} needs to download {formatSize(remaining)} of layers.</p>
        <p className="muted">Every layer is read in your browser and cached for next time.</p>
        <div className="step-actions">
          <button className="btn btn-primary" onClick={() => setConfirmed(true)}>Download and read ({formatSize(remaining)})</button>
        </div>
      </div>
    </div>
  ) : null;
  return partial ? <>{partial(status)}</> : status;
}
