// Indexes layers a few at a time and tells subscribers when anything changes.
// Shared by every tab, so a layer is only downloaded once.
import type { IndexResult } from './protocol';

export type LayerState =
  | { status: 'idle' }
  | { status: 'queued' }
  | { status: 'loading'; received: number }
  | ({ status: 'ready' } & IndexResult)
  | { status: 'error'; message: string };

// An image with more compressed layers than this asks before reading them all, and a
// check that would start by itself waits for the user.
export const LARGE_IMAGE = 500e6;

export type FetchIndex = (index: number, onProgress: (received: number) => void, signal: AbortSignal) => Promise<IndexResult>;

export class LayerStore {
  private states: readonly LayerState[];
  private queue: number[] = [];
  private active = 0;
  private disposed = false;
  private readonly abort = new AbortController();
  private readonly listeners = new Set<() => void>();

  constructor(
    count: number,
    private readonly fetchIndex: FetchIndex,
    private readonly concurrency = 3,
  ) {
    this.states = Array.from({ length: count }, () => ({ status: 'idle' }) as LayerState);
  }

  // Arrow functions so they can be handed straight to useSyncExternalStore.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): readonly LayerState[] => this.states;

  // Starts one layer ahead of anything already waiting, including layers
  // queued by loadAll().
  load(index: number): void {
    if (this.disposed) return;
    if (this.states[index]?.status === 'queued') {
      this.queue = [index, ...this.queue.filter((i) => i !== index)];
    } else if (this.canStart(index)) {
      this.set(index, { status: 'queued' });
      this.queue.unshift(index);
    } else {
      return;
    }
    this.pump();
  }

  // Starts every layer that is not loaded yet, in order.
  loadAll(): void {
    for (let i = 0; i < this.states.length; i++) {
      if (!this.canStart(i)) continue;
      this.set(i, { status: 'queued' });
      this.queue.push(i);
    }
    this.pump();
  }

  // Stops everything. The store cannot be used afterwards.
  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.listeners.clear();
  }

  private canStart(index: number): boolean {
    if (this.disposed) return false;
    const status = this.states[index]?.status;
    return status === 'idle' || status === 'error';
  }

  private set(index: number, state: LayerState): void {
    if (this.disposed) return;
    this.states = this.states.map((s, i) => (i === index ? state : s));
    this.listeners.forEach((listener) => listener());
  }

  private pump(): void {
    while (!this.disposed && this.active < this.concurrency && this.queue.length) {
      void this.run(this.queue.shift()!);
    }
  }

  private async run(index: number): Promise<void> {
    this.active++;
    this.set(index, { status: 'loading', received: 0 });
    try {
      const result = await this.fetchIndex(index, (received) => {
        if (this.states[index].status === 'loading') this.set(index, { status: 'loading', received });
      }, this.abort.signal);
      this.set(index, { status: 'ready', ...result });
    } catch (err) {
      if (!this.abort.signal.aborted) this.set(index, { status: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      this.active--;
      this.pump();
    }
  }
}
