import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { apiFetch, apiUrl } from '../lib/api';
import { formatRef, parseRef } from '../lib/ref';
import { imageLink } from '../links';

interface SearchResult {
  repo_name: string;
  short_description?: string;
}

export function SearchForm({ initial = '' }: { initial?: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const [results, setResults] = useState<SearchResult[]>([]);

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
  };

  return (
    <form className="search" onSubmit={submit}>
      <input
        type="search"
        name="ref"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Image reference, e.g. nginx:latest or ghcr.io/org/app:1.0"
        aria-label="Image reference"
        autoComplete="off"
        spellCheck="false"
      />
      <button className="primary">Explore</button>
      <ul className="results">
        {results.map((r) => (
          <li key={r.repo_name}>
            <Link to={imageLink(r.repo_name)}>{r.repo_name}</Link>
            <span className="muted">{r.short_description || ''}</span>
          </li>
        ))}
      </ul>
    </form>
  );
}
