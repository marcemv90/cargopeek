import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { LayerStore } from '../lib/layer-store';
import type { LayerState } from '../lib/layer-store';
import type { Layer, Step } from '../lib/image';
import { indexLayer } from '../lib/layers';
import type { ImageRef } from '../lib/ref';

export type OwnerStep = Step & { layer: Layer };

const none = () => () => {};

// One store per image, shared by every tab. It is created in an effect, not
// during render, so StrictMode's simulated remount gets a fresh live store.
export function useLayerStore(image: ImageRef, owners: OwnerStep[]): { store: LayerStore | null; states: readonly LayerState[] } {
  const [store, setStore] = useState<LayerStore | null>(null);
  const idle = useMemo<readonly LayerState[]>(() => owners.map(() => ({ status: 'idle' })), [owners]);

  useEffect(() => {
    const created = new LayerStore(owners.length, (i, onProgress, signal) => indexLayer(image, owners[i].layer, onProgress, signal));
    setStore(created);
    return () => created.dispose();
  }, [image, owners]);

  const snapshot = useSyncExternalStore(store?.subscribe ?? none, store?.getSnapshot ?? (() => idle));
  return { store, states: store ? snapshot : idle };
}
