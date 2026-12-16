import { FilterIcon, SearchIcon, TagIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, apiUrl } from '../lib/api';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { classifyTag, commonVariants, filterTags, sortTags } from '../lib/tags';
import type { SortMode } from '../lib/tags';
import { imageLink } from '../links';
import { SelectMenu } from './ui/SelectMenu';

const PAGE = 50;
// Pages requested in a row before asking the user. Docker Hub sends 200 a page.
const MAX_PAGES = 40;

const SORTS = [
  { value: 'newest', label: 'Newest version' },
  { value: 'az', label: 'A to Z' },
  { value: 'za', label: 'Z to A' },
];

type Phase = 'idle' | 'loading' | 'more' | 'done' | 'error';

interface Loaded {
  names: string[];
  phase: Phase;
  error: string | null;
}

export function TagsTab({ image, active }: { image: ImageRef; active: boolean }) {
  const [started, setStarted] = useState(false);
  const [run, setRun] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>({ names: [], phase: 'idle', error: null });
  // Where the next request continues. Kept outside state so an aborted run
  // (StrictMode, leaving the page) hands over to the next one.
  const cursor = useRef<{ last: string | null; names: string[] }>({ last: null, names: [] });

  const [text, setText] = useState('');
  const [variant, setVariant] = useState('');
  const [sort, setSort] = useState<SortMode>('newest');
  const [showHashes, setShowHashes] = useState(false);
  const [visible, setVisible] = useState(PAGE);

  useEffect(() => { if (active) setStarted(true); }, [active]);

  // Loads every page one after the other, up to MAX_PAGES, then waits for the
  // "Load more" button (which changes `run`). Cleanup aborts the request.
  useEffect(() => {
    if (!started) return;
    const abort = new AbortController();
    const state = cursor.current;
    setLoaded((l) => ({ ...l, phase: 'loading', error: null }));

    (async () => {
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await apiFetch(apiUrl('tags', image, state.last ? { last: state.last } : {}), { signal: abort.signal });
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
  }, [image, started, run]);

  const tags = useMemo(() => loaded.names.map(classifyTag), [loaded.names]);
  const variants = useMemo(() => commonVariants(tags.filter((t) => t.kind !== 'hash')), [tags]);
  const hashes = useMemo(() => tags.filter((t) => t.kind === 'hash').length, [tags]);
  const shown = useMemo(
    () => sortTags(filterTags(tags, { text, variant, showHashes }), sort),
    [tags, text, variant, showHashes, sort],
  );
  const rows = shown.slice(0, visible);

  const reset = <T,>(set: (value: T) => void) => (value: T) => { set(value); setVisible(PAGE); };
  const { phase, error } = loaded;

  // Plain anchors, not <Link>: registries like gcr.io return tens of thousands
  // of tags at once, and a router Link per tag used 103 MB of heap instead of 29 MB.
  return (
    <div>
      <div className="toolbar">
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input className="input" type="search" placeholder="Filter tags" aria-label="Filter tags" value={text} onChange={(e) => reset(setText)(e.target.value)} />
        </div>
        <SelectMenu ariaLabel="Sort tags" value={sort} options={SORTS} onChange={(v) => reset(setSort)(v as SortMode)} />
        {hashes > 0 && (
          <label className="check">
            <input type="checkbox" checked={showHashes} onChange={(e) => reset(setShowHashes)(e.target.checked)} />
            Show hash and signature tags ({hashes.toLocaleString()})
          </label>
        )}
      </div>
      {variants.length > 0 && (
        <div className="chips" role="group" aria-label="Variant">
          <button className="chip" aria-pressed={variant === ''} onClick={() => reset(setVariant)('')}><FilterIcon size={12} /> All</button>
          <button className="chip" aria-pressed={variant === 'plain'} onClick={() => reset(setVariant)('plain')}>Plain</button>
          {variants.map((v) => (
            <button key={v.name} className="chip" aria-pressed={variant === v.name} onClick={() => reset(setVariant)(v.name)}>
              {v.name} <span className="count">{v.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
      <div className="box">
        <div className="box-head">
          <TagIcon size={16} />
          <h2>{shown.length.toLocaleString()} {shown.length === 1 ? 'tag' : 'tags'}</h2>
          {phase === 'loading' && <span className="muted"><span className="spinner" /> Loading, {loaded.names.length.toLocaleString()} so far</span>}
        </div>
        {rows.length > 0 && (
          <ul className="tag-list">
            {rows.map((tag) => (
              <li key={tag.name} className={`tag-row${tag.name === image.tag ? ' is-current' : ''}`}>
                <TagIcon size={16} />
                <a href={`#${imageLink(formatRef({ ...image, tag: tag.name, digest: null }))}`}>{tag.name}</a>
                {tag.name === image.tag && <span className="label label-accent">current</span>}
                {tag.kind === 'hash' && <span className="label">hash</span>}
              </li>
            ))}
          </ul>
        )}
        {rows.length === 0 && phase !== 'loading' && phase !== 'idle' && !error && (
          <p className="empty">{loaded.names.length ? 'No tags match.' : 'No tags.'}</p>
        )}
        {error && (
          <div className="box-row">
            <p className="text-danger">{error}</p>
            <button className="btn" onClick={() => setRun((r) => r + 1)}>Retry</button>
          </div>
        )}
        {(shown.length > rows.length || phase === 'more') && (
          <div className="list-foot">
            {shown.length > rows.length && (
              <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>
                Show {Math.min(PAGE, shown.length - rows.length)} more
              </button>
            )}
            {phase === 'more' && <button className="btn" onClick={() => setRun((r) => r + 1)}>Load more tags from the registry</button>}
            <span>Showing {rows.length.toLocaleString()} of {shown.length.toLocaleString()}</span>
          </div>
        )}
      </div>
    </div>
  );
}
