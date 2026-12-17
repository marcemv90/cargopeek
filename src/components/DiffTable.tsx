// A unified diff drawn as a table, shared by the file windows and by the hints of
// the tag comparison. Everything in it is text from an untrusted image, shown
// as React text and nothing else.
import { useMemo, useState } from 'react';
import { diffText, hunkHeader } from '../lib/diff';
import type { TextDiff } from '../lib/diff';

const PAGE = 1500;
const SIGN = { context: ' ', add: '+', del: '-' } as const;

// `compact` leaves out the line numbers and the hunk headers, for a diff of a few
// lines inside another box.
export function DiffTable({ diff, compact = false }: { diff: TextDiff; compact?: boolean }) {
  const [limit, setLimit] = useState(PAGE);
  const total = diff.hunks.reduce((sum, h) => sum + h.lines.length, 0);
  let left = limit;
  return (
    <div className="diff-box">
      <div className="scroll">
        <table className={`diff${compact ? ' is-compact' : ''}`}>
          <tbody>
            {diff.hunks.map((hunk, i) => {
              if (left <= 0) return null;
              const lines = hunk.lines.slice(0, left);
              left -= lines.length;
              return <HunkRows key={i} header={hunkHeader(hunk)} lines={lines} compact={compact} first={i === 0} />;
            })}
          </tbody>
        </table>
      </div>
      {total > limit && (
        <div className="list-foot">
          <span>Showing the first {limit.toLocaleString()} of {total.toLocaleString()} lines.</span>
          <button className="btn btn-sm" onClick={() => setLimit(limit + PAGE)}>Show more</button>
        </div>
      )}
    </div>
  );
}

function HunkRows({ header, lines, compact, first }: { header: string; lines: TextDiff['hunks'][number]['lines']; compact: boolean; first: boolean }) {
  return (
    <>
      {!compact && <tr className="diff-hunk"><td className="diff-num" /><td className="diff-num" /><td className="diff-code">{header}</td></tr>}
      {compact && !first && <tr className="diff-hunk"><td className="diff-code">...</td></tr>}
      {lines.map((line, i) => (
        <tr key={i} className={`diff-line is-${line.kind}`}>
          {!compact && <td className="diff-num">{line.oldNo}</td>}
          {!compact && <td className="diff-num">{line.newNo}</td>}
          <td className="diff-code"><span className="diff-sign">{SIGN[line.kind]}</span>{line.text}</td>
        </tr>
      ))}
    </>
  );
}

// The difference between two short texts, a line diff in the same style as a
// file's. Nothing is drawn when they are the same.
export function ValueDiff({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => diffText(before, after, 3), [before, after]);
  if (!diff.hunks.length) return null;
  return <DiffTable diff={diff} compact />;
}
