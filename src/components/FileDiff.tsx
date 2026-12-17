// How one path differs between two points of the build: what its headers say,
// and for text files a line diff of the contents. The contents are read from
// the layers that wrote each version, on demand, and are shown as text only.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { ownerIds, ownerLabel } from '../lib/accounts';
import type { Accounts } from '../lib/accounts';
import { aspectsOf, formatDelta } from '../lib/compare';
import type { Aspect, FileState } from '../lib/compare';
import { loadText } from '../lib/contents';
import type { FileText } from '../lib/contents';
import { diffText, hunkHeader } from '../lib/diff';
import type { TextDiff } from '../lib/diff';
import { formatMode } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { ImageRef } from '../lib/ref';

const PAGE = 1500;

interface Props {
  image: ImageRef;
  owners: OwnerStep[];
  accounts: Accounts;
  path: string;
  // The path before and after, null on the side where it does not exist.
  before: FileState | null;
  after: FileState | null;
  // When the two versions are in different images (two tags), the second one's
  // own image, owners (the layers `after.layer` points into) and accounts.
  afterImage?: ImageRef;
  afterOwners?: OwnerStep[];
  afterAccounts?: Accounts;
  // Something to say about the two texts, shown above the diff (the variables a
  // script reads, for one).
  annotate?: (before: string, after: string) => ReactNode;
}

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; before: FileText | null; after: FileText | null };

const time = (seconds: number): string => {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? String(seconds) : `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
};

const REASON: Record<Exclude<FileText['kind'], 'text'>, string> = {
  missing: 'The file was not found in its layer.',
  large: 'The file is larger than 1 MB, so its contents are not compared.',
  binary: 'Binary file: its contents are not compared.',
};

export function FileDiff({ image, owners, accounts, path, before, after, afterImage, afterOwners, afterAccounts, annotate }: Props) {
  // Only regular files have contents to compare. A link, a directory or a
  // change of type is described by its headers alone.
  const comparable = (!!before || !!after) && (!before || before.type === 'file') && (!after || after.type === 'file');
  const beforeLayer = before ? owners[before.layer].layer : null;
  const afterLayer = after ? (afterOwners ?? owners)[after.layer].layer : null;
  const sourceOfAfter = afterImage ?? image;
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });

  useEffect(() => {
    if (!comparable) return;
    const cancel = new AbortController();
    setLoaded({ status: 'loading' });
    Promise.all([
      beforeLayer ? loadText(image, beforeLayer, path, cancel.signal) : null,
      afterLayer ? loadText(sourceOfAfter, afterLayer, path, cancel.signal) : null,
    ]).then(
      ([b, a]) => { if (!cancel.signal.aborted) setLoaded({ status: 'ready', before: b, after: a }); },
      (err: Error) => { if (!cancel.signal.aborted) setLoaded({ status: 'error', message: err.message }); },
    );
    return () => cancel.abort();
  }, [image, sourceOfAfter, path, comparable, beforeLayer, afterLayer]);

  return (
    <div className="file-diff">
      <Headers before={before} after={after} accounts={accounts} afterAccounts={afterAccounts ?? accounts} />
      {comparable && <Contents loaded={loaded} annotate={annotate} />}
    </div>
  );
}

// The headers that differ, or the headers of the side that exists.
function Headers({ before, after, accounts, afterAccounts }: { before: FileState | null; after: FileState | null; accounts: Accounts; afterAccounts: Accounts }) {
  if (before && after) {
    const aspects = new Set<Aspect>(aspectsOf(before, after));
    const rows: { label: string; from: string; to: string; title?: string }[] = [];
    if (aspects.has('type')) rows.push({ label: 'Type', from: before.type, to: after.type });
    if (aspects.has('size')) rows.push({ label: 'Size', from: formatSize(before.size), to: `${formatSize(after.size)} (${formatDelta(after.size - before.size)})` });
    if (aspects.has('mode')) rows.push({ label: 'Permissions', from: formatMode(before.type, before.mode), to: formatMode(after.type, after.mode) });
    if (aspects.has('owner')) rows.push({ label: 'Owner', from: ownerLabel(before, accounts), to: ownerLabel(after, afterAccounts), title: `${ownerIds(before)} to ${ownerIds(after)}` });
    if (aspects.has('target')) rows.push({ label: 'Link target', from: before.link || '(none)', to: after.link || '(none)' });
    if (aspects.has('time')) rows.push({ label: 'Modified', from: time(before.mtime), to: time(after.mtime) });
    if (!rows.length) return <p className="muted file-diff-note">Size, permissions, owner and time are the same.</p>;
    return (
      <dl className="meta">
        {rows.map((row) => (
          <div key={row.label} className="meta-row" title={row.title}>
            <dt>{row.label}</dt>
            <dd><code>{row.from}</code><span className="muted">{' -> '}</span><code>{row.to}</code></dd>
          </div>
        ))}
      </dl>
    );
  }
  const state = before ?? after;
  if (!state) return null;
  const parts = [state.type, formatMode(state.type, state.mode), ownerLabel(state, state === after ? afterAccounts : accounts), state.type === 'file' ? formatSize(state.size) : '', state.link ? `-> ${state.link}` : '', time(state.mtime)];
  return <p className="muted file-diff-note mono">{parts.filter(Boolean).join('  ')}</p>;
}

const textOf = (value: FileText | null): string | null => (value === null ? '' : value.kind === 'text' ? value.text : null);

function Contents({ loaded, annotate }: { loaded: Loaded; annotate?: Props['annotate'] }) {
  const texts = useMemo(() => (loaded.status === 'ready' ? [textOf(loaded.before), textOf(loaded.after)] : null), [loaded]);
  const diff = useMemo(() => (texts && texts[0] !== null && texts[1] !== null ? diffText(texts[0], texts[1]) : null), [texts]);

  if (loaded.status === 'loading') return <p className="status"><span className="spinner" /> Reading the file...</p>;
  if (loaded.status === 'error') return <div className="error-box"><p>{loaded.message}</p></div>;
  if (!texts || !diff) {
    const bad = [loaded.before, loaded.after].find((value): value is Exclude<FileText, { kind: 'text' }> => !!value && value.kind !== 'text');
    return <p className="muted file-diff-note">{bad ? REASON[bad.kind] : ''}</p>;
  }
  if (!diff.hunks.length) {
    return <p className="muted file-diff-note">{texts[0] === texts[1] ? 'The contents are identical.' : 'Only the end of the last line differs: a final line break was added or removed.'}</p>;
  }
  return (
    <>
      {annotate && texts[0] !== null && texts[1] !== null ? annotate(texts[0], texts[1]) : null}
      <p className="diff-stat">
        <span className="text-success">+{diff.added.toLocaleString()}</span>
        <span className="text-danger">-{diff.removed.toLocaleString()}</span>
        <span className="muted">{diff.added + diff.removed === 1 ? 'line' : 'lines'} changed</span>
      </p>
      {diff.coarse && <p className="muted file-diff-note">The two versions have little in common, so the changed region is shown as a whole.</p>}
      <DiffTable diff={diff} />
    </>
  );
}

function DiffTable({ diff }: { diff: TextDiff }) {
  const [limit, setLimit] = useState(PAGE);
  const total = diff.hunks.reduce((sum, h) => sum + h.lines.length, 0);
  let left = limit;
  return (
    <div className="diff-box">
      <div className="scroll">
        <table className="diff">
          <tbody>
            {diff.hunks.map((hunk, i) => {
              if (left <= 0) return null;
              const lines = hunk.lines.slice(0, left);
              left -= lines.length;
              return (
                <HunkRows key={i} header={hunkHeader(hunk)} lines={lines} />
              );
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

const SIGN = { context: ' ', add: '+', del: '-' } as const;

function HunkRows({ header, lines }: { header: string; lines: TextDiff['hunks'][number]['lines'] }) {
  return (
    <>
      <tr className="diff-hunk"><td className="diff-num" /><td className="diff-num" /><td className="diff-code">{header}</td></tr>
      {lines.map((line, i) => (
        <tr key={i} className={`diff-line is-${line.kind}`}>
          <td className="diff-num">{line.oldNo}</td>
          <td className="diff-num">{line.newNo}</td>
          <td className="diff-code"><span className="diff-sign">{SIGN[line.kind]}</span>{line.text}</td>
        </tr>
      ))}
    </>
  );
}
