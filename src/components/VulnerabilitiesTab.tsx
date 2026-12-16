// "Vulnerabilities" tab: the packages of the image checked against OSV.dev.
// Reading the layers is shared with the other tabs through the layer store.
import { AlertIcon, LinkExternalIcon, SearchIcon, ShieldCheckIcon, ShieldXIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import type { VulnScan } from '../hooks/useVulnScan';
import type { Finding } from '../lib/findings';
import { formatSize } from '../lib/image';
import type { LayerState } from '../lib/layer-store';
import { recordLink, remediationLink } from '../links';
import { LoadProgress } from './LoadProgress';
import { ProgressBar } from './ui/ProgressBar';

const PAGE = 100;

interface Props {
  owners: OwnerStep[];
  states: readonly LayerState[];
  scan: VulnScan;
  onScan: () => void;
}

export function VulnerabilitiesTab({ owners, states, scan, onScan }: Props) {
  switch (scan.status) {
    case 'idle': {
      const remaining = owners.reduce((sum, s, i) => sum + (states[i]?.status === 'ready' ? 0 : s.layer.size), 0);
      return (
        <div className="box">
          <div className="box-body">
            <p><strong>Check this image for known vulnerabilities.</strong></p>
            <p className="muted">
              cargopeek reads every layer in your browser to list the installed packages: system packages of Debian, Ubuntu and Alpine images,
              and Python and npm packages.{remaining > 0 ? ` That downloads ${formatSize(remaining)} of layers.` : ''}
            </p>
            <p className="muted">
              Then it asks OSV.dev (api.osv.dev) about them. Only package names and versions are sent, never files or the image name.
            </p>
            <div className="step-actions">
              <button className="btn btn-primary" onClick={onScan} disabled={!owners.length}>Scan for vulnerabilities</button>
            </div>
          </div>
        </div>
      );
    }
    case 'reading':
      return <LoadProgress owners={owners} states={states} />;
    case 'layer-error':
      return (
        <div className="error-box">
          <p>{scan.message}</p>
          <button className="btn" onClick={onScan}>Retry</button>
        </div>
      );
    case 'checking': {
      const { progress } = scan;
      const percent = progress.phase === 'details' && progress.total ? (progress.done / progress.total) * 100 : 0;
      return (
        <div className="box" aria-live="polite">
          <div className="box-body">
            <p><span className="spinner" /> {progress.phase === 'matching'
              ? 'Looking up the packages in OSV.dev...'
              : `Reading vulnerability records: ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`}</p>
            <ProgressBar size="lg" active percent={percent} label="Reading vulnerability records" />
          </div>
        </div>
      );
    }
    case 'error':
      return (
        <div className="error-box">
          <p>{scan.message}</p>
          <button className="btn" onClick={onScan}>Retry</button>
        </div>
      );
    case 'done':
      return <Results owners={owners} scan={scan} />;
  }
}

function Results({ owners, scan }: { owners: OwnerStep[]; scan: Extract<VulnScan, { status: 'done' }> }) {
  const { inventory, result } = scan;
  const [text, setText] = useState('');
  const [onlyFixable, setOnlyFixable] = useState(false);
  const [visible, setVisible] = useState(PAGE);

  const fixable = useMemo(() => result.findings.filter((f) => f.fixedIn !== null).length, [result.findings]);
  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return result.findings.filter((f) => (!onlyFixable || f.fixedIn !== null) && (!needle || searchable(f).includes(needle)));
  }, [result.findings, text, onlyFixable]);
  const rows = shown.slice(0, visible);
  const reset = <T,>(set: (value: T) => void) => (value: T) => { set(value); setVisible(PAGE); };

  const found = result.findings.length;
  return (
    <div>
      <div className="notes">
        <p className="muted">
          {result.checked === 0
            ? `cargopeek found no packages it can check${inventory.os ? ` in ${inventory.os}` : ''}.`
            : <>
              Checked {result.checked.toLocaleString()} {result.checked === 1 ? 'component' : 'components'}{inventory.os ? ` of ${inventory.os}` : ''}
              {' '}({inventory.total.toLocaleString()} {inventory.total === 1 ? 'package' : 'packages'}) against OSV.dev{inventory.ecosystem ? `, system packages as ${inventory.ecosystem}` : ''}.
            </>}
        </p>
        {inventory.skipped.map((note) => <p key={note} className="note"><AlertIcon size={16} /> {note}</p>)}
        {result.unreadable > 0 && (
          <p className="note"><AlertIcon size={16} /> {result.unreadable} {result.unreadable === 1 ? 'record' : 'records'} could not be read, so some vulnerabilities may be missing.</p>
        )}
      </div>
      {found > 0 && (
        <div className="toolbar">
          <div className="input-wrap">
            <SearchIcon size={16} />
            <input className="input" type="search" placeholder="Filter by CVE, package or title" aria-label="Filter vulnerabilities" value={text} onChange={(e) => reset(setText)(e.target.value)} />
          </div>
          <label className="check">
            <input type="checkbox" checked={onlyFixable} onChange={(e) => reset(setOnlyFixable)(e.target.checked)} />
            Only with a fix ({fixable.toLocaleString()})
          </label>
        </div>
      )}
      <div className="box">
        <div className="box-head">
          {found ? <ShieldXIcon size={16} /> : result.checked ? <ShieldCheckIcon size={16} /> : <AlertIcon size={16} />}
          <h2>
            {found
              ? `${shown.length.toLocaleString()} ${shown.length === 1 ? 'vulnerability' : 'vulnerabilities'}${shown.length < found ? ` of ${found.toLocaleString()}` : ''}`
              : result.checked ? 'No known vulnerabilities' : 'Nothing to check'}
          </h2>
          {found > 0 && <span className="muted">in {result.affected.toLocaleString()} {result.affected === 1 ? 'component' : 'components'}</span>}
        </div>
        {found === 0 && result.checked > 0 && <p className="empty">OSV.dev has no advisories for the packages cargopeek could read.</p>}
        {found === 0 && result.checked === 0 && <p className="empty">This says nothing about the image: no package database it supports was found.</p>}
        {found > 0 && rows.length === 0 && <p className="empty">No vulnerabilities match.</p>}
        {rows.length > 0 && (
          <ul className="vuln-list">
            {rows.map((finding) => <li key={`${finding.component.ecosystem}|${finding.component.name}|${finding.component.version}|${finding.id}`}><Row finding={finding} owners={owners} /></li>)}
          </ul>
        )}
        {shown.length > rows.length && (
          <div className="list-foot">
            <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, shown.length - rows.length)} more</button>
            <span>Showing {rows.length.toLocaleString()} of {shown.length.toLocaleString()}</span>
          </div>
        )}
      </div>
    </div>
  );
}

const searchable = (f: Finding): string =>
  [...f.ids, f.title, f.component.name, ...f.component.packages].join(' ').toLowerCase();

// Links to other sites open in a new tab, without telling them where from.
function External({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<LinkExternalIcon size={12} /></a>;
}

function Row({ finding, owners }: { finding: Finding; owners: OwnerStep[] }) {
  const { component, fixedIn } = finding;
  const owner = owners[component.layer];
  return (
    <div className="vuln-row">
      <div className="vuln-main">
        <div className="vuln-head">
          <span className="vuln-id">{finding.id}</span>
          {finding.title && <span className="vuln-title">{finding.title}</span>}
        </div>
        <div className="vuln-meta">
          <code>{component.name}</code>
          <code className="muted">{component.version}</code>
          {component.packages.length > 0 && <span className="muted" title={component.packages.join(', ')}>{`(${component.packages.slice(0, 2).join(', ')}${component.packages.length > 2 ? `, +${component.packages.length - 2}` : ''})`}</span>}
          {owner && <span className="badge" title={`First seen in layer ${owner.number}: ${owner.args}`}>{owner.number}</span>}
        </div>
      </div>
      <div className="vuln-side">
        {fixedIn !== null
          ? <span className="label label-success" title={`Fixed in ${fixedIn}. Installed: ${component.version}`}>Upgrade to <code>{fixedIn}</code></span>
          : <span className="label label-attention" title="No release that fixes it is known">No fix available</span>}
        <span className="vuln-links">
          <External href={recordLink(finding)}>{finding.cve ? 'CVE record' : 'Advisory'}</External>
          <External href={remediationLink(finding)}>How to fix</External>
        </span>
      </div>
    </div>
  );
}
