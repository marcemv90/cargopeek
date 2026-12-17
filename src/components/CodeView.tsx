import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { CSSProperties, MouseEvent, ReactNode, Ref } from 'react';
import type { Token } from '../lib/highlight';
import { countLines, lineOfOffset, markedRanges } from '../lib/lines';
import type { ClickKeys, LineRange, Marks } from '../lib/lines';

// Text of a file with a column of line numbers.
//
// The file is rendered as it is, in one <pre>, with the highlighted tokens as
// spans and the line breaks as line breaks. Nothing is added to it, so what
// the user selects and copies is exactly the file, and the line numbers live in
// a separate column that cannot be selected. Marked lines and search matches
// are drawn behind and over the text without touching it: the marked lines as
// bands (every line is one `--cp-line` high, so a line sits at a known offset),
// the matches with the CSS Custom Highlight API.

export interface Find {
  // Offset in the text of each match, and the length they all share.
  starts: readonly number[];
  length: number;
  // Index in `starts` of the match to show.
  current: number;
}

interface Props {
  text: string;
  // The highlighted file, or null to show the text plain.
  tokens: readonly Token[] | null;
  marks: Marks;
  onLine: (line: number, keys: ClickKeys) => void;
  find: Find | null;
  // A line to bring into view when the file is shown.
  reveal: number;
  scrollRef?: Ref<HTMLDivElement>;
}

function renderTokens(tokens: readonly Token[]): ReactNode[] {
  return tokens.map((token, i) => (typeof token === 'string' ? token : <span key={i} className={token.cls}>{renderTokens(token.kids)}</span>));
}

function Bands({ ranges }: { ranges: readonly LineRange[] }) {
  return (
    <div className="code-bands" aria-hidden="true">
      {ranges.map(([from, to]) => (
        <div key={from} className="code-band" style={{ '--cp-from': from, '--cp-lines': to - from + 1 } as CSSProperties} />
      ))}
    </div>
  );
}

// One Range for each match, found by walking the text nodes of `root`: a match
// can start in one token and end in another.
function rangesFor(root: Node, starts: readonly number[], length: number): Range[] {
  const nodes: Text[] = [];
  const bases: number[] = [];
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length) continue;
    nodes.push(node);
    bases.push(total);
    total += node.length;
  }
  // The node that holds the character at `offset`.
  const nodeAt = (offset: number): number => {
    let low = 0;
    let high = nodes.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (bases[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const ranges: Range[] = [];
  for (const start of starts) {
    if (!nodes.length || start + length > total) break;
    const first = nodeAt(start);
    const last = nodeAt(start + length - 1);
    const range = document.createRange();
    range.setStart(nodes[first], start - bases[first]);
    range.setEnd(nodes[last], start + length - bases[last]);
    ranges.push(range);
  }
  return ranges;
}

// Scrolls `scroller` until `range` is inside it and clear of the sticky gutter.
function bringIntoView(scroller: HTMLElement, gutter: number, range: Range): void {
  const target = range.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const margin = 24;
  if (target.top < box.top || target.bottom > box.bottom) {
    scroller.scrollTop += target.top - box.top - (box.height - target.height) / 2;
  }
  if (target.left < box.left + gutter + margin) scroller.scrollLeft -= box.left + gutter + margin - target.left;
  else if (target.right > box.right - margin) scroller.scrollLeft += target.right - (box.right - margin);
}

const supportsHighlights = (): boolean => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

export function CodeView({ text, tokens, marks, onLine, find, reveal, scrollRef }: Props) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const code = useRef<HTMLPreElement>(null);
  const found = useRef<Range[]>([]);

  const lines = useMemo(() => countLines(text), [text]);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines]);
  // The same element each render, so React leaves the (large) text alone when
  // only the marks or the search change.
  const content = useMemo(() => (tokens ? renderTokens(tokens) : text), [tokens, text]);
  const ranges = useMemo(() => markedRanges(marks), [marks]);

  // Bring the line the file was opened for into view.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || reveal < 1) return;
    const style = getComputedStyle(gutter.current!);
    const line = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + (reveal - 1) * line;
    el.scrollTop = Math.max(0, top - el.clientHeight / 3);
  }, [text, reveal]);

  // Every match, painted over the text.
  const starts = find?.starts;
  const length = find?.length;
  useEffect(() => {
    found.current = [];
    if (!starts?.length || !length || !code.current) return;
    const matches = rangesFor(code.current, starts, length);
    found.current = matches;
    if (!supportsHighlights()) return;
    CSS.highlights.set('cp-find', new Highlight(...matches));
    return () => { CSS.highlights.delete('cp-find'); };
  }, [starts, length, content]);

  // The match the user is on, over the others, and scrolled to.
  const current = find?.current ?? -1;
  useEffect(() => {
    const range = found.current[current];
    if (!range) return;
    if (scroller.current) bringIntoView(scroller.current, gutter.current?.offsetWidth ?? 0, range);
    if (!supportsHighlights()) return;
    const highlight = new Highlight(range);
    highlight.priority = 1;
    CSS.highlights.set('cp-find-current', highlight);
    return () => { CSS.highlights.delete('cp-find-current'); };
  }, [starts, length, content, current]);

  // Without the highlight API (an older browser) the match is not painted, so
  // its line is: a band, which every browser can draw. Selecting the match
  // instead would take the focus away from the search box.
  const matchLine = useMemo(
    () => (starts && current >= 0 && !supportsHighlights() ? lineOfOffset(text, starts[current]) : 0),
    [starts, current, text],
  );

  const setScroller = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    if (typeof scrollRef === 'function') scrollRef(el);
    else if (scrollRef) scrollRef.current = el;
  }, [scrollRef]);

  const clickGutter = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // No text selection and no focus change: a number is a button, not text.
    e.preventDefault();
    const style = getComputedStyle(e.currentTarget);
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top - parseFloat(style.paddingTop);
    const line = Math.floor(y / parseFloat(style.lineHeight)) + 1;
    if (y >= 0 && line >= 1 && line <= lines) onLine(line, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
  };

  return (
    <div
      className="code-scroll"
      ref={setScroller}
      tabIndex={0}
      role="region"
      aria-label="File contents"
    >
      <div className="code-body">
        <div className="code-gutter" ref={gutter} onMouseDown={clickGutter} title="Click a line number to mark the line. Shift marks a range, Ctrl or Cmd adds a line.">
          <Bands ranges={ranges} />
          <pre aria-hidden="true">{numbers}</pre>
        </div>
        <div className="code-main">
          <Bands ranges={ranges} />
          {matchLine > 0 && (
            <div className="code-bands" aria-hidden="true">
              <div className="code-band code-band-find" style={{ '--cp-from': matchLine } as CSSProperties} />
            </div>
          )}
          <pre className="code-text" ref={code}>{content}</pre>
        </div>
      </div>
    </div>
  );
}
