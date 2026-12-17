// Text of files inside layers, for previews and diffs. A layer is immutable, so
// what a path holds in it never changes: results are kept in memory by layer
// digest and path, up to a budget, and shared by every view that asks.
import type { Layer } from './image';
import { extractFile } from './layers';
import type { ExtractResult } from './protocol';
import type { ImageRef } from './ref';

export type FileText =
  | { kind: 'text'; text: string }
  | { kind: 'binary' }
  | { kind: 'large' }
  | { kind: 'missing' };

// Decides what a file read from a layer is. Text only: the bytes come from an
// untrusted image and are never shown as anything else than text.
export function classify(result: ExtractResult): FileText {
  if (!result) return { kind: 'missing' };
  if ('tooLarge' in result) return { kind: 'large' };
  if (result.bytes.includes(0)) return { kind: 'binary' };
  return { kind: 'text', text: new TextDecoder().decode(result.bytes) };
}

const BUDGET = 16 << 20;
const cache = new Map<string, FileText>();
let used = 0;

const weight = (value: FileText): number => (value.kind === 'text' ? value.text.length * 2 : 64);

function remember(key: string, value: FileText): void {
  // Two views can ask for the same file at once; the later answer replaces the first.
  const previous = cache.get(key);
  if (previous) {
    used -= weight(previous);
    cache.delete(key);
  }
  used += weight(value);
  cache.set(key, value);
  // Map keeps insertion order, so the first key is the oldest.
  for (const [oldest, old] of cache) {
    if (used <= BUDGET || oldest === key) break;
    cache.delete(oldest);
    used -= weight(old);
  }
}

export async function loadText(image: ImageRef, layer: Layer, path: string, signal?: AbortSignal): Promise<FileText> {
  const key = `${layer.digest}\0${path}`;
  const known = cache.get(key);
  if (known) return known;
  const value = classify(await extractFile(image, layer, path, signal));
  remember(key, value);
  return value;
}

// The name a saved copy of a file gets: the last part of its path, kept to characters that
// are safe in a file name on any system. The path comes from an image, so it is never used as is.
export function downloadName(path: string): string {
  const base = path.split('/').filter(Boolean).pop() ?? '';
  const safe = base.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '');
  return safe || 'file.txt';
}
