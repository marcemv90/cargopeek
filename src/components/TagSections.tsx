// The parts of the tag comparison that need no layer: what to check, the two
// images side by side, how they start and their environment.
import { AlertIcon, ArrowRightIcon, CheckCircleIcon, InfoIcon, KeyIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { formatSize, platformName } from '../lib/image';
import type { LoadedImage } from '../lib/load';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import type { ConfigChange, EnvDiff, Hint } from '../lib/tagdiff';
import { envRows } from '../lib/tagdiff';
import { ValueDiff } from './DiffTable';

const SECTION_LABEL: Record<Hint['section'], string> = { config: 'Start-up', env: 'Environment', files: 'Files' };

// `onOpenFile` opens the diff of the file a hint is about.
export function Hints({ hints, pending, onOpenFile }: { hints: readonly Hint[]; pending: boolean; onOpenFile?: (path: string) => void }) {
  const warnings = hints.filter((h) => h.severity === 'warning');
  return (
    <section className="box" aria-label="What to check">
      <div className="box-head">
        <AlertIcon size={16} />
        <h2>What to check before you move to the new tag</h2>
        {warnings.length > 0 && <span className="label label-attention">{warnings.length} to check</span>}
        {pending && <span className="muted"><span className="spinner" /> Files are still being read</span>}
      </div>
      {hints.length === 0 ? (
        <p className="empty">
          <CheckCircleIcon size={16} className="text-success" /> Nothing stands out in how the image starts, in its environment or in its scripts.
          {pending ? ' The files are still being read.' : ''}
        </p>
      ) : (
        <ul className="hint-list">
          {hints.map((hint, i) => (
            <li key={i} className={`hint is-${hint.severity}`}>
              {hint.severity === 'warning' ? <AlertIcon size={16} className="text-attention" /> : <InfoIcon size={16} className="muted" />}
              <div>
                <p className="hint-title">{hint.title} <span className="label">{SECTION_LABEL[hint.section]}</span></p>
                {hint.detail && <p className="muted hint-detail">{hint.detail}</p>}
                {hint.diff && <div className="hint-diff"><ValueDiff before={hint.diff.before} after={hint.diff.after} /></div>}
                {hint.path !== undefined && onOpenFile && (
                  <p className="hint-action"><button className="btn btn-sm" onClick={() => onOpenFile(hint.path!)}>View changes</button></p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const when = (created: string | undefined): string => {
  const date = created ? new Date(created) : null;
  return date && date.getFullYear() >= 1980 ? date.toLocaleDateString() : '-';
};

export function Overview({ from, to, a, b, shared }: { from: ImageRef; to: ImageRef; a: LoadedImage; b: LoadedImage; shared: number }) {
  const size = (image: LoadedImage) => formatSize(image.layers.reduce((sum, l) => sum + l.size, 0));
  const rows: [string, string, string][] = [
    ['Digest', a.digest?.slice(7, 19) ?? '-', b.digest?.slice(7, 19) ?? '-'],
    ['Platform', `${a.config.os}/${a.config.architecture}`, `${b.config.os}/${b.config.architecture}`],
    ['Created', when(a.config.created), when(b.config.created)],
    ['Compressed size', size(a), size(b)],
    ['Layers', String(a.layers.length), String(b.layers.length)],
  ];
  return (
    <section className="box" aria-label="The two images">
      <div className="scroll">
        <table>
          <thead>
            <tr><th /><th className="mono">{formatRef(from)}</th><th className="mono">{formatRef(to)}</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, x, y]) => (
              <tr key={label}><th scope="row" className="row-head">{label}</th><td className={label === 'Digest' ? 'mono' : ''}>{x}</td><td className={label === 'Digest' ? 'mono' : ''}>{y}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="list-foot">
        <span>{shared.toLocaleString()} of {a.layers.length} layers are in both images{a.platform && b.platform && platformName(a.platform.platform) !== platformName(b.platform.platform) ? ', but they are not the same platform' : ''}.</span>
      </div>
    </section>
  );
}

const shown = (value: string | null) => (value === null ? <span className="muted">not set</span> : <code>{value}</code>);

export function ConfigSection({ changes }: { changes: readonly ConfigChange[] }) {
  const [builds, setBuilds] = useState(false);
  const minor = changes.filter((c) => c.minor).length;
  const rows = changes.filter((c) => builds || !c.minor);
  return (
    <section className="box" aria-label="How the image starts">
      <div className="box-head">
        <h2>How the image starts</h2>
        <span className="muted">Entrypoint, command, user, ports, volumes, healthcheck and labels</span>
        {minor > 0 && (
          <label className="check">
            <input type="checkbox" checked={builds} onChange={(e) => setBuilds(e.target.checked)} />
            Show build labels ({minor})
          </label>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="empty">The two images start the same way.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead><tr><th>Setting</th><th>Before</th><th>After</th><th /></tr></thead>
            <tbody>
              {rows.map((change, i) => (
                <tr key={`${change.key}${change.label}${i}`}>
                  <th scope="row" className="row-head">{change.label}</th>
                  <td className="value-cell">{shown(change.before)}</td>
                  <td className="value-cell">{shown(change.after)}</td>
                  <td><span className={`change ${change.status}`}>{change.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const RENAME_NOTE = {
  file: (towards: boolean) => (towards ? 'now read from a file' : 'now the value itself'),
  value: () => 'same value, new name',
  name: () => 'probably renamed',
} as const;

export function EnvSection({ env, same }: { env: EnvDiff; same: number }) {
  const rows = useMemo(() => envRows(env), [env]);
  return (
    <section className="box" aria-label="Environment variables">
      <div className="box-head">
        <h2>Environment variables</h2>
        <span className="muted">{same.toLocaleString()} {same === 1 ? 'variable is' : 'variables are'} the same</span>
      </div>
      {rows.length === 0 ? (
        <p className="empty">The two images set the same variables to the same values.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead><tr><th>Variable</th><th>Before</th><th>After</th><th /></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="row-head">
                    <span className="env-names">
                      <code>{row.name}</code>
                      {row.renamedTo && <><ArrowRightIcon size={12} className="muted" /><code>{row.renamedTo}</code></>}
                    </span>
                    {row.secret && <span className="label label-attention"><KeyIcon size={12} /> possible secret</span>}
                  </th>
                  <td className="value-cell">{shown(row.before)}{row.list && row.list.removed.length > 0 && <ListNote kind="removed" entries={row.list.removed} />}</td>
                  <td className="value-cell">{shown(row.after)}{row.list && row.list.added.length > 0 && <ListNote kind="added" entries={row.list.added} />}</td>
                  <td>
                    <span className={`change ${row.status === 'renamed' ? 'modified' : row.status}`}>{row.status === 'renamed' ? 'renamed' : row.status}</span>
                    {row.reason && <span className="muted env-note">{RENAME_NOTE[row.reason](row.towardsFile)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ListNote({ kind, entries }: { kind: 'added' | 'removed'; entries: string[] }) {
  return <div className={`env-list is-${kind}`}>{entries.map((entry) => <code key={entry}>{kind === 'added' ? '+ ' : '- '}{entry}</code>)}</div>;
}
