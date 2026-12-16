// "Vulnerabilities" tab: the packages of the image checked against OSV.dev.
// Reading the layers is shared with the other tabs through the layer store.
import { AlertIcon, ChevronRightIcon, FileDirectoryIcon, LinkExternalIcon, SearchIcon, ShieldCheckIcon, ShieldXIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import type { VulnScan } from '../hooks/useVulnScan';
import type { Finding } from '../lib/findings';
import { componentKey, componentsWithoutFindings, groupByComponent, groupByLayer } from '../lib/groups';
import type { FindingGroup, GroupBy } from '../lib/groups';
import { formatSize } from '../lib/image';
import type { LayerState } from '../lib/layer-store';
import { recordLink, remediationLink } from '../links';
import { LoadProgress } from './LoadProgress';
import { opKind } from './op';
import { ProgressBar } from './ui/ProgressBar';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';

// Findings shown at first, and added by each "Show more".
const PAGE = 100;
const GROUP_PAGE = 50;

interface Props {
  owners: OwnerStep[];
  states: readonly LayerState[];
  scan: VulnScan;
  onScan: () => void;
  // Opens the files a layer changes (by index among the layers).
  onOpenLayer: (index: number) => void;
}

export function VulnerabilitiesTab({ owners, states, scan, onScan, onOpenLayer }: Props) {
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
      return <Results owners={owners} scan={scan} onOpenLayer={onOpenLayer} />;
  }
}

const VIEWS: MenuOption[] = [
  { value: 'vulnerability', label: 'Vulnerability', buttonLabel: <span><span className="muted">Group by:</span> Vulnerability</span> },
  { value: 'component', label: 'Component', buttonLabel: <span><span className="muted">Group by:</span> Component</span> },
  { value: 'layer', label: 'Layer', buttonLabel: <span><span className="muted">Group by:</span> Layer</span> },
];

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function Results({ owners, scan, onOpenLayer }: { owners: OwnerStep[]; scan: Extract<VulnScan, { status: 'done' }>; onOpenLayer: (index: number) => void }) {
  const { inventory, result } = scan;
  const [by, setBy] = useState<GroupBy>('vulnerability');
  const [text, setText] = useState('');
  const [onlyFixable, setOnlyFixable] = useState(false);
  const [showClean, setShowClean] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const fixable = useMemo(() => result.findings.filter((f) => f.fixedIn !== null).length, [result.findings]);
  const needle = text.trim().toLowerCase();
  const shown = useMemo(
    () => result.findings.filter((f) => (!onlyFixable || f.fixedIn !== null) && (!needle || searchable(f).includes(needle))),
    [result.findings, onlyFixable, needle],
  );
  // Components with no finding at all, for the component view. A component
  // whose findings the filters hide is not clean, so they come from the whole scan.
  const clean = useMemo(() => componentsWithoutFindings(inventory.components, result.findings), [inventory.components, result.findings]);
  const groups = useMemo<FindingGroup[]>(() => {
    if (by === 'component') {
      const visibleClean = showClean && !onlyFixable ? clean.filter((c) => !needle || [c.name, ...c.packages].join(' ').toLowerCase().includes(needle)) : [];
      return groupByComponent(shown, visibleClean);
    }
    return by === 'layer' ? groupByLayer(shown) : [];
  }, [by, shown, clean, showClean, onlyFixable, needle]);

  const toggle = (key: string) => setOpen((keys) => {
    const next = new Set(keys);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const found = result.findings.length;
  const step = (layer: number): OwnerStep | undefined => owners[layer];
  return (
    <div>
      <div className="notes">
        <p className="muted">
          {result.checked === 0
            ? `cargopeek found no packages it can check${inventory.os ? ` in ${inventory.os}` : ''}.`
            : <>
              Checked {plural(result.checked, 'component', 'components')}{inventory.os ? ` of ${inventory.os}` : ''}
              {' '}({plural(inventory.total, 'package', 'packages')}) against OSV.dev{inventory.ecosystem ? `, system packages as ${inventory.ecosystem}` : ''}.
            </>}
        </p>
        {inventory.skipped.map((note) => <p key={note} className="note"><AlertIcon size={16} /> {note}</p>)}
        {result.unreadable > 0 && (
          <p className="note"><AlertIcon size={16} /> {plural(result.unreadable, 'record', 'records')} could not be read, so some vulnerabilities may be missing.</p>
        )}
      </div>
      {found > 0 && (
        <div className="toolbar">
          <div className="input-wrap">
            <SearchIcon size={16} />
            <input className="input" type="search" placeholder="Filter by CVE, package or title" aria-label="Filter vulnerabilities" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <SelectMenu ariaLabel="Group by" value={by} options={VIEWS} onChange={(value) => setBy(value as GroupBy)} />
          <label className="check">
            <input type="checkbox" checked={onlyFixable} onChange={(e) => setOnlyFixable(e.target.checked)} />
            Only with a fix ({fixable.toLocaleString()})
          </label>
          {by === 'component' && clean.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={showClean} onChange={(e) => setShowClean(e.target.checked)} />
              Components without vulnerabilities ({clean.length.toLocaleString()})
            </label>
          )}
        </div>
      )}
      <div className="box">
        <div className="box-head">
          {found ? <ShieldXIcon size={16} /> : result.checked ? <ShieldCheckIcon size={16} /> : <AlertIcon size={16} />}
          <h2>
            {found
              ? `${plural(shown.length, 'vulnerability', 'vulnerabilities')}${shown.length < found ? ` of ${found.toLocaleString()}` : ''}`
              : result.checked ? 'No known vulnerabilities' : 'Nothing to check'}
          </h2>
          {found > 0 && (
            <span className="muted">
              {by === 'layer'
                ? `introduced by ${plural(groups.length, 'layer', 'layers')}`
                : `in ${plural(new Set(shown.map((f) => componentKey(f.component))).size, 'component', 'components')}`}
            </span>
          )}
        </div>
        {found === 0 && result.checked > 0 && <p className="empty">OSV.dev has no advisories for the packages cargopeek could read.</p>}
        {found === 0 && result.checked === 0 && <p className="empty">This says nothing about the image: no package database it supports was found.</p>}
        {found > 0 && shown.length === 0 && <p className="empty">No vulnerabilities match.</p>}
        {by === 'vulnerability' && shown.length > 0 && (
          <FindingList key={`${needle}|${onlyFixable}`} findings={shown} owners={owners} onOpenLayer={onOpenLayer} show={{ component: true, layer: true }} page={PAGE} />
        )}
        {by !== 'vulnerability' && groups.length > 0 && (
          <ul className="vuln-groups">
            {groups.map((group) => (
              <li key={group.key} className="vuln-group">
                <GroupHead
                  group={group}
                  by={by}
                  step={step(group.layer)}
                  // Searching opens everything, so a match is never hidden in a closed group.
                  open={(needle !== '' || open.has(group.key)) && group.findings.length > 0}
                  onToggle={() => toggle(group.key)}
                  onOpenLayer={onOpenLayer}
                />
                {(needle !== '' || open.has(group.key)) && group.findings.length > 0 && (
                  <FindingList findings={group.findings} owners={owners} onOpenLayer={onOpenLayer} show={{ component: by === 'layer', layer: false }} page={GROUP_PAGE} />
                )}
              </li>
            ))}
          </ul>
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

// The layer and the Dockerfile instruction that brought a component in. It opens
// what that layer changes, in the Files tab.
function LayerLink({ step, onOpen }: { step: OwnerStep; onOpen: () => void }) {
  return (
    <button type="button" className="layer-link" onClick={onOpen} title={`Layer ${step.number}: ${step.op} ${step.args}. Open the files it changes.`}>
      <span className="badge">{step.number}</span>
      <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
      <code>{step.args}</code>
    </button>
  );
}

function GroupHead({ group, by, step, open, onToggle, onOpenLayer }: {
  group: FindingGroup;
  by: GroupBy;
  step: OwnerStep | undefined;
  open: boolean;
  onToggle: () => void;
  onOpenLayer: (index: number) => void;
}) {
  const { component, findings, fixable, upgradeTo } = group;
  const inner = by === 'component' && component
    ? (
      <>
        <code className="name">{component.name}</code>
        <code className="muted">{component.version}</code>
        {component.packages.length > 0 && <span className="muted" title={component.packages.join(', ')}>{packageList(component.packages)}</span>}
      </>
    )
    : step && (
      <>
        <span className="badge">{step.number}</span>
        <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
        <code className="args">{step.args}</code>
      </>
    );
  return (
    <div className="group-head">
      {findings.length > 0
        ? (
          <button type="button" className="group-toggle" aria-expanded={open} onClick={onToggle}>
            <ChevronRightIcon className="chev" />
            {inner}
          </button>
        )
        : <div className="group-toggle is-static">{inner}</div>}
      <div className="group-side">
        {by === 'component' && step && <span className="group-layer">introduced in <LayerLink step={step} onOpen={() => onOpenLayer(group.layer)} /></span>}
        {findings.length > 0
          ? <span className="label label-danger">{plural(findings.length, 'vulnerability', 'vulnerabilities')}{by === 'layer' ? ` in ${plural(group.components, 'component', 'components')}` : ''}</span>
          : <span className="label">No known vulnerabilities</span>}
        {by === 'component' && findings.length > 0 && (upgradeTo !== null
          ? <span className="label label-success" title={`Upgrading to ${upgradeTo} fixes ${fixable} of ${findings.length}`}>Upgrade to <code>{upgradeTo}</code>{fixable < findings.length ? ` fixes ${fixable} of ${findings.length}` : ' fixes all'}</span>
          : <span className="label label-attention">No fix available</span>)}
        {by === 'layer' && step && (
          <button type="button" className="btn btn-sm" onClick={() => onOpenLayer(group.layer)}><FileDirectoryIcon size={16} /> Browse files</button>
        )}
      </div>
    </div>
  );
}

const packageList = (packages: string[]): string => `(${packages.slice(0, 2).join(', ')}${packages.length > 2 ? `, +${packages.length - 2}` : ''})`;

function FindingList({ findings, owners, show, page, onOpenLayer }: {
  findings: Finding[];
  owners: OwnerStep[];
  // What a row leaves out because the page already says it.
  show: { component: boolean; layer: boolean };
  page: number;
  onOpenLayer: (index: number) => void;
}) {
  const [visible, setVisible] = useState(page);
  const rows = findings.slice(0, visible);
  return (
    <>
      <ul className="vuln-list">
        {rows.map((finding) => (
          <li key={`${finding.component.ecosystem}|${finding.component.name}|${finding.component.version}|${finding.id}`}>
            <Row finding={finding} step={owners[finding.component.layer]} show={show} onOpenLayer={onOpenLayer} />
          </li>
        ))}
      </ul>
      {findings.length > rows.length && (
        <div className="list-foot">
          <button className="btn" onClick={() => setVisible((v) => v + page)}>Show {Math.min(page, findings.length - rows.length)} more</button>
          <span>Showing {rows.length.toLocaleString()} of {findings.length.toLocaleString()}</span>
        </div>
      )}
    </>
  );
}

function Row({ finding, step, show, onOpenLayer }: { finding: Finding; step: OwnerStep | undefined; show: { component: boolean; layer: boolean }; onOpenLayer: (index: number) => void }) {
  const { component, fixedIn } = finding;
  return (
    <div className="vuln-row">
      <div className="vuln-main">
        <div className="vuln-head">
          <span className="vuln-id">{finding.id}</span>
          {finding.title && <span className="vuln-title">{finding.title}</span>}
        </div>
        {(show.component || (show.layer && step)) && (
          <div className="vuln-meta">
            {show.component && (
              <>
                <code>{component.name}</code>
                <code className="muted">{component.version}</code>
                {component.packages.length > 0 && <span className="muted" title={component.packages.join(', ')}>{packageList(component.packages)}</span>}
              </>
            )}
            {show.layer && step && <span className="group-layer">introduced in <LayerLink step={step} onOpen={() => onOpenLayer(component.layer)} /></span>}
          </div>
        )}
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
