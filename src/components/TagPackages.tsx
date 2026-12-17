// The packages of the two tags that differ: added, removed, upgraded, downgraded.
// It needs every layer of both images, which the files list below it asks for, so
// it draws once they are read.
import { SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { formatSize } from '../lib/image';
import type { PackageChange, PackageDiff, PackageStatus } from '../lib/pkgdiff';
import { KIND_LABEL } from './PackagesTab';
import { shown } from './TagSections';

const PAGE = 100;
const STATUSES: PackageStatus[] = ['downgraded', 'upgraded', 'added', 'removed', 'changed'];
const LABEL: Record<PackageStatus, string> = { downgraded: 'Downgraded', upgraded: 'Upgraded', added: 'Added', removed: 'Removed', changed: 'Changed' };

// The versions of one side. `parts` marks what differs from the other one.
function versions(list: readonly string[], change: PackageChange, side: 'before' | 'after') {
  if (!list.length) return <span className="muted">not installed</span>;
  if (list.length > 1) return <>{list.map((v) => <code key={v} className="version-item">{v}</code>)}</>;
  return shown(list[0], change.inline?.[side], side === 'before' ? 'del' : 'add');
}

// `notices` say which package databases could not be read: a side with none gives
// an empty list, and every package of the other would look added or removed.
export function TagPackages({ diff, notices }: { diff: PackageDiff; notices: readonly string[] }) {
  const [status, setStatus] = useState<PackageStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(PAGE);

  const counts = useMemo(() => {
    const out: Partial<Record<PackageStatus, number>> = {};
    for (const c of diff.changes) out[c.status] = (out[c.status] ?? 0) + 1;
    return out;
  }, [diff]);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return diff.changes.filter((c) => (status === 'all' || c.status === status) && (!needle || c.name.toLowerCase().includes(needle)));
  }, [diff, status, query]);
  const page = rows.slice(0, visible);
  const [sizeBefore, sizeAfter] = diff.size;

  return (
    <section aria-label="Packages">
      <div className="toolbar">
        <h2 className="section-title">Packages</h2>
        <span className="muted">
          {diff.changes.length.toLocaleString()} {diff.changes.length === 1 ? 'differs' : 'differ'}, {diff.same.toLocaleString()} {diff.same === 1 ? 'is' : 'are'} the same
          {sizeBefore + sizeAfter > 0 && (
            <span title="Added up from the installed size each package reports; language packages report none"> · {formatSize(sizeBefore)} to {formatSize(sizeAfter)} installed</span>
          )}
        </span>
        {diff.changes.length > 0 && (
          <div className="input-wrap">
            <SearchIcon size={16} />
            <input
              className="input" type="search" placeholder="Find a package" aria-label="Find a package" value={query}
              onChange={(e) => { setQuery(e.target.value); setVisible(PAGE); }}
            />
          </div>
        )}
      </div>
      {diff.changes.length > 0 && STATUSES.filter((s) => counts[s]).length > 1 && (
        <div className="chips" role="group" aria-label="Kind of change">
          <button className="chip" aria-pressed={status === 'all'} onClick={() => { setStatus('all'); setVisible(PAGE); }}>All <span className="count">{diff.changes.length.toLocaleString()}</span></button>
          {STATUSES.filter((s) => counts[s]).map((s) => (
            <button key={s} className="chip" aria-pressed={status === s} onClick={() => { setStatus(s); setVisible(PAGE); }}>{LABEL[s]} <span className="count">{counts[s]!.toLocaleString()}</span></button>
          ))}
        </div>
      )}
      {[...new Set(notices)].map((notice) => <p key={notice} className="muted list-note">{notice} Its packages are missing from this comparison.</p>)}
      <div className="box">
        {diff.changes.length === 0 ? (
          <p className="empty">
            {diff.total[0] + diff.total[1] === 0
              ? 'Neither image has a package database cargopeek reads, so there is nothing to compare.'
              : 'The two images have the same packages at the same versions.'}
          </p>
        ) : rows.length === 0 ? (
          <p className="empty">No package matches.</p>
        ) : (
          <>
            <div className="scroll">
              <table className="pkg-table">
                <thead><tr><th>Package</th><th>Type</th><th>Before</th><th>After</th><th /></tr></thead>
                <tbody>
                  {page.map((c) => (
                    <tr key={c.key}>
                      <td>
                        <span className="pkg-name">{c.name}</span>
                        {c.arch && <span className="pkg-sub">{c.arch}</span>}
                      </td>
                      <td><span className="label">{KIND_LABEL[c.kind]}</span></td>
                      <td className="value-cell">{versions(c.before, c, 'before')}</td>
                      <td className="value-cell">{versions(c.after, c, 'after')}</td>
                      <td><span className={`change ${c.status}`}>{c.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {page.length < rows.length && (
              <div className="list-foot">
                <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, rows.length - page.length)} more</button>
                <span>{page.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
