import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, HistoryIcon, SearchIcon, XIcon } from '@primer/octicons-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { downloadName, loadText } from '../lib/contents';
import { canHighlight, highlightText } from '../lib/highlight';
import type { Token } from '../lib/highlight';
import { formatSize } from '../lib/image';
import type { Layer } from '../lib/image';
import { detectLanguage, LANGUAGE_NAMES } from '../lib/language';
import { clickLine, countLines, findAll, markedRanges, markLine, NO_MARKS } from '../lib/lines';
import type { Marks } from '../lib/lines';
import type { ImageRef } from '../lib/ref';
import { CodeView } from './CodeView';
import { CopyButton } from './ui/CopyButton';
import { Modal } from './ui/Modal';
import { saveFile } from './ui/saveFile';

type Loaded =
  | { status: 'loading' }
  | { status: 'note'; message: string; error?: boolean }
  | { status: 'text'; text: string };

const MAX_MATCHES = 10_000;

function describeMarks(marks: Marks): string {
  const ranges = markedRanges(marks);
  if (!ranges.length) return '';
  const label = ranges.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`));
  if (label.length <= 6) return `${ranges.length === 1 && ranges[0][0] === ranges[0][1] ? 'Line' : 'Lines'} ${label.join(', ')}`;
  return `${ranges.reduce((sum, [from, to]) => sum + to - from + 1, 0).toLocaleString()} lines`;
}

// Text content only: the file comes from an untrusted image and is shown as
// text, never as HTML. `line` is a line to mark and bring into view, for a
// finding that points at one.
export function FilePreview({ image, layer, path, line = 0, onHistory, onClose }: {
  image: ImageRef;
  layer: Layer;
  path: string;
  line?: number;
  // Opens the History tab on this path.
  onHistory: (path: string) => void;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [marks, setMarks] = useState<Marks>(() => (line > 0 ? markLine(line) : NO_MARKS));
  const [highlighted, setHighlighted] = useState<{ text: string; tokens: Token[] | null } | null>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [at, setAt] = useState(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const cancel = new AbortController();
    loadText(image, layer, path, cancel.signal).then(
      (result) => {
        if (cancel.signal.aborted) return;
        if (result.kind === 'missing') setLoaded({ status: 'note', message: 'File not found in layer.' });
        else if (result.kind === 'large') setLoaded({ status: 'note', message: 'File is larger than 1 MB, preview not available.' });
        else if (result.kind === 'binary') setLoaded({ status: 'note', message: 'Binary file.' });
        else setLoaded({ status: 'text', text: result.text });
      },
      (err: Error) => { if (!cancel.signal.aborted) setLoaded({ status: 'note', message: err.message, error: true }); },
    );
    return () => cancel.abort();
  }, [image, layer, path]);

  const text = loaded.status === 'text' ? loaded.text : null;
  const language = useMemo(() => (text === null ? null : detectLanguage(path, text)), [path, text]);
  const lines = useMemo(() => (text === null ? 0 : countLines(text)), [text]);
  const size = useMemo(() => (text === null ? 0 : new TextEncoder().encode(text).length), [text]);
  const tooBig = useMemo(() => text !== null && language !== null && !canHighlight(text), [text, language]);

  // Plain text first, the colours when they are ready.
  useEffect(() => {
    if (text === null || language === null) return;
    let live = true;
    highlightText(text, language).then((tokens) => { if (live) setHighlighted({ text, tokens }); });
    return () => { live = false; };
  }, [text, language]);
  const tokens = highlighted && highlighted.text === text ? highlighted.tokens : null;

  const deferred = useDeferredValue(query);
  const starts = useMemo(() => (finding && text !== null ? findAll(text, deferred, matchCase, MAX_MATCHES) : []), [finding, text, deferred, matchCase]);
  const current = starts.length ? Math.min(at, starts.length - 1) : -1;

  const step = (by: number) => {
    if (starts.length) setAt((current + by + starts.length) % starts.length);
  };
  const closeFind = () => {
    setFinding(false);
    scroller.current?.focus();
  };

  // Ctrl+F (Cmd+F) searches the file, not the page behind it. The listener is
  // on the document because the focus is not always inside the window.
  const ready = text !== null && text !== '';
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      const command = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (command && !e.shiftKey && (e.key.toLowerCase() === 'f' || e.code === 'KeyF')) {
        e.preventDefault();
        if (!finding) {
          const selected = getSelection();
          const picked = selected && scroller.current?.contains(selected.anchorNode) ? selected.toString() : '';
          if (picked && picked.length <= 200 && !picked.includes('\n')) { setQuery(picked); setAt(0); }
          setFinding(true);
        } else {
          input.current?.focus();
          input.current?.select();
        }
      } else if (finding && (e.key === 'F3' || (command && e.key.toLowerCase() === 'g'))) {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    if (finding) {
      input.current?.focus();
      input.current?.select();
    }
  }, [finding]);

  const marked = describeMarks(marks);
  const count = !finding || !deferred ? '' : starts.length ? `${current + 1} of ${starts.length.toLocaleString()}${starts.length >= MAX_MATCHES ? '+' : ''}` : 'No results';

  return (
    <Modal
      label={`Preview of /${path}`}
      className="preview-dialog"
      onClose={onClose}
      onCancel={(e) => { if (finding) { e.preventDefault(); closeFind(); } }}
    >
      {(close) => (
        <>
          <header>
            <strong>/{path}</strong>
            {ready && (
              <button className="btn btn-sm btn-icon" aria-label="Find in file" aria-pressed={finding} title="Find in file (Ctrl+F)" onClick={() => (finding ? closeFind() : setFinding(true))}>
                <SearchIcon />
              </button>
            )}
            {ready && <CopyButton text={text} label="Copy the file" />}
            {ready && (
              <button className="btn btn-invisible btn-icon btn-sm" aria-label="Save the file" title="Save the file" onClick={() => saveFile(downloadName(path), text, 'text/plain')}>
                <DownloadIcon />
              </button>
            )}
            <button className="btn btn-sm" onClick={() => { close(); onHistory(path); }}><HistoryIcon /> History</button>
            <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close preview" onClick={close}><XIcon /></button>
          </header>
          {finding && ready && (
            <form className="find-bar" role="search" onSubmit={(e) => { e.preventDefault(); step(1); }}>
              <input
                ref={input}
                className="input"
                type="text"
                spellCheck={false}
                autoComplete="off"
                placeholder="Find in file"
                aria-label="Find in file"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setAt(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
                  else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); step(-1); }
                }}
              />
              <button type="button" className="btn btn-sm btn-icon find-case" aria-pressed={matchCase} aria-label="Match case" title="Match case" onClick={() => { setMatchCase(!matchCase); setAt(0); }}>Aa</button>
              <span className="find-count" role="status">{count}</span>
              <button type="button" className="btn btn-sm btn-icon" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={!starts.length} onClick={() => step(-1)}><ChevronUpIcon /></button>
              <button type="submit" className="btn btn-sm btn-icon" aria-label="Next match" title="Next match (Enter)" disabled={!starts.length}><ChevronDownIcon /></button>
              <button type="button" className="btn btn-invisible btn-icon btn-sm" aria-label="Close find" onClick={closeFind}><XIcon /></button>
            </form>
          )}
          {text !== null && (
            <div className="file-info">
              <span>
                {language && <>{LANGUAGE_NAMES[language]}{tooBig ? ' (too large to highlight)' : ''}{' \u00b7 '}</>}
                {lines.toLocaleString()} {lines === 1 ? 'line' : 'lines'}{' \u00b7 '}{formatSize(size)}
              </span>
              {marked && (
                <span className="file-marks" role="status">
                  <span>{marked} marked</span>
                  <button type="button" className="btn btn-invisible btn-sm" onClick={() => setMarks(NO_MARKS)}>Clear</button>
                </span>
              )}
            </div>
          )}
          {loaded.status === 'loading' && <p className="status dialog-note"><span className="spinner" /> Loading...</p>}
          {loaded.status === 'note' && (loaded.error ? <div className="error-box dialog-note"><p>{loaded.message}</p></div> : <p className="empty">{loaded.message}</p>)}
          {text === '' && <p className="empty">The file is empty.</p>}
          {ready && (
            <CodeView
              text={text}
              tokens={tokens}
              marks={marks}
              onLine={(n, keys) => setMarks((m) => clickLine(m, n, keys))}
              find={finding && starts.length ? { starts, length: deferred.length, current } : null}
              reveal={line}
              scrollRef={scroller}
            />
          )}
        </>
      )}
    </Modal>
  );
}
