// Messages between the page and the layer worker.
import type { Descriptor } from './image';
import type { PackageSource } from './packages';
import type { ImageRef } from './ref';
import type { SecretHit } from './secrets';
import type { TarEntry } from './tar';

// `auth` is the account the person signed in with, for this one job: the worker has a memory
// of its own and is gone when the job ends.
export type WorkerRequest = { id: number; ref: ImageRef; layer: Descriptor; auth?: string } & (
  | { action: 'index' }
  | { action: 'extract'; path: string }
);

export type WorkerMessage =
  | { id: number; progress: number }
  | { id: number; result: unknown }
  | { id: number; error: string; code?: string };

// What reading a layer gives: every entry, plus the text of the account files
// when the layer writes them, so ids can be shown as names later, and what the
// package databases it writes list, and the credentials its files hold.
export interface IndexResult {
  entries: TarEntry[];
  passwd: string | null;
  group: string | null;
  // Text of /etc/os-release (or /usr/lib/os-release) when the layer writes it.
  osRelease: string | null;
  packages: PackageSource[];
  // Credentials found in the files of the layer, with a masked sample.
  secrets: SecretHit[];
}
export type ExtractResult = { tooLarge: true } | { bytes: Uint8Array } | null;
