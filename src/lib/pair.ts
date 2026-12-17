// The layers of two images, each once. Tags of one repository share most of
// their layers (the base, and whatever was not rebuilt), and a layer is read as
// a whole, so the two images are read through one list where a layer that both
// have appears a single time.
import type { Layer, Step } from './image';
import type { ImageRef } from './ref';

export type OwnedStep = Step & { layer: Layer };

// What one read needs: the layer, and an image whose repository holds it.
export interface LayerUnit {
  image: ImageRef;
  layer: Layer;
}

export interface PairSide {
  image: ImageRef;
  owners: readonly OwnedStep[];
}

export interface Pair {
  units: LayerUnit[];
  // One step per unit, numbered from 1, to show the list of reads.
  steps: OwnedStep[];
  // For each owner of the first and of the second image, its index in `units`.
  of: [number[], number[]];
  // How many layers the two images have in common.
  shared: number;
}

export function pairLayers(a: PairSide, b: PairSide): Pair {
  const units: LayerUnit[] = [];
  const steps: OwnedStep[] = [];
  const seen = new Map<string, number>();
  const place = (side: PairSide): number[] =>
    side.owners.map((owner) => {
      const known = seen.get(owner.layer.digest);
      if (known !== undefined) return known;
      const index = units.length;
      seen.set(owner.layer.digest, index);
      units.push({ image: side.image, layer: owner.layer });
      steps.push({ ...owner, number: index + 1 });
      return index;
    });
  const first = place(a);
  // Count a layer once however many times each image repeats it.
  const inFirst = new Set(first);
  const second = place(b);
  const shared = new Set(second.filter((index) => inFirst.has(index))).size;
  return { units, steps, of: [first, second], shared };
}
