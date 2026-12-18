// The first tab of an image: how big it is, how it starts, what the other tabs found in a
// card each, and the things worth a look. It reads nothing of its own beyond the layers
// every other tab shares, and every number links to the tab that has the detail.
import { AlertIcon, ArchiveIcon, CheckCircleIcon, FileDirectoryIcon, GearIcon, InfoIcon, LockIcon, ShieldIcon, StackIcon, TerminalIcon, ListUnorderedIcon } from '@primer/octicons-react';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import type { VulnScan } from '../hooks/useVulnScan';
import { describeHealthcheck, formatSize } from '../lib/image';
import type { ImageConfig, Step } from '../lib/image';
import type { Finding } from '../lib/findings';
import type { PackageList } from '../lib/inventory';
import type { LayerState, LayerStore } from '../lib/layer-store';
import { mergeLayers } from '../lib/fs';
import { countFiles, observe, runsAsRoot, startLines } from '../lib/overview';
import { plural } from '../lib/plural';
import type { ImageRef } from '../lib/ref';
import type { Finding as SecretFinding } from '../lib/secrets';
import { countSeverities, SEVERITY_LABEL, SEVERITIES } from '../lib/severity';
import type { Tab } from '../lib/viewurl';
import { LayersGate } from './LayersGate';
import type { ReadyState } from './LayersGate';
import { Summary } from './TagSections';
import type { SummaryItem } from './TagSections';

interface Props {
  image: ImageRef;
  config: ImageConfig;
  steps: readonly Step[];
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  created: Date | null;
  // The findings of the environment and the build history, and of the files once every layer is read (null until then).
  secrets: readonly SecretFinding[];
  filesRead: boolean;
  packages: PackageList | null;
  scan: VulnScan;
  // The name and icon of each tab, to say where an observation leads.
  info: Record<Tab, { label: string; icon: ReactNode }>;
  onOpen: (tab: Tab) => void;
}

export function Overview(props: Props) {
  const { owners, store, states, active } = props;
  // An image with no layers (a scratch image) has nothing to read, and still has a config.
  if (!owners.length) return <Content {...props} layers={null} gate={null} />;
  return (
    <LayersGate owners={owners} store={store} states={states} active={active} purpose="The overview" partial={(gate) => <Content {...props} layers={null} gate={gate} />}>
      {(layers) => <Content {...props} layers={layers} gate={null} />}
    </LayersGate>
  );
}

const ports = (config: ImageConfig): string[] => Object.keys(config.config?.ExposedPorts ?? {}).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

function Content({ image, config, steps, owners, created, secrets, filesRead, packages, scan, info, onOpen, layers, gate }: Props & { layers: readonly ReadyState[] | null; gate: ReactNode }) {
  const tree = useMemo(() => (layers ? mergeLayers(layers).tree : null), [layers]);
  const now = useMemo(() => new Date(), []);
  const findings: readonly Finding[] | null = scan.status === 'done' ? scan.result.findings : null;
  const observations = useMemo(
    () => observe({ ref: image, config, steps, created, now, secrets, filesRead, packages, tree, findings }),
    [image, config, steps, created, now, secrets, filesRead, packages, tree, findings],
  );
  const warnings = observations.filter((o) => o.severity === 'warning').length;
  // Whether what the layers hold is still to come: not yet read, or waiting for the user to allow it.
  const waiting = owners.length > 0 && !layers;

  const user = config.config?.User;
  const root = runsAsRoot(user);
  const { entrypoint, cmd } = startLines(config.config);
  const counts = useMemo(() => countFiles(tree), [tree]);
  const size = owners.reduce((sum, o) => sum + o.layer.size, 0);
  const largest = owners.reduce((best, o) => (o.layer.size > best.layer.size ? o : best), owners[0]);
  const envCount = config.config?.Env?.length ?? 0;
  const flagged = secrets.filter((s) => s.source === 'env').length;
  const serious = secrets.filter((s) => s.severity !== 'low').length;
  const openPorts = ports(config);
  const check = describeHealthcheck(config.config?.Healthcheck);

  const cards: SummaryItem<Tab>[] = [
    {
      tab: 'layers', label: 'Size', icon: <ArchiveIcon />, tone: 'neutral',
      text: `${formatSize(size)} compressed`,
      detail: tree ? `${formatSize(tree.size)} of files once unpacked` : waiting ? 'Unpacked size once the layers are read' : undefined,
    },
    {
      tab: 'layers', label: 'Layers', icon: <StackIcon />, tone: 'neutral',
      text: plural(owners.length, 'layer', 'layers'),
      detail: owners.length > 0 ? `${steps.length !== owners.length ? `${plural(steps.length, 'build step', 'build steps')}. ` : ''}Largest: ${formatSize(largest.layer.size)}, step ${largest.number}` : 'Nothing is written to the filesystem',
    },
    counts
      ? { tab: 'files', label: 'Files', icon: <FileDirectoryIcon />, tone: 'neutral', text: plural(counts.files, 'file', 'files'), detail: plural(counts.directories, 'directory', 'directories') }
      : { tab: 'files', label: 'Files', icon: <FileDirectoryIcon />, tone: 'neutral', text: owners.length ? 'Reading the layers' : 'No files', pending: waiting },
    packages
      ? {
        tab: 'packages', label: 'Packages', icon: <ListUnorderedIcon />, tone: 'neutral',
        text: packages.packages.length ? plural(packages.packages.length, 'package', 'packages') : 'No packages listed',
        detail: packages.os ? `${packages.os.name}${packages.os.version ? ` ${packages.os.version}` : ''}` : packages.packages.length ? undefined : 'No package database cargopeek reads',
      }
      : { tab: 'packages', label: 'Packages', icon: <ListUnorderedIcon />, tone: 'neutral', text: owners.length ? 'Reading the layers' : 'No packages listed', pending: waiting },
    vulnerabilityCard(scan),
    {
      tab: 'secrets', label: 'Secrets', icon: <LockIcon />,
      tone: serious ? 'danger' : secrets.length ? 'attention' : filesRead ? 'success' : 'neutral', pending: !filesRead && owners.length > 0,
      text: secrets.length ? `${plural(secrets.length, 'possible secret', 'possible secrets')}${filesRead ? '' : ' so far'}` : filesRead ? 'None found' : 'Reading the layers',
      detail: filesRead || secrets.length ? 'In the environment, the build commands and the files' : undefined,
    },
    {
      tab: 'environment', label: 'Environment', icon: <TerminalIcon />, tone: flagged ? 'attention' : 'neutral',
      text: plural(envCount, 'variable', 'variables'),
      detail: flagged ? `${plural(flagged, 'variable looks', 'variables look')} like a secret` : undefined,
    },
    {
      tab: 'config', label: 'Config', icon: <GearIcon />, tone: root ? 'attention' : 'success',
      text: root ? 'Starts as root' : `Starts as ${user}`,
      detail: entrypoint ?? cmd ?? 'No command set',
    },
  ];

  return (
    <div className="pair-sections">
      {gate}
      <Summary items={cards} onOpen={onOpen} label="What the image holds" />
      <section className="box" aria-label="Worth a look">
        <div className="box-head">
          <AlertIcon size={16} />
          <h2>Worth a look</h2>
          {warnings > 0 && <span className="label label-attention">{warnings} to check</span>}
          {waiting && !gate && <span className="muted"><span className="spinner" /> The layers are still being read</span>}
        </div>
        {observations.length === 0 ? (
          <p className="empty">
            <CheckCircleIcon size={16} className="text-success" /> Nothing stands out in what has been read so far.
            {waiting ? ' The layers are not read yet.' : ''}
          </p>
        ) : (
          <ul className="hint-list">
            {observations.map((o) => (
              <li key={o.id} className={`hint is-${o.severity}`}>
                {o.severity === 'warning' ? <AlertIcon size={16} className="text-attention" /> : <InfoIcon size={16} className="muted" />}
                <div>
                  <p className="hint-title">{o.title} <span className="label">{info[o.tab].label}</span></p>
                  {o.detail && <p className="muted hint-detail">{o.detail}</p>}
                  <p className="hint-action"><button type="button" className="btn btn-sm" onClick={() => onOpen(o.tab)}>Open {info[o.tab].label}</button></p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="box" aria-label="How the image starts">
        <div className="box-head"><h2>At a glance</h2></div>
        <div className="scroll">
          <table className="glance">
            <tbody>
              <tr>
                <th scope="row" className="row-head">Operating system</th>
                <td>{packages ? (packages.os ? `${packages.os.name}${packages.os.version ? ` ${packages.os.version}` : ''}` : <span className="muted">Not identified</span>) : owners.length ? <span className="muted"><span className="spinner" /> Reading the layers</span> : <span className="muted">None</span>}</td>
              </tr>
              <tr>
                <th scope="row" className="row-head">Runs as</th>
                <td>{user ? <code>{user}</code> : <code>root</code>}{!user ? <span className="muted"> (no user is set)</span> : root && <span className="muted"> (root)</span>}</td>
              </tr>
              <tr>
                <th scope="row" className="row-head">Starts with</th>
                <td>
                  {entrypoint || cmd ? (
                    <>
                      {entrypoint && <div><span className="muted">ENTRYPOINT</span> <code>{entrypoint}</code></div>}
                      {cmd && <div><span className="muted">CMD</span> <code>{cmd}</code></div>}
                    </>
                  ) : <span className="muted">No command is set</span>}
                </td>
              </tr>
              <tr>
                <th scope="row" className="row-head">Ports</th>
                <td>{openPorts.length ? openPorts.map((p, i) => <span key={p}>{i > 0 && ', '}<code>{p}</code></span>) : <span className="muted">None declared</span>}</td>
              </tr>
              <tr>
                <th scope="row" className="row-head">Healthcheck</th>
                <td>{check ? <><code>{check.command}</code>{check.timing && <span className="muted"> ({check.timing})</span>}</> : <span className="muted">None</span>}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// The vulnerability card says what the scan says: its result, or what it waits for.
function vulnerabilityCard(scan: VulnScan): SummaryItem<Tab> {
  const base = { tab: 'vulnerabilities' as const, label: 'Vulnerabilities', icon: <ShieldIcon /> };
  switch (scan.status) {
    case 'done': {
      const found = scan.result.findings;
      if (found.length === 0) return { ...base, tone: scan.result.checked > 0 ? 'success' : 'neutral', text: scan.result.checked > 0 ? 'None known' : 'Nothing to check', detail: scan.result.checked > 0 ? `${plural(scan.result.checked, 'component', 'components')} checked` : 'No package database cargopeek reads' };
      const counts = countSeverities(found.map((f) => f.rating));
      const parts = [...SEVERITIES.filter((level) => counts[level] > 0).map((level) => `${counts[level].toLocaleString()} ${SEVERITY_LABEL[level].toLowerCase()}`), ...(counts.unrated ? [`${counts.unrated.toLocaleString()} unrated`] : [])];
      return { ...base, tone: counts.critical + counts.high > 0 ? 'danger' : 'attention', text: plural(found.length, 'known vulnerability', 'known vulnerabilities'), detail: parts.join(', ') };
    }
    case 'idle': return { ...base, tone: 'neutral', text: 'Not checked yet', detail: scan.why === 'private' ? 'Waits for you: the image is private' : scan.why === 'large' ? 'Waits for you: a long download' : 'Waits for you' };
    case 'off': return { ...base, tone: 'neutral', text: 'Turned off', detail: 'By the server' };
    case 'error': case 'layer-error': return { ...base, tone: 'neutral', text: 'Could not check' };
    case 'reading': return { ...base, tone: 'neutral', text: 'Reading the layers', pending: true };
    default: return { ...base, tone: 'neutral', text: 'Checking', pending: true };
  }
}
