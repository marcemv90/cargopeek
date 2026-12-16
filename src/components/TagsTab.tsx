import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, apiUrl } from '../lib/api';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { imageLink } from '../links';

export function TagsTab({ image, active }: { image: ImageRef; active: boolean }) {
  const [tags, setTags] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const load = useCallback(async (after: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(apiUrl('tags', image, after ? { last: after } : {}));
      const page = ((await res.json()) as { tags?: string[] | null }).tags || [];
      setTags((prev) => [...prev, ...page]);
      setMore(Boolean(res.headers.get('link') && page.length));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [image]);

  // Tags are only requested the first time the tab is shown. Nothing is
  // aborted on cleanup, so a ref guard is safe here.
  useEffect(() => {
    if (active && !started.current) {
      started.current = true;
      void load(null);
    }
  }, [active, load]);

  let message = '';
  if (loading) message = 'Loading tags...';
  else if (!error && started.current && !tags.length) message = 'No tags.';

  // Plain anchors, not <Link>: registries like gcr.io return tens of thousands
  // of tags at once, and a router Link per tag used 103 MB of heap instead of 29 MB.
  return (
    <div>
      <ul className="tags">
        {tags.map((tag, i) => (
          <li key={i}><a href={`#${imageLink(formatRef({ ...image, tag, digest: null }))}`}>{tag}</a></li>
        ))}
      </ul>
      {error && <p className="muted">{error}</p>}
      {message && <p className="muted">{message}</p>}
      {error && <button onClick={() => load(tags.at(-1) ?? null)}>Retry</button>}
      {more && !loading && !error && <button onClick={() => load(tags.at(-1) ?? null)}>Load more</button>}
    </div>
  );
}
