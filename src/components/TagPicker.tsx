// A window to pick the tag to compare with: the tags of the repository, with a
// filter, or anything typed (another tag, or a whole reference to compare two
// repositories that hold the same software).
import { SearchIcon, TagIcon, XIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { useTagList } from '../hooks/useTagList';
import { formatRef, parseRef, shortRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { classifyTag, filterTags, sortTags } from '../lib/tags';
import { Modal } from './ui/Modal';

const LIMIT = 100;

interface Props {
  image: ImageRef;
  // Tags that are already one of the sides.
  taken: readonly string[];
  title: string;
  // Gets the whole reference picked.
  onPick: (ref: string) => void;
  onClose: () => void;
}

// What was typed as a reference: a digest alone (`sha256:...`, with or without the `@`) is
// that build of this repository, a name with `/`, `:` or `@` is a whole reference, anything
// else is a tag of this repository.
export function typedRef(image: ImageRef, text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  // Nobody names an image `sha256`: a cut digest is a mistake, not a repository.
  if (/^@?sha256:/i.test(value)) {
    const digest = /^@?(sha256:[a-f0-9]{64})$/i.exec(value);
    return digest ? formatRef({ ...image, digest: digest[1].toLowerCase() }) : null;
  }
  if (/[/:@]/.test(value)) return parseRef(value) ? formatRef(parseRef(value)!) : null;
  return /^[\w][\w.-]{0,127}$/.test(value) ? formatRef({ ...image, tag: value, digest: null }) : null;
}

export function TagPicker({ image, taken, title, onPick, onClose }: Props) {
  const list = useTagList(image, true);
  const [text, setText] = useState('');
  const [showHashes, setShowHashes] = useState(false);
  const tags = useMemo(() => list.names.map(classifyTag), [list.names]);
  const shown = useMemo(() => sortTags(filterTags(tags, { text, variant: '', showHashes }), 'newest'), [tags, text, showHashes]);
  const hashes = useMemo(() => tags.filter((t) => t.kind === 'hash').length, [tags]);
  const typed = typedRef(image, text);
  const exact = shown.some((t) => t.name === text.trim());
  const rows = shown.slice(0, LIMIT);

  return (
    <Modal label={title} className="picker-dialog" onClose={onClose}>
      {(close) => (
        <>
          <header>
            <strong>{title}</strong>
            <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close" onClick={close}><XIcon /></button>
          </header>
          <form
            className="picker-search"
            onSubmit={(e) => { e.preventDefault(); const pick = exact || !typed ? (rows[0] ? formatRef({ ...image, tag: rows[0].name, digest: null }) : null) : typed; if (pick) { onPick(pick); close(); } }}
          >
            <div className="input-wrap">
              <SearchIcon size={16} />
              <input className="input" type="search" autoFocus placeholder="Filter tags, or type a tag, a digest or a reference" aria-label="Filter tags" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
          </form>
          <div className="dialog-body picker-body">
            {typed && !exact && (
              <button className="picker-row picker-typed" onClick={() => { onPick(typed); close(); }}>
                <TagIcon size={16} /> Compare with <code title={typed}>{shortRef(parseRef(typed)!)}</code>
              </button>
            )}
            <ul className="tag-list">
              {rows.map((tag) => {
                const ref = formatRef({ ...image, tag: tag.name, digest: null });
                const isTaken = taken.includes(ref);
                return (
                  <li key={tag.name} className="tag-row">
                    <button className="picker-row" disabled={isTaken} onClick={() => { onPick(ref); close(); }}>
                      <TagIcon size={16} />
                      <span className="mono">{tag.name}</span>
                      {isTaken && <span className="label label-accent">selected</span>}
                      {tag.kind === 'hash' && <span className="label">hash</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {list.phase === 'loading' && <p className="status"><span className="spinner" /> Loading tags, {list.names.length.toLocaleString()} so far</p>}
            {list.error && <div className="error-box"><p>{list.error}</p><button className="btn" onClick={list.more}>Retry</button></div>}
            {!rows.length && list.phase !== 'loading' && list.phase !== 'idle' && !list.error && !typed && <p className="empty">{list.names.length ? 'No tags match.' : 'No tags.'}</p>}
            {shown.length > rows.length && <p className="muted list-note">Showing the first {rows.length} of {shown.length.toLocaleString()} tags. Type to narrow them down.</p>}
            {list.phase === 'more' && <button className="btn" onClick={list.more}>Load more tags from the registry</button>}
          </div>
          {hashes > 0 && (
            <label className="check picker-foot">
              <input type="checkbox" checked={showHashes} onChange={(e) => setShowHashes(e.target.checked)} />
              Show hash and signature tags ({hashes.toLocaleString()})
            </label>
          )}
        </>
      )}
    </Modal>
  );
}
