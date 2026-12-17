import { formatRef, parseRef } from './ref';

// The images this browser opened last, kept in this browser only (localStorage): the
// home page lists them so a second visit starts where the first one ended. Nothing
// about them is sent anywhere. What comes back from storage is not trusted: each entry
// has to be a reference that reads back as itself.
const KEY = 'cargopeek-recent';
export const MAX_RECENT = 8;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const defaultStore = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    // A browser that blocks storage still runs the page.
    return null;
  }
};

export function readRecent(store: Store | null = defaultStore()): string[] {
  try {
    const list: unknown = JSON.parse(store?.getItem(KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    for (const item of list) {
      if (typeof item !== 'string' || item.length > 300) continue;
      const ref = parseRef(item);
      if (ref && formatRef(ref) === item) seen.add(item);
    }
    return [...seen].slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

// Puts an image first, once, and drops the oldest beyond MAX_RECENT.
export function addRecent(ref: string, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(KEY, JSON.stringify([ref, ...readRecent(store).filter((r) => r !== ref)].slice(0, MAX_RECENT)));
  } catch {
    // Full or blocked: the list is a convenience.
  }
}

export function forgetRecent(store: Store | null = defaultStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}
