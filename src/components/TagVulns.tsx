// The vulnerabilities of two tags: which ones the new image brings, which ones it no longer
// has and which stay. The scan is the same as the image page's, run on both images, and
// asks OSV.dev only about package names and versions.
import { AlertIcon, ShieldCheckIcon, ShieldXIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { PairScan } from '../hooks/useVulnScan';
import { formatRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { countChanges } from '../lib/vulndiff';
import type { VulnChange, VulnStatus } from '../lib/vulndiff';
import { recordLink, remediationLink } from '../links';
import { ScanStatus } from './ScanStatus';
import { External } from './VulnerabilitiesTab';
import { plural } from '../lib/plural';
import { isTomcatComponent, TOMCAT_LIST_NOTE } from '../lib/tomcatsec';
import { describeRating } from '../lib/severity';
import { SeverityLabel } from './ui/SeverityLabel';

const PAGE = 100;
const STATUSES: VulnStatus[] = ['new', 'fixed', 'unchanged'];
const LABEL: Record<VulnStatus, string> = { new: 'New', fixed: 'Fixed', unchanged: 'Unchanged' };
const MEANING: Record<VulnStatus, string> = {
  new: 'The new image has it and the old one did not',
  fixed: 'The old image had it and the new one does not',
  unchanged: 'Both images have it, in the same package',
};


interface Props {
  scan: PairScan;
  // What differs, once the scan is done.
  changes: readonly VulnChange[] | null;
  onScan: () => void;
  canStart: boolean;
  from: ImageRef;
  to: ImageRef;
}

export function TagVulns({ scan, changes, onScan, canStart, from, to }: Props) {
  if (scan.status !== 'done') return <ScanStatus scan={scan} onScan={onScan} canStart={canStart} subject="tags" />;
  if (!changes) return null;
  const [before, after] = scan.results;
  const [invA, invB] = scan.inventories;
  const notes = [...new Set([...invA.skipped, ...invB.skipped])];
  const unreadable = before.unreadable + after.unreadable;
  const unavailable = [...new Set([...before.unavailable, ...after.unavailable])];
  const listed = unavailable.length === 0 && [...invA.components, ...invB.components].some(isTomcatComponent);
  return (
    <Changes
      changes={changes}
      checked={[before.checked, after.checked]}
      notes={notes}
      unreadable={unreadable}
      unavailable={unavailable}
      listed={listed}
      from={from}
      to={to}
    />
  );
}

function Changes({ changes, checked, notes, unreadable, unavailable, listed, from, to }: {
  changes: readonly VulnChange[];
  checked: [number, number];
  notes: readonly string[];
  unreadable: number;
  unavailable: readonly string[];
  listed: boolean;
  from: ImageRef;
  to: ImageRef;
}) {
  const [status, setStatus] = useState<VulnStatus | 'differ'>('differ');
  const [text, setText] = useState('');
  const [visible, setVisible] = useState(PAGE);
  const counts = useMemo(() => countChanges(changes), [changes]);
  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return changes.filter((c) => (status === 'differ' ? c.status !== 'unchanged' : c.status === status) && (!needle || searchable(c).includes(needle)));
  }, [changes, status, text]);
  const page = rows.slice(0, visible);
  const differ = counts.new + counts.fixed;
  // Without a single rating there is no column of "unrated".
  const rated = useMemo(() => changes.some((c) => (c.after ?? c.before)?.rating), [changes]);

  return (
    <section aria-label="Vulnerabilities">
      <div className="notes">
        <p className="muted">
          Checked {plural(checked[0], 'component', 'components')} of {formatRef(from)} and {plural(checked[1], 'component', 'components')} of {formatRef(to)} against OSV.dev,
          system packages and application libraries alike.
        </p>
        {listed && <p className="muted">{TOMCAT_LIST_NOTE}</p>}
        {notes.map((note) => <p key={note} className="note"><AlertIcon size={16} /> {note}</p>)}
        {unreadable > 0 && <p className="note"><AlertIcon size={16} /> {plural(unreadable, 'record', 'records')} could not be read, so some vulnerabilities may be missing.</p>}
        {unavailable.map((label) => <p key={label} className="note"><AlertIcon size={16} /> Could not read {label}, so the newest vulnerabilities of that software may be missing.</p>)}
      </div>
      {changes.length > 0 && (
        <>
          <div className="toolbar">
            <div className="input-wrap">
              <SearchIcon size={16} />
              <input
                className="input" type="search" placeholder="Filter by CVE, package or title" aria-label="Filter vulnerabilities" value={text}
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
          {counts.new > 0 ? <ShieldXIcon size={16} /> : checked[0] + checked[1] > 0 ? <ShieldCheckIcon size={16} /> : <AlertIcon size={16} />}
          <h2>
            {changes.length === 0
              ? checked[0] + checked[1] > 0 ? 'No known vulnerabilities in either image' : 'Nothing to check'
              : `${counts.new.toLocaleString()} new, ${counts.fixed.toLocaleString()} fixed, ${counts.unchanged.toLocaleString()} unchanged`}
          </h2>
        </div>
        {changes.length === 0 && checked[0] + checked[1] === 0 && <p className="empty">This says nothing about the images: no package database cargopeek supports was found.</p>}
        {changes.length === 0 && checked[0] + checked[1] > 0 && <p className="empty">OSV.dev has no advisories for the packages cargopeek could read.</p>}
        {changes.length > 0 && rows.length === 0 && (
          <p className="empty">{text.trim() ? 'No vulnerabilities match.' : status === 'differ' ? 'The two images have the same known vulnerabilities.' : 'None in this group.'}</p>
        )}
        {rows.length > 0 && (
          <ul className="vuln-list">
            {page.map((change) => <li key={change.key}><Row change={change} rated={rated} /></li>)}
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

const searchable = (c: VulnChange): string => {
  const f = (c.after ?? c.before)!;
  return [...f.ids, f.title, f.component.name, ...f.component.packages].join(' ').toLowerCase();
};

function Row({ change, rated }: { change: VulnChange; rated: boolean }) {
  const finding = (change.after ?? change.before)!;
  const { component, fixedIn } = finding;
  const [x, y] = [change.before?.component.version, change.after?.component.version];
  return (
    <div className="vuln-row">
      <div className="vuln-main">
        <div className="vuln-head">
          <span className={`change ${change.status}`} title={MEANING[change.status]}>{LABEL[change.status].toLowerCase()}</span>
          {rated && <SeverityLabel level={finding.rating?.level ?? null} title={describeRating(finding.rating)} />}
          <span className="vuln-id">{finding.id}</span>
          {finding.title && <span className="vuln-title">{finding.title}</span>}
        </div>
        <div className="where">
          <span className="where-place">
            <code className="where-name" title={component.name}>{component.name}</code>
            {x !== undefined && y !== undefined && x !== y
              ? <><code className="muted where-version">{x}</code><span className="muted where-version" aria-label="to">to</span><code className="where-version">{y}</code></>
              : <code className="muted where-version">{y ?? x}</code>}
          </span>
        </div>
      </div>
      <div className="vuln-side">
        {change.status !== 'fixed' && (fixedIn !== null
          ? <span className="label label-success" title={`Fixed in ${fixedIn}. Installed: ${component.version}`}>Upgrade to <code>{fixedIn}</code></span>
          : <span className="label label-attention" title="No release that fixes it is known">No fix available</span>)}
        <span className="vuln-links">
          <External href={recordLink(finding)}>{finding.cve ? 'CVE record' : 'Advisory'}</External>
          <External href={remediationLink(finding)}>How to fix</External>
        </span>
      </div>
    </div>
  );
}
