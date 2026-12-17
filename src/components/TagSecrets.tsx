// The credentials of two tags: which ones the new image carries that the old one did not,
// which ones it left behind and which stay. The environment and the build history are
// read at once; the files need every layer, so they join the list when those are read.
// Only masked samples are shown, as in the Secrets tab: nothing here holds a value.
import { KeyIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { Step } from '../lib/image';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import type { Finding } from '../lib/secrets';
import { countSecrets } from '../lib/secretdiff';
import type { SecretChange, SecretStatus } from '../lib/secretdiff';
import { SEVERITY_LABEL, StepRef } from './SecretsTab';

const PAGE = 100;
const STATUSES: SecretStatus[] = ['new', 'gone', 'same'];
const LABEL: Record<SecretStatus, string> = { new: 'New', gone: 'Gone', same: 'Unchanged' };
const MEANING: Record<SecretStatus, string> = {
  new: 'The new image carries it and the old one did not',
  gone: 'The old image carried it and the new one does not',
  same: 'Both images carry it, in the same place',
};

interface Props {
  from: ImageRef;
  to: ImageRef;
  steps: [readonly Step[], readonly Step[]];
  // What differs. Only the environment and the build history are in it until `partial`
  // is false.
  changes: readonly SecretChange[];
  partial: boolean;
}

export function TagSecrets({ from, to, steps, changes, partial }: Props) {
  const [status, setStatus] = useState<SecretStatus | 'differ'>('differ');
  const [text, setText] = useState('');
  const [visible, setVisible] = useState(PAGE);
  const counts = useMemo(() => countSecrets(changes), [changes]);
  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return changes.filter((c) => (status === 'differ' ? c.status !== 'same' : c.status === status) && (!needle || searchable(c.finding).includes(needle)));
  }, [changes, status, text]);
  const page = rows.slice(0, visible);
  const differ = counts.new + counts.gone;
  const stepOf = (change: SecretChange): Step | undefined => {
    const side = change.status === 'gone' ? 0 : 1;
    const number = change.finding.step;
    return number === null ? undefined : steps[side][number - 1];
  };

  return (
    <section aria-label="Secrets">
      <div className="notes">
        <p className="muted">
          Credentials found in the environment, in the commands that built each image and in its files, as in the Secrets tab of one image. Values are masked and nothing leaves your browser.
          A secret that was in {formatRef(from)} and is not in {formatRef(to)} may still be readable in a layer the two images share.
        </p>
      </div>
      {changes.length > 0 && (
        <>
          <div className="toolbar">
            <div className="input-wrap">
              <SearchIcon size={16} />
              <input
                className="input" type="search" placeholder="Filter by name, path or rule" aria-label="Filter secrets" value={text}
                onChange={(e) => { setText(e.target.value); setVisible(PAGE); }}
              />
            </div>
          </div>
          <div className="chips" role="group" aria-label="Kind of change">
            <button className="chip" aria-pressed={status === 'differ'} onClick={() => { setStatus('differ'); setVisible(PAGE); }}>
              Differences <span className="count">{differ.toLocaleString()}</span>
            </button>
            {STATUSES.filter((id) => counts[id] > 0).map((id) => (
              <button key={id} className="chip" title={MEANING[id]} aria-pressed={status === id} onClick={() => { setStatus(id); setVisible(PAGE); }}>
                {LABEL[id]} <span className="count">{counts[id].toLocaleString()}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="box">
        <div className="box-head">
          <KeyIcon size={16} />
          <h2>
            {changes.length === 0
              ? partial ? 'Nothing found yet' : 'No secrets found in either image'
              : `${counts.new.toLocaleString()} new, ${counts.gone.toLocaleString()} gone, ${counts.same.toLocaleString()} unchanged`}
          </h2>
          {partial && <span className="muted"><span className="spinner" /> environment and build history, files still to read</span>}
        </div>
        {changes.length === 0 && !partial && (
          <p className="empty">cargopeek found nothing it recognises in either image. That is not proof there are no secrets: it knows the patterns listed in the documentation, no more.</p>
        )}
        {changes.length === 0 && partial && <p className="empty">The environment and the build history of both images are clean. The files are next.</p>}
        {changes.length > 0 && rows.length === 0 && (
          <p className="empty">{text.trim() ? 'No finding matches.' : status === 'differ' ? 'The two images carry the same secrets.' : 'None in this group.'}</p>
        )}
        {rows.length > 0 && (
          <ul className="vuln-list">
            {page.map((change) => <li key={change.key}><Row change={change} step={stepOf(change)} /></li>)}
          </ul>
        )}
        {rows.length > page.length && (
          <div className="list-foot">
            <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, rows.length - page.length)} more</button>
            <span>Showing {page.length.toLocaleString()} of {rows.length.toLocaleString()}</span>
          </div>
        )}
      </div>
    </section>
  );
}

const searchable = (f: Finding): string => [f.title, f.name, f.path, f.snippet, f.rule].filter(Boolean).join(' ').toLowerCase();

function Row({ change, step }: { change: SecretChange; step: Step | undefined }) {
  const f = change.finding;
  return (
    <div className="vuln-row">
      <div className="vuln-main">
        <div className="vuln-head">
          <span className={`change ${change.status}`} title={MEANING[change.status]}>{LABEL[change.status].toLowerCase()}</span>
          <span className={`label sev sev-${f.severity}`}>{SEVERITY_LABEL[f.severity]}</span>
          <span className="vuln-title">{f.title}</span>
          {f.sample && <span className="label" title="The path looks like a test, an example or documentation, so the severity is lowered.">Test or example</span>}
        </div>
        <div className="where">
          {f.source === 'env' && (
            <>
              <span className="where-place">
                <span className="muted">Variable</span>
                <code className="where-name" title={f.name ?? undefined}>{f.name}</code>
              </span>
              <span className="where-step">
                {step ? <><span className="where-verb">set in</span><StepRef step={step} bare /></> : <span className="muted">set by the base image</span>}
              </span>
            </>
          )}
          {f.source === 'history' && step && (
            <>
              <span className="where-place"><span className="muted">Build step</span></span>
              <span className="where-step"><span className="where-verb">run in</span><StepRef step={step} /></span>
            </>
          )}
          {f.source === 'file' && (
            <span className="where-place">
              <code className="where-name" title={`/${f.path}`}>/{f.path}</code>
              {f.line > 0 && <span className="muted where-version">line {f.line.toLocaleString()}</span>}
            </span>
          )}
        </div>
        {f.snippet && <code className="secret-snippet">{f.snippet}</code>}
      </div>
    </div>
  );
}
