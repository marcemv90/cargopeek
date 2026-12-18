import { useEffect, useMemo, useState } from 'react';
import { vulnCache } from '../lib/cache';
import { buildInventory } from '../lib/inventory';
import type { Inventory } from '../lib/inventory';
import { LARGE_IMAGE } from '../lib/layer-store';
import type { LayerState, LayerStore } from '../lib/layer-store';
import { createOsvClient } from '../lib/osv';
import { scanComponents } from '../lib/scan';
import type { ScanProgress, ScanResult } from '../lib/scan';
import { createTomcatList } from '../lib/tomcatsec';
import { useFeatures } from './useFeatures';

// Why the scan has not started: the user has to ask. `private` is an image from one of
// the server's private hosts (nothing about it leaves without being asked), `large` an
// image that takes a long download, `manual` a server that could not say what is allowed.
// The Apache Tomcat project's list, read besides OSV for a Tomcat the scan found.
const tomcatList = createTomcatList();

export type WaitingFor = 'private' | 'large' | 'manual';

export type VulnScan =
  | { status: 'idle'; why: WaitingFor; remaining: number }
  | { status: 'off' }
  | { status: 'reading' }
  | { status: 'layer-error'; message: string }
  | { status: 'checking'; progress: ScanProgress }
  | { status: 'done'; inventory: Inventory; result: ScanResult }
  | { status: 'error'; message: string };

// Everything a scan can be before it has results.
export type Pending = Exclude<VulnScan, { status: 'done' | 'checking' | 'error' }>;

export type Checked = Extract<VulnScan, { status: 'checking' | 'done' | 'error' }>;

type ReadyState = Extract<LayerState, { status: 'ready' }>;

// Looks the components of an inventory up in OSV.dev. Starts when it gets one, and again
// when `run` changes. Like the other downloads, an abortable effect keyed on state.
export function useOsvCheck(inventory: Inventory | null, run: number): Checked | null {
  const [checked, setChecked] = useState<{ inventory: Inventory; run: number; value: Checked } | null>(null);
  useEffect(() => {
    if (!inventory) return;
    const abort = new AbortController();
    const show = (value: Checked) => { if (!abort.signal.aborted) setChecked({ inventory, run, value }); };
    show({ status: 'checking', progress: { phase: 'matching' } });
    scanComponents(inventory.components, createOsvClient(), vulnCache, (progress) => show({ status: 'checking', progress }), abort.signal, [tomcatList])
      .then((result) => show({ status: 'done', inventory, result }))
      .catch((err: unknown) => show({ status: 'error', message: err instanceof Error ? err.message : String(err) }));
    return () => abort.abort();
  }, [inventory, run]);
  // An answer about another inventory is not this one's.
  return checked && checked.inventory === inventory && checked.run === run ? checked.value : null;
}

// Whether a scan may begin, and what it waits for. It starts on its own, reading every
// layer, unless that would send something the user has not agreed to or cost a long
// download: an image from a private host, one over `LARGE_IMAGE` of layers still to read,
// or a server that turned the check off or could not say. Then `start` is the user's ask.
// `run` counts the asks; the first one lets it begin.
function useScanGate(store: LayerStore | null, states: readonly LayerState[], sizes: readonly number[], internal: boolean) {
  const features = useFeatures();
  const [run, setRun] = useState(0);

  const ready = states.length > 0 && states.every((s) => s.status === 'ready');
  const remaining = sizes.reduce((sum, size, i) => sum + (states[i]?.status === 'ready' ? 0 : size), 0);
  const large = remaining > LARGE_IMAGE;
  const allowed = features?.vulnerabilities === true && !internal && !large;
  const wanted = run > 0 || allowed;

  useEffect(() => {
    if (wanted && store) store.loadAll();
  }, [wanted, run, store]);

  // What to say while the scan has not got to checking: null once it has.
  let pending: Pending | null = null;
  const failed = states.find((s) => s.status === 'error');
  if (features?.vulnerabilities === false) pending = { status: 'off' };
  else if (!wanted) {
    // Until the server has answered it is not known whether to wait for the user.
    pending = features === undefined ? { status: 'reading' } : { status: 'idle', why: internal ? 'private' : large ? 'large' : 'manual', remaining };
  } else if (!ready) pending = failed?.status === 'error' ? { status: 'layer-error', message: failed.message } : { status: 'reading' };

  return { wanted, ready, run, pending, start: () => setRun((n) => n + 1) };
}

const readyOf = (states: readonly LayerState[]): ReadyState[] => states.filter((s): s is ReadyState => s.status === 'ready');

// The vulnerability scan of one image.
export function useVulnScan(
  store: LayerStore | null,
  states: readonly LayerState[],
  sizes: readonly number[],
  internal: boolean,
): { scan: VulnScan; start: () => void } {
  const { wanted, ready, run, pending, start } = useScanGate(store, states, sizes, internal);
  const inventory = useMemo(() => (wanted && ready ? buildInventory(readyOf(states)) : null), [wanted, ready, states]);
  const checked = useOsvCheck(inventory, run);
  return { scan: pending ?? checked ?? { status: 'checking', progress: { phase: 'matching' } }, start };
}

export type PairScan = Exclude<VulnScan, { status: 'done' }> | { status: 'done'; inventories: [Inventory, Inventory]; results: [ScanResult, ScanResult] };

// The same for two tags read through one store. `of` says which units each image owns, in
// the image's own order, which is what `Component.layer` counts. The second image is asked
// about after the first: most records are the same and the cache has them by then.
export function usePairScan(
  store: LayerStore | null,
  states: readonly LayerState[],
  of: readonly [readonly number[], readonly number[]],
  sizes: readonly number[],
  internal: boolean,
): { scan: PairScan; start: () => void } {
  const { wanted, ready, run, pending, start } = useScanGate(store, states, sizes, internal);
  const inventories = useMemo<[Inventory, Inventory] | null>(
    () => (wanted && ready ? [buildInventory(readyOf(of[0].map((u) => states[u]))), buildInventory(readyOf(of[1].map((u) => states[u])))] : null),
    [wanted, ready, states, of],
  );
  const first = useOsvCheck(inventories?.[0] ?? null, run);
  const second = useOsvCheck(first?.status === 'done' ? inventories?.[1] ?? null : null, run);

  if (pending) return { scan: pending, start };
  if (!inventories) return { scan: { status: 'checking', progress: { phase: 'matching' } }, start };
  if (first?.status === 'error') return { scan: first, start };
  if (first?.status === 'done' && second?.status === 'error') return { scan: second, start };
  if (first?.status === 'done' && second?.status === 'done') return { scan: { status: 'done', inventories, results: [first.result, second.result] }, start };
  const busy = (c: Checked | null) => (c && c.status !== 'done' ? c : null);
  return { scan: busy(second) ?? busy(first) ?? { status: 'checking', progress: { phase: 'matching' } }, start };
}
