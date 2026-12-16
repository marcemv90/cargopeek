import { useEffect, useState } from 'react';
import { hasBlob } from '../lib/api';
import { findBases } from '../lib/bases';
import type { BaseGroup } from '../lib/bases';
import type { Descriptor } from '../lib/image';
import type { ImageRef } from '../lib/ref';

// "working" while the lookup runs, "done" with the groups when some layers
// belong to a known base image, "none" when nothing was found or the lookup
// failed. A failure is not shown: it only means the timeline stays flat.
export type BasesState = { status: 'working' } | { status: 'done'; groups: BaseGroup[] } | { status: 'none' };

const known = new Map<string, BaseGroup[]>();
// The instance turned the lookup off: do not ask again for the next image.
let switchedOff = false;

export const BASE_LABEL = 'org.opencontainers.image.base.name';

// Names the base image of each run of layers. Runs once per image, in the
// background, and only sends layer digests to the registries (through the gateway).
export function useBaseImages(image: ImageRef, layers: readonly Descriptor[], label: string | undefined): BasesState {
  const key = `${image.registry}/${image.repo}|${label ?? ''}|${layers.map((l) => l.digest).join(',')}`;
  const [result, setResult] = useState<{ key: string; state: BasesState } | null>(null);

  useEffect(() => {
    const cached = known.get(key);
    if (cached) { setResult({ key, state: cached.length ? { status: 'done', groups: cached } : { status: 'none' } }); return; }
    if (switchedOff || !layers.length) { setResult({ key, state: { status: 'none' } }); return; }
    const controller = new AbortController();
    setResult(null);
    findBases(layers, image, label, hasBlob, { signal: controller.signal }).then(
      (groups) => {
        known.set(key, groups);
        setResult({ key, state: groups.length ? { status: 'done', groups } : { status: 'none' } });
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof Error && /turned off/.test(err.message)) switchedOff = true;
        setResult({ key, state: { status: 'none' } });
      },
    );
    return () => controller.abort();
    // Everything the effect reads is part of the key.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return result?.key === key ? result.state : { status: 'working' };
}
