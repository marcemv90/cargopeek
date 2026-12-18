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
import type { PackageKind } from '../lib/packages';
import { recordLink, remediationLink } from '../links';
import { LayerLink } from './LayerLink';
import { NameGuess } from './NameGuess';
import { opKind } from './op';
import { KIND_LABEL } from './PackagesTab';
import { ScanStatus } from './ScanStatus';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';
import { plural } from '../lib/plural';
import { isTomcatComponent, TOMCAT_LIST_NOTE } from '../lib/tomcatsec';
import { countSeverities, describeRating, SEVERITIES, SEVERITY_LABEL } from '../lib/severity';
import type { Severity } from '../lib/severity';
import { SeverityLabel } from './ui/SeverityLabel';

// Findings shown at first, and added by each "Show more".
const PAGE = 100;
const GROUP_PAGE = 50;

interface Props {
  owners: OwnerStep[];
  scan: VulnScan;
  onScan: () => void;
  // Opens the files a layer changes (by index among the layers).
  onOpenLayer: (index: number) => void;
}

export function VulnerabilitiesTab({ owners, scan, onScan, onOpenLayer }: Props) {
  if (scan.status === 'done') return <Results owners={owners} scan={scan} onOpenLayer={onOpenLayer} />;
  return <ScanStatus scan={scan} onScan={onScan} canStart={owners.length > 0} subject="image" />;
}

const VIEWS: MenuOption[] = [
  { value: 'vulnerability', label: 'Vulnerability', buttonLabel: <span><span className="muted">Group by:</span> Vulnerability</span> },
  { value: 'component', label: 'Component', buttonLabel: <span><span className="muted">Group by:</span> Component</span> },
  { value: 'layer', label: 'Step', buttonLabel: <span><span className="muted">Group by:</span> Step</span> },
];


function Results({ owners, scan, onOpenLayer }: { owners: OwnerStep[]; scan: Extract<VulnScan, { status: 'done' }>; onOpenLayer: (index: number) => void }) {
  const { inventory, result } = scan;
  const [by, setBy] = useState<GroupBy>('vulnerability');
  const [text, setText] = useState('');
  const [onlyFixable, setOnlyFixable] = useState(false);
  const [showClean, setShowClean] = useState(false);
  // Which kinds of package to show: none chosen is all.
  const [kinds, setKinds] = useState<ReadonlySet<PackageKind>>(new Set());
  // Which severities to show, `null` being the findings no advisory rates: none chosen is all.
  const [levels, setLevels] = useState<ReadonlySet<Severity | 'unrated'>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const fixable = useMemo(() => result.findings.filter((f) => f.fixedIn !== null).length, [result.findings]);
  const needle = text.trim().toLowerCase();
  // How many findings each kind of package has, system packages and libraries alike.
  const kindCounts = useMemo(() => {
    const out = new Map<PackageKind, number>();
    for (const f of result.findings) out.set(f.component.kind, (out.get(f.component.kind) ?? 0) + 1);
    return out;
  }, [result.findings]);
  const severityCounts = useMemo(() => countSeverities(result.findings.map((f) => f.rating)), [result.findings]);
  // Without a single rating the severity filter and the labels would only say "unrated".
  const rated = severityCounts.unrated < result.findings.length;
  const shown = useMemo(
    () => result.findings.filter((f) => (!kinds.size || kinds.has(f.component.kind)) && (!levels.size || levels.has(f.rating?.level ?? 'unrated'))
      && (!onlyFixable || f.fixedIn !== null) && (!needle || searchable(f).includes(needle))),
    [result.findings, kinds, levels, onlyFixable, needle],
  );
  // Components with no finding at all, for the component view. A component
  // whose findings the filters hide is not clean, so they come from the whole scan.
  const clean = useMemo(() => componentsWithoutFindings(inventory.components, result.findings), [inventory.components, result.findings]);
  const groups = useMemo<FindingGroup[]>(() => {
    if (by === 'component') {
      const visibleClean = showClean && !onlyFixable
        ? clean.filter((c) => (!kinds.size || kinds.has(c.kind)) && !levels.size && (!needle || [c.name, ...c.packages].join(' ').toLowerCase().includes(needle)))
        : [];
      return groupByComponent(shown, visibleClean);
    }
    return by === 'layer' ? groupByLayer(shown) : [];
  }, [by, shown, clean, showClean, onlyFixable, needle, kinds, levels]);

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
              {' '}({plural(inventory.total, 'package', 'packages')}, system and application libraries) against OSV.dev{inventory.ecosystem ? `, system packages as ${inventory.ecosystem}` : ''}.
            </>}
        </p>
        {inventory.components.some(isTomcatComponent) && result.unavailable.length === 0 && <p className="muted">{TOMCAT_LIST_NOTE}</p>}
        {result.findings.length > 0 && !rated && (
          <p className="muted">None of the advisories for these packages carries a severity rating, so the list is not ranked.</p>
        )}
        {inventory.skipped.map((note) => <p key={note} className="note"><AlertIcon size={16} /> {note}</p>)}
        {result.unreadable > 0 && (
          <p className="note"><AlertIcon size={16} /> {plural(result.unreadable, 'record', 'records')} could not be read, so some vulnerabilities may be missing.</p>
        )}
        {result.unavailable.map((label) => (
          <p key={label} className="note"><AlertIcon size={16} /> Could not read {label}, so the newest vulnerabilities of that software may be missing.</p>
        ))}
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
      {rated && (
        <div className="chips" role="group" aria-label="Severity">
          <button className="chip" aria-pressed={levels.size === 0} onClick={() => setLevels(new Set())}>All severities <span className="count">{found.toLocaleString()}</span></button>
          {([...SEVERITIES, 'unrated'] as const).filter((level) => severityCounts[level] > 0).map((level) => (
            <button
              key={level}
              className="chip"
              aria-pressed={levels.has(level)}
              title={level === 'unrated' ? describeRating(null) : undefined}
              onClick={() => setLevels((current) => { const next = new Set(current); if (!next.delete(level)) next.add(level); return next; })}
            >
              {level === 'unrated' ? 'Unrated' : SEVERITY_LABEL[level]} <span className="count">{severityCounts[level].toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
      {kindCounts.size > 1 && (
        <div className="chips" role="group" aria-label="Kind of package">
          <button className="chip" aria-pressed={kinds.size === 0} onClick={() => setKinds(new Set())}>All <span className="count">{found.toLocaleString()}</span></button>
          {[...kindCounts].map(([kind, count]) => (
            <button
              key={kind}
              className="chip"
              aria-pressed={kinds.has(kind)}
              onClick={() => setKinds((current) => { const next = new Set(current); if (!next.delete(kind)) next.add(kind); return next; })}
            >
              {KIND_LABEL[kind]} <span className="count">{count.toLocaleString()}</span>
            </button>
          ))}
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
                ? `introduced by ${plural(groups.length, 'step', 'steps')}`
                : `in ${plural(new Set(shown.map((f) => componentKey(f.component))).size, 'component', 'components')}`}
            </span>
          )}
        </div>
        {found === 0 && result.checked > 0 && <p className="empty">OSV.dev has no advisories for the packages cargopeek could read.</p>}
        {found === 0 && result.checked === 0 && <p className="empty">This says nothing about the image: no package database it supports was found.</p>}
        {found > 0 && shown.length === 0 && <p className="empty">No vulnerabilities match.</p>}
        {by === 'vulnerability' && shown.length > 0 && (
          <FindingList key={`${needle}|${onlyFixable}`} findings={shown} owners={owners} onOpenLayer={onOpenLayer} show={{ component: true, layer: true }} page={PAGE} rated={rated} />
        )}
        {by !== 'vulnerability' && groups.length > 0 && (
          <ul className="vuln-groups">
            {groups.map((group) => (
              <li key={group.key} className="vuln-group">
                <GroupHead
                  group={group}
                  by={by}
                  rated={rated}
                  step={step(group.layer)}
                  // Searching opens everything, so a match is never hidden in a closed group.
                  open={(needle !== '' || open.has(group.key)) && group.findings.length > 0}
                  onToggle={() => toggle(group.key)}
                  onOpenLayer={onOpenLayer}
                />
                {(needle !== '' || open.has(group.key)) && group.findings.length > 0 && (
                  <FindingList findings={group.findings} owners={owners} onOpenLayer={onOpenLayer} show={{ component: by === 'layer', layer: false }} page={GROUP_PAGE} rated={rated} />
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
export function External({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<LinkExternalIcon size={12} /></a>;
}

function GroupHead({ group, by, rated, step, open, onToggle, onOpenLayer }: {
  group: FindingGroup;
  by: GroupBy;
  // Whether any finding of the scan is rated: if none is, there is no severity column.
  rated: boolean;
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
        {component.approximate && <NameGuess grouped />}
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
      <div className={`group-side by-${by}`}>
        {rated && (
          <span className="side-sev">
            {findings.length > 0 && <SeverityLabel level={group.worst} title={group.worst ? `The worst of them is ${SEVERITY_LABEL[group.worst].toLowerCase()}` : 'None of them is rated'} />}
          </span>
        )}
        {by === 'component' && step && <span className="side-layer">introduced in <LayerLink step={step} onOpen={() => onOpenLayer(group.layer)} /></span>}
        <span className="side-count">
          {findings.length > 0
            ? <span className="label label-danger">{plural(findings.length, 'vulnerability', 'vulnerabilities')}{by === 'layer' ? ` in ${plural(group.components, 'component', 'components')}` : ''}</span>
            : <span className="label">No known vulnerabilities</span>}
        </span>
        {by === 'component' && (
          <span className="side-fix">
            {findings.length > 0 && (upgradeTo !== null
              ? <span className="label label-success" title={`Upgrading to ${upgradeTo} fixes ${fixable} of ${findings.length}`}>Upgrade to <code>{upgradeTo}</code>{fixable < findings.length ? ` fixes ${fixable} of ${findings.length}` : ' fixes all'}</span>
              : <span className="label label-attention">No fix available</span>)}
          </span>
        )}
        {by === 'layer' && step && (
          <button type="button" className="btn btn-sm" onClick={() => onOpenLayer(group.layer)}><FileDirectoryIcon size={16} /> Browse files</button>
        )}
      </div>
    </div>
  );
}

const packageList = (packages: string[]): string => `(${packages.slice(0, 2).join(', ')}${packages.length > 2 ? `, +${packages.length - 2}` : ''})`;

function FindingList({ findings, owners, show, page, rated, onOpenLayer }: {
  findings: Finding[];
  owners: OwnerStep[];
  rated: boolean;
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
            <Row finding={finding} step={owners[finding.component.layer]} show={show} rated={rated} onOpenLayer={onOpenLayer} />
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

function Row({ finding, step, show, rated, onOpenLayer }: { finding: Finding; step: OwnerStep | undefined; show: { component: boolean; layer: boolean }; rated: boolean; onOpenLayer: (index: number) => void }) {
  const { component, fixedIn } = finding;
  return (
    <div className="vuln-row">
      <div className="vuln-main">
        <div className="vuln-head">
          {rated && <SeverityLabel level={finding.rating?.level ?? null} title={describeRating(finding.rating)} />}
          <span className="vuln-id">{finding.id}</span>
          {finding.title && <span className="vuln-title">{finding.title}</span>}
        </div>
        {(show.component || (show.layer && step)) && (
          <div className="where">
            {show.component && (
              <span className="where-place">
                <code className="where-name" title={component.name}>{component.name}</code>
                <code className="muted where-version">{component.version}</code>
                {component.approximate && <NameGuess grouped />}
                {component.packages.length > 0 && <span className="muted where-extra" title={component.packages.join(', ')}>{packageList(component.packages)}</span>}
              </span>
            )}
            {show.layer && step && <span className="where-step"><span className="where-verb">introduced in</span><LayerLink step={step} onOpen={() => onOpenLayer(component.layer)} /></span>}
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
