import { useEffect, useRef, useState } from 'react';
import { apiFetch, apiUrl } from '../lib/api';
import type { ImageRef } from '../lib/ref';

// Pages requested in a row before asking the user. Docker Hub sends 200 a page.
const MAX_PAGES = 40;

export type TagPhase = 'idle' | 'loading' | 'more' | 'done' | 'error';

export interface TagList {
  names: string[];
  phase: TagPhase;
  error: string | null;
}

// The tags of a repository, loaded page after page up to MAX_PAGES, then on
// request (`more`). Nothing is asked until `enabled`.
export function useTagList(image: Pick<ImageRef, 'registry' | 'repo'>, enabled: boolean): TagList & { more: () => void } {
  const [run, setRun] = useState(0);
  const [loaded, setLoaded] = useState<TagList>({ names: [], phase: 'idle', error: null });
  // Where the next request continues. Kept outside state so an aborted run
  // (StrictMode, leaving the page) hands over to the next one.
  const cursor = useRef<{ last: string | null; names: string[] }>({ last: null, names: [] });
  const { registry, repo } = image;

  // Loads every page one after the other, up to MAX_PAGES, then waits for
  // `more` (which changes `run`). Cleanup aborts the request.
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const state = cursor.current;
    setLoaded((l) => ({ ...l, phase: 'loading', error: null }));

    (async () => {
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await apiFetch(apiUrl('tags', { registry, repo }, state.last ? { last: state.last } : {}), { signal: abort.signal });
        const names = ((await res.json()) as { tags?: string[] | null }).tags || [];
        if (abort.signal.aborted) return;
        state.names = [...state.names, ...names];
        state.last = names.at(-1) ?? state.last;
        const more = Boolean(res.headers.get('link') && names.length);
        setLoaded({ names: state.names, phase: more ? (page === MAX_PAGES - 1 ? 'more' : 'loading') : 'done', error: null });
        if (!more) return;
      }
    })().catch((err: unknown) => {
      if (!abort.signal.aborted) setLoaded((l) => ({ ...l, phase: 'error', error: err instanceof Error ? err.message : String(err) }));
    });
    return () => abort.abort();
  }, [registry, repo, enabled, run]);

  return { ...loaded, more: () => setRun((r) => r + 1) };
}
