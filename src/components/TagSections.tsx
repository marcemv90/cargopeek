// The parts of the tag comparison that need no layer: what to check, the two
// images side by side, how they start and their environment.
import { AlertIcon, CheckCircleIcon, InfoIcon, KeyIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Segment } from '../lib/diff';
import { formatSize, platformName } from '../lib/image';
import type { LoadedImage } from '../lib/load';
import { formatRef, shortRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import type { ConfigChange, EnvDiff, Hint } from '../lib/tagdiff';
import { envRows } from '../lib/tagdiff';
import type { CompareTab } from '../lib/viewurl';
import { ValueDiff } from './DiffTable';
import { CONCEALED, RevealButton } from './ui/RevealButton';

const SECTION_LABEL: Record<Hint['section'], string> = { config: 'Start-up', env: 'Environment', files: 'Files', packages: 'Packages' };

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
            <tr><th /><th className="mono" title={formatRef(from)}>{shortRef(from)}</th><th className="mono" title={formatRef(to)}>{shortRef(to)}</th></tr>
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

// A value in a cell. `parts` marks what differs from the other side: `kind` says
// whether that part was removed (before) or added (after).
export const shown = (value: string | null, parts?: readonly Segment[], kind?: 'del' | 'add') => {
  if (value === null) return <span className="muted">not set</span>;
  if (value === '') return <span className="muted">(empty)</span>;
  if (!parts || !kind) return <code>{value}</code>;
  const title = kind === 'del' ? 'Removed: not in the new value' : 'Added: not in the old value';
  return (
    <code>
      {parts.map((part, i) => (part.changed ? <span key={i} className={`word is-${kind}`} title={title}>{part.text}</span> : part.text))}
    </code>
  );
};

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

// A variable the name says is a secret starts hidden, as in the Environment tab.
function EnvRow({ row }: { row: ReturnType<typeof envRows>[number] }) {
  const [revealed, setRevealed] = useState(false);
  const hidden = row.secret && !revealed;
  const value = (text: string | null, inline: Parameters<typeof shown>[1], mark: 'del' | 'add') =>
    (hidden && text ? <code>{CONCEALED}</code> : shown(text, inline, mark));
  return (
    <tr>
      <th scope="row" className="row-head">
        <span className="env-names"><code>{row.name}</code></span>
        {row.secret && <span className="label label-attention"><KeyIcon size={12} /> possible secret</span>}
        {row.secret && <RevealButton shown={!hidden} name={row.name} onToggle={() => setRevealed(!revealed)} />}
      </th>
      <td className="value-cell">{value(row.before, row.inline?.before, 'del')}</td>
      <td className="value-cell">{value(row.after, row.inline?.after, 'add')}</td>
      <td><span className={`change ${row.status}`}>{row.status}</span></td>
    </tr>
  );
}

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
              {rows.map((row) => <EnvRow key={row.key} row={row} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export interface SummaryItem<T extends string = CompareTab> {
  tab: T;
  label: string;
  icon: ReactNode;
  // The headline of the section: how much differs, or what it is waiting for.
  text: string;
  detail?: string;
  tone: 'neutral' | 'danger' | 'success' | 'attention';
  pending?: boolean;
}

// One card for each tab, with how much of it differs (or, on the page of one image, what it
// holds). A card opens its tab.
export function Summary<T extends string = CompareTab>({ items, onOpen, label = 'Differences by section' }: { items: readonly SummaryItem<T>[]; onOpen: (tab: T) => void; label?: string }) {
  return (
    <section aria-label={label}>
      <ul className="summary-list">
        {items.map((item) => (
          <li key={item.label}>
            <button type="button" className={`summary-card is-${item.tone}`} onClick={() => onOpen(item.tab)}>
              <span className="summary-label">{item.icon}{item.label}</span>
              <span className="summary-text">{item.pending && <span className="spinner" />}{item.text}</span>
              {item.detail && <span className="summary-detail muted">{item.detail}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
