// Messages between the page and the layer worker.
import type { Descriptor } from './image';
import type { ImageRef } from './ref';
import type { TarEntry } from './tar';

export type WorkerRequest = { id: number; ref: ImageRef; layer: Descriptor } & (
  | { action: 'index' }
  | { action: 'extract'; path: string }
);

export type WorkerMessage =
  | { id: number; progress: number }
  | { id: number; result: unknown }
  | { id: number; error: string };

export type IndexResult = TarEntry[];
export type ExtractResult = { tooLarge: true } | { bytes: Uint8Array } | null;
