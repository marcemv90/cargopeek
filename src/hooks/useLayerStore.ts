import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { LayerStore } from '../lib/layer-store';
import type { LayerState } from '../lib/layer-store';
import type { Layer, Step } from '../lib/image';
import { indexLayer } from '../lib/layers';
import type { LayerUnit } from '../lib/pair';
import type { ImageRef } from '../lib/ref';

export type OwnerStep = Step & { layer: Layer };

const none = () => () => {};

// One store for a list of layers, each read through the image that holds it.
// It is created in an effect, not during render, so StrictMode's simulated
// remount gets a fresh live store.
export function useUnitStore(units: readonly LayerUnit[]): { store: LayerStore | null; states: readonly LayerState[] } {
  const [store, setStore] = useState<LayerStore | null>(null);
  const idle = useMemo<readonly LayerState[]>(() => units.map(() => ({ status: 'idle' })), [units]);

  useEffect(() => {
    const created = new LayerStore(units.length, (i, onProgress, signal) => indexLayer(units[i].image, units[i].layer, onProgress, signal));
    setStore(created);
    return () => created.dispose();
  }, [units]);

  const snapshot = useSyncExternalStore(store?.subscribe ?? none, store?.getSnapshot ?? (() => idle));
  return { store, states: store ? snapshot : idle };
}

// One store per image, shared by every tab.
export function useLayerStore(image: ImageRef, owners: OwnerStep[]): { store: LayerStore | null; states: readonly LayerState[] } {
  const units = useMemo(() => owners.map((owner) => ({ image, layer: owner.layer })), [image, owners]);
  return useUnitStore(units);
}
