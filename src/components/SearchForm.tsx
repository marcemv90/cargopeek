import { SearchIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ClipboardEvent, FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { apiFetch, apiUrl } from '../lib/api';
import { formatRef, parseRef, referenceIn, refProblem } from '../lib/ref';
import { imageLink } from '../links';

interface SearchResult {
  repo_name: string;
  short_description?: string;
}

// On a phone the box is half as wide: a shorter example fits where the long one is cut.
const NARROW = '(max-width: 640px)';
const onNarrow = (notify: () => void) => {
  const query = window.matchMedia?.(NARROW);
  query?.addEventListener('change', notify);
  return () => query?.removeEventListener('change', notify);
};
const isNarrow = () => window.matchMedia?.(NARROW).matches ?? false;

export function SearchForm({ initial = '', compact = false }: { initial?: string; compact?: boolean }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const narrow = useSyncExternalStore(onNarrow, isNarrow);

  // "/" jumps to the box from anywhere on the page, as on GitHub. The home page also
  // starts in it, unless the device has no pointer to hover with: there a keyboard
  // popping up over the page is not welcome.
  useEffect(() => {
    if (!compact && window.matchMedia?.('(hover: hover)').matches) input.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable], dialog[open]')) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [compact]);

  useEffect(() => {
    const q = value.trim();
    // Suggestions come from Docker Hub only, for plain names.
    if (q.length < 3 || /[.:@]/.test(q)) {
      setResults([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const body = (await (await apiFetch(apiUrl('search', null, { q }))).json()) as { results?: SearchResult[] };
        if (!stale) setResults(body.results || []);
      } catch {
        if (!stale) setResults([]);
      }
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [value]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const ref = parseRef(value);
    if (ref) navigate(imageLink(formatRef(ref)));
    else if (value.trim()) setProblem(refProblem(value));
    else input.current?.focus();
  };

  // A command or a line of a file pasted whole becomes the reference in it: the box
  // would otherwise squash the lines of a Dockerfile into one.
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const found = referenceIn(text);
    if (found !== text.trim() && parseRef(found)) {
      e.preventDefault();
      setValue(found);
      setProblem(null);
    }
  };

  return (
    <form className={`search${compact ? ' page-search' : ''}`} onSubmit={submit} role="search">
      <div className="search-field">
        <div className="search-input">
          <SearchIcon size={16} />
          <input
            className="input input-lg"
            type="search"
            name="ref"
            ref={input}
            value={value}
            onChange={(e) => { setValue(e.target.value); setProblem(null); }}
            onPaste={paste}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'search-problem' : undefined}
            aria-keyshortcuts="/"
            placeholder={narrow ? 'e.g. nginx:latest' : 'Image reference, e.g. nginx:latest or ghcr.io/org/app:1.0'}
            aria-label="Image reference"
            autoComplete="off"
            spellCheck="false"
          />
          <kbd className="search-key" aria-hidden="true">/</kbd>
        </div>
        <button className="btn btn-primary">Explore</button>
      </div>
      {problem && <p className="search-problem" id="search-problem" role="alert">{problem}</p>}
      <ul className="suggestions" aria-label="Suggestions">
        {results.map((r) => (
          <li key={r.repo_name}>
            <Link to={imageLink(r.repo_name)}>
              <span className="name">{r.repo_name}</span>
              <span className="desc">{r.short_description || ''}</span>
            </Link>
          </li>
        ))}
      </ul>
    </form>
  );
}
