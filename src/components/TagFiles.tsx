// The files that differ between two tags. The ones that decide how the container starts
// and what it is told (the entrypoint, the scripts it runs, the configuration) come first,
// and everything else (binaries, libraries, package data) follows, so the list is the whole
// difference, and a chip narrows it to one kind.
import { FileIcon, FileSymlinkFileIcon, SearchIcon, XIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { describeFile } from '../lib/imagediff';
import type { FileDelta, ImageFiles } from '../lib/imagediff';
import type { ImageRef } from '../lib/ref';
import { CATEGORIES, CATEGORY_LABEL, diffNames, envReferences } from '../lib/relevance';
import type { Category } from '../lib/relevance';
import type { DiffStatus } from '../lib/tagdiff';
import { FileDiff } from './FileDiff';
import { Modal } from './ui/Modal';

const PAGE = 200;
type Kind = Category | 'other' | 'all';
const STATUS_LABEL: Record<DiffStatus, string> = { added: 'Added', modified: 'Modified', deleted: 'Deleted' };
const STATUSES: DiffStatus[] = ['added', 'modified', 'deleted'];

interface Props {
  from: ImageRef;
  to: ImageRef;
  ownersA: OwnerStep[];
  ownersB: OwnerStep[];
  // Null until every layer is read; the page says why it is not there yet.
  files: ImageFiles | null;
  // The path whose diff is open. The page owns it so that a hint can open one.
  open: string | null;
  onOpen: (path: string | null) => void;
}

export function TagFiles({ from, to, ownersA, ownersB, files, open, onOpen }: Props) {
  if (!files) return <Waiting />;
  return <FilesList from={from} to={to} ownersA={ownersA} ownersB={ownersB} files={files} open={open} onOpen={onOpen} />;
}

// What a tab that needs every layer says until they are read. The page draws the progress
// card, the size warning and the retry button above the tabs.
export function Waiting({ what = 'files' }: { what?: string }) {
  return (
    <div className="box" aria-live="polite">
      <p className="empty"><span className="spinner" /> The {what} of both images show here once every layer is read.</p>
    </div>
  );
}

function FilesList({ from, to, ownersA, ownersB, files, open, onOpen }: Props & { files: ImageFiles }) {
  const { diff } = files;
  const [kind, setKind] = useState<Kind>('all');
  const [status, setStatus] = useState<DiffStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(PAGE);

  // The ones that matter first, then the rest.
  const everything = useMemo(() => [...diff.files, ...diff.other.items], [diff]);
  const inKind = (f: FileDelta, id: Kind) => id === 'all' || (id === 'other' ? f.category === null : f.category === id);
  const kindCount = (id: Kind) => (id === 'all' ? everything.length : id === 'other' ? diff.other.items.length : diff.files.filter((f) => f.category === id).length);
  const statusCount = (id: DiffStatus) => everything.filter((f) => inKind(f, kind) && f.status === id).length;
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return everything.filter((f) => inKind(f, kind) && (status === 'all' || f.status === status) && (!needle || f.path.toLowerCase().includes(needle)));
  }, [everything, kind, status, query]);
  const page = rows.slice(0, visible);
  const opened = open === null ? null : everything.find((f) => f.path === open) ?? null;
  const reset = () => setVisible(PAGE);

  return (
    <section aria-label="Files">
      <div className="toolbar">
        <h2 className="section-title">Files</h2>
        <span className="muted">{everything.length.toLocaleString()} {everything.length === 1 ? 'file differs' : 'files differ'}</span>
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input className="input" type="search" placeholder="Find in files" aria-label="Find in files" value={query} onChange={(e) => { setQuery(e.target.value); reset(); }} />
        </div>
      </div>
      <div className="chips" role="group" aria-label="Kind of file">
        <button className="chip" aria-pressed={kind === 'all'} onClick={() => { setKind('all'); reset(); }}>All <span className="count">{kindCount('all').toLocaleString()}</span></button>
        {CATEGORIES.map((id) => (
          <button key={id} className="chip" aria-pressed={kind === id} onClick={() => { setKind(id); reset(); }}>{CATEGORY_LABEL[id]} <span className="count">{kindCount(id).toLocaleString()}</span></button>
        ))}
        <button
          className="chip" aria-pressed={kind === 'other'} onClick={() => { setKind('other'); reset(); }}
          title="Libraries, binaries, package data and the like"
        >
          Other <span className="count">{kindCount('other').toLocaleString()}</span>
        </button>
      </div>
      {STATUSES.filter((id) => statusCount(id) > 0).length > 1 && (
        <div className="chips" role="group" aria-label="Kind of change">
          <button className="chip" aria-pressed={status === 'all'} onClick={() => { setStatus('all'); reset(); }}>Any change</button>
          {STATUSES.filter((id) => statusCount(id) > 0).map((id) => (
            <button key={id} className="chip" aria-pressed={status === id} onClick={() => { setStatus(id); reset(); }}>{STATUS_LABEL[id]} <span className="count">{statusCount(id).toLocaleString()}</span></button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <div className="box"><p className="empty">{everything.length ? 'Nothing matches.' : 'No file differs between the two images.'}</p></div>
      ) : (
        <div className="box">
          <div className="scroll">
            <table>
              <thead><tr><th>Change</th><th>Path</th><th>Kind</th><th className="detail">What changed</th></tr></thead>
              <tbody>
                {page.map((file) => (
                  <tr key={file.path}>
                    <td><span className={`change ${file.status}`}>{file.status}</span></td>
                    <td>
                      <span className="file-name">
                        {(file.after ?? file.before)?.type === 'symlink' ? <FileSymlinkFileIcon /> : <FileIcon />}
                        <button className="mono" onClick={() => onOpen(file.path)}>{`/${file.path}`}</button>
                      </span>
                    </td>
                    <td>{file.category ? <span className={`label kind-${file.category}`}>{CATEGORY_LABEL[file.category]}</span> : <span className="muted">Other</span>}</td>
                    <td className="detail muted" title={describeFile(file)}>{describeFile(file)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > page.length && (
            <div className="list-foot">
              <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, rows.length - page.length).toLocaleString()} more</button>
              <span>Showing {page.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
            </div>
          )}
        </div>
      )}
      {diff.unverified > 0 && (
        <p className="muted list-note files-note">{diff.unverified.toLocaleString()} {diff.unverified === 1 ? 'file that matters has' : 'files that matter have'} the same size on both sides and could not be told apart, because they were not read for their content.</p>
      )}
      {opened && <FileDialog key={opened.path} file={opened} from={from} to={to} ownersA={ownersA} ownersB={ownersB} files={files} onClose={() => onOpen(null)} />}
    </section>
  );
}

function FileDialog({ file, from, to, ownersA, ownersB, files, onClose }: { file: FileDelta; from: ImageRef; to: ImageRef; ownersA: OwnerStep[]; ownersB: OwnerStep[]; files: ImageFiles; onClose: () => void }) {
  return (
    <Modal label={`Changes to /${file.path}`} onClose={onClose}>
      {(close) => (
        <>
          <header>
            <span className={`change ${file.status}`}>{file.status}</span>
            <strong>/{file.path}</strong>
            <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close" onClick={close}><XIcon /></button>
          </header>
          <div className="dialog-body">
            <p className="muted file-diff-note">{from.tag ?? from.repo} to {to.tag ?? to.repo}</p>
            <FileDiff
              image={from}
              owners={ownersA}
              accounts={files.accounts[0]}
              afterImage={to}
              afterOwners={ownersB}
              afterAccounts={files.accounts[1]}
              path={file.path}
              before={file.before}
              after={file.after}
              annotate={(before, after) => <References before={before} after={after} />}
            />
          </div>
        </>
      )}
    </Modal>
  );
}

// The variables the file mentions that it did not, or no longer mentions.
function References({ before, after }: { before: string; after: string }) {
  const { added, removed } = useMemo(() => diffNames(envReferences(before), envReferences(after)), [before, after]);
  if (!added.length && !removed.length) return null;
  return (
    <dl className="meta env-refs">
      <div className="meta-row">
        <dt>Variables</dt>
        <dd>
          {added.length > 0 && <span>now mentions {added.map((name) => <code key={name} className="text-success">{name}</code>)} </span>}
          {removed.length > 0 && <span>no longer mentions {removed.map((name) => <code key={name} className="text-danger">{name}</code>)}</span>}
        </dd>
      </div>
    </dl>
  );
}
