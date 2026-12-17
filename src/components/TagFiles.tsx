// The files of the two tags that decide how the container starts and what it is
// told: the entrypoint and the scripts it runs, and the configuration. Everything
// else (binaries, libraries, package data) is counted and can be listed.
import { FileIcon, FileSymlinkFileIcon, SearchIcon, XIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { formatDelta } from '../lib/compare';
import { formatMode } from '../lib/fs';
import { formatSize } from '../lib/image';
import type { FileDelta, ImageFiles } from '../lib/imagediff';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { Pair } from '../lib/pair';
import type { ImageRef } from '../lib/ref';
import { CATEGORIES, CATEGORY_LABEL, diffNames, envReferences } from '../lib/relevance';
import type { Category } from '../lib/relevance';
import { FileDiff } from './FileDiff';
import { LayersGate } from './LayersGate';
import { Modal } from './ui/Modal';

interface Props {
  from: ImageRef;
  to: ImageRef;
  ownersA: OwnerStep[];
  ownersB: OwnerStep[];
  pair: Pair;
  store: LayerStore | null;
  states: readonly LayerState[];
  // Null until every layer is read.
  files: ImageFiles | null;
  // The path whose diff is open. The page owns it so that a hint can open one.
  open: string | null;
  onOpen: (path: string | null) => void;
}

export function TagFiles({ from, to, ownersA, ownersB, pair, store, states, files, open, onOpen }: Props) {
  const list = () => (files ? <FilesList from={from} to={to} ownersA={ownersA} ownersB={ownersB} files={files} open={open} onOpen={onOpen} /> : null);
  return (
    <section aria-label="Files">
      <LayersGate owners={pair.steps} store={store} states={states} active purpose="Comparing the files of two tags" partial={(status) => status}>
        {list}
      </LayersGate>
    </section>
  );
}

const ASPECT = { content: 'content', mode: 'permissions', owner: 'owner', type: 'type', target: 'link target' } as const;

function describe(file: FileDelta): string {
  const subject = file.after ?? file.before;
  if (!subject) return '';
  if (file.status !== 'modified') return subject.type === 'symlink' ? `link to ${subject.link ?? ''}` : formatSize(subject.size);
  return file.aspects
    .map((aspect) => {
      if (!file.before || !file.after) return ASPECT[aspect];
      if (aspect === 'content' && file.before.size !== file.after.size) return `content, ${formatDelta(file.after.size - file.before.size)}`;
      if (aspect === 'mode') return `permissions ${formatMode(file.before.type, file.before.mode)} to ${formatMode(file.after.type, file.after.mode)}`;
      if (aspect === 'target') return `link to ${file.after.link ?? ''}`;
      return ASPECT[aspect];
    })
    .join('; ');
}

interface ListProps {
  from: ImageRef;
  to: ImageRef;
  ownersA: OwnerStep[];
  ownersB: OwnerStep[];
  files: ImageFiles;
  open: string | null;
  onOpen: (path: string | null) => void;
}

function FilesList({ from, to, ownersA, ownersB, files, open, onOpen }: ListProps) {
  const { diff } = files;
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [query, setQuery] = useState('');
  const [others, setOthers] = useState(false);

  const count = (id: Category | 'all') => (id === 'all' ? diff.files.length : diff.files.filter((f) => f.category === id).length);
  const source = others ? diff.other.items : diff.files;
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return source.filter((f) => (others || category === 'all' || f.category === category) && (!needle || f.path.toLowerCase().includes(needle)));
  }, [source, others, category, query]);
  const opened = open === null ? null : [...diff.files, ...diff.other.items].find((f) => f.path === open) ?? null;

  return (
    <div>
      <div className="toolbar">
        <h2 className="section-title">Scripts and configuration</h2>
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input className="input" type="search" placeholder="Find in files" aria-label="Find in files" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      {!others && (
        <div className="chips" role="group" aria-label="Kind of file">
          <button className="chip" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>All <span className="count">{count('all').toLocaleString()}</span></button>
          {CATEGORIES.map((id) => (
            <button key={id} className="chip" aria-pressed={category === id} onClick={() => setCategory(id)}>{CATEGORY_LABEL[id]} <span className="count">{count(id).toLocaleString()}</span></button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <div className="box"><p className="empty">{source.length ? 'Nothing matches.' : 'No script or configuration file differs between the two images.'}</p></div>
      ) : (
        <div className="box">
          <div className="scroll">
            <table>
              <thead><tr><th>Change</th><th>Path</th>{!others && <th>Kind</th>}<th className="detail">What changed</th></tr></thead>
              <tbody>
                {rows.map((file) => (
                  <tr key={file.path}>
                    <td><span className={`change ${file.status}`}>{file.status}</span></td>
                    <td>
                      <span className="file-name">
                        {(file.after ?? file.before)?.type === 'symlink' ? <FileSymlinkFileIcon /> : <FileIcon />}
                        <button className="mono" onClick={() => onOpen(file.path)}>{`/${file.path}`}</button>
                      </span>
                    </td>
                    {!others && <td>{file.category && <span className={`label kind-${file.category}`}>{CATEGORY_LABEL[file.category]}</span>}</td>}
                    <td className="detail muted" title={describe(file)}>{describe(file)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {diff.unverified > 0 && (
        <p className="muted list-note files-note">{diff.unverified.toLocaleString()} {diff.unverified === 1 ? 'file that matters has' : 'files that matter have'} the same size on both sides and could not be told apart, because they were not read for their content.</p>
      )}
      {diff.other.total > 0 && (
        <p className="muted list-note files-note">
          {diff.other.total.toLocaleString()} other {diff.other.total === 1 ? 'file differs' : 'files differ'} (libraries, binaries, package data and the like), left out.{' '}
          <button className="btn-link" onClick={() => setOthers(!others)}>{others ? 'Back to scripts and configuration' : 'List them'}</button>
          {others && diff.other.total > diff.other.items.length && ` Showing ${diff.other.items.length.toLocaleString()} of them.`}
        </p>
      )}
      {opened && <FileDialog key={opened.path} file={opened} from={from} to={to} ownersA={ownersA} ownersB={ownersB} files={files} onClose={() => onOpen(null)} />}
    </div>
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
