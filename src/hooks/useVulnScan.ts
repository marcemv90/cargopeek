import { useEffect, useMemo, useState } from 'react';
import { vulnCache } from '../lib/cache';
import { buildInventory } from '../lib/inventory';
import type { Inventory } from '../lib/inventory';
import type { LayerState, LayerStore } from '../lib/layer-store';
import { createOsvClient } from '../lib/osv';
import { scanComponents } from '../lib/scan';
import type { ScanProgress, ScanResult } from '../lib/scan';

export type VulnScan =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'layer-error'; message: string }
  | { status: 'checking'; progress: ScanProgress }
  | { status: 'done'; inventory: Inventory; result: ScanResult }
  | { status: 'error'; message: string };

type Checked = { status: 'checking'; progress: ScanProgress } | { status: 'done'; inventory: Inventory; result: ScanResult } | { status: 'error'; message: string };

type ReadyState = Extract<LayerState, { status: 'ready' }>;

// The scan is asked for, never started on its own: it downloads every layer
// and sends package names to a third party. `run` counts the asks; 0 is none.
// Like the other downloads, it is an abortable effect keyed on state.
export function useVulnScan(store: LayerStore | null, states: readonly LayerState[]): { scan: VulnScan; start: () => void } {
  const [run, setRun] = useState(0);
  const [checked, setChecked] = useState<Checked | null>(null);

  useEffect(() => {
    if (run && store) store.loadAll();
  }, [run, store]);

  const ready = states.length > 0 && states.every((s) => s.status === 'ready');
  const inventory = useMemo(
    () => (run && ready ? buildInventory(states.filter((s): s is ReadyState => s.status === 'ready')) : null),
    [run, ready, states],
  );

  useEffect(() => {
    if (!inventory) return;
    const abort = new AbortController();
    const show = (value: Checked) => { if (!abort.signal.aborted) setChecked(value); };
    show({ status: 'checking', progress: { phase: 'matching' } });
    scanComponents(inventory.components, createOsvClient(), vulnCache, (progress) => show({ status: 'checking', progress }), abort.signal)
      .then((result) => show({ status: 'done', inventory, result }))
      .catch((err: unknown) => show({ status: 'error', message: err instanceof Error ? err.message : String(err) }));
    return () => abort.abort();
  }, [inventory, run]);

  let scan: VulnScan;
  const failed = states.find((s) => s.status === 'error');
  if (!run) scan = { status: 'idle' };
  else if (!ready) scan = failed?.status === 'error' ? { status: 'layer-error', message: failed.message } : { status: 'reading' };
  else scan = checked ?? { status: 'checking', progress: { phase: 'matching' } };

  return { scan, start: () => setRun((n) => n + 1) };
}
