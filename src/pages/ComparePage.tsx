// Two tags of one image side by side: what changed in how the image starts, in
// its environment and in the scripts and configuration it carries. The things
// that break a deployment without the release notes saying so.
import {
  ArchiveIcon, ArrowSwitchIcon, DiffIcon, FileDirectoryIcon, GearIcon, LinkIcon, ListUnorderedIcon, LockIcon, ShieldIcon, StackIcon, TerminalIcon,
} from '@primer/octicons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LayersGate } from '../components/LayersGate';
import { AccountChip } from '../components/AccountChip';
import { LoadError } from '../components/LoadError';
import { LoadProgress } from '../components/LoadProgress';
import { TagFiles, Waiting } from '../components/TagFiles';
import { TagLayers } from '../components/TagLayers';
import { TagPackages } from '../components/TagPackages';
import { TagPicker } from '../components/TagPicker';
import { TagSecrets } from '../components/TagSecrets';
import { ConfigSection, EnvSection, Hints, Overview, Summary } from '../components/TagSections';
import type { SummaryItem } from '../components/TagSections';
import { TagVulns } from '../components/TagVulns';
import { CopyButton } from '../components/ui/CopyButton';
import { PageTitle } from '../components/ui/PageTitle';
import { CopyTextButton } from '../components/ui/CopyTextButton';
import { TabBar } from '../components/ui/TabBar';
import type { TabItem } from '../components/ui/TabBar';
import { useDelayed } from '../hooks/useDelayed';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useUnitStore } from '../hooks/useLayerStore';
import type { OwnerStep } from '../hooks/useLayerStore';
import { usePairScan } from '../hooks/useVulnScan';
import { useViewAddress } from '../hooks/useViewAddress';
import { buildEnvHistory } from '../lib/env';
import { platformName, sizeChange } from '../lib/image';
import { compareImages, fileHints } from '../lib/imagediff';
import { listPackages } from '../lib/inventory';
import { diffLayers, changedSteps } from '../lib/layerdiff';
import type { LayerState } from '../lib/layer-store';
import { ApiError } from '../lib/api';
import { loadImage } from '../lib/load';
import type { LoadedImage } from '../lib/load';
import { comparisonMarkdown } from '../lib/markdown';
import type { MarkdownSide } from '../lib/markdown';
import { pairLayers } from '../lib/pair';
import { comparePackages, packageHints } from '../lib/pkgdiff';
import { formatRef, parseRef, shortRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { fileFindings, scanEnv, scanHistory, sortFindings, withPresence } from '../lib/secrets';
import { countSecrets, diffSecrets } from '../lib/secretdiff';
import { buildHints, diffConfig, diffEnv, envRows } from '../lib/tagdiff';
import type { Hint } from '../lib/tagdiff';
import { COMPARE_TAB_IDS, readCompareView, writeCompareView } from '../lib/viewurl';
import type { CompareTab, CompareView } from '../lib/viewurl';
import { countChanges, diffFindings, worstNew } from '../lib/vulndiff';
import { SEVERITY_LABEL } from '../lib/severity';
import { compareLink, compareQuery, imageLink } from '../links';
import { Home } from './Home';
import { plural } from '../lib/plural';

// A layer already in the cache is read in a few milliseconds: the progress card
// only shows when the reading lasts longer than this.
const READING_DELAY = 300;

export function ComparePage() {
  const [params] = useSearchParams();
  const rawFrom = params.get('from') ?? '';
  const rawTo = params.get('to');
  const from = useMemo(() => parseRef(rawFrom), [rawFrom]);
  const to = useMemo(() => (rawTo ? parseRef(rawTo) : null), [rawTo]);
  const platform = params.get('platform');
  if (!from) return <Home />;
  if (!to) return <ChooseTag from={from} platform={platform} />;
  // New images start from scratch, like loading a new page.
  return <PairView key={`${formatRef(from)}|${formatRef(to)}|${platform ?? ''}`} from={from} to={to} platform={platform} />;
}

const linkTo = (from: string, to: string | null, platform: string | null) => compareLink(from, to, platform ? { platform } : {});

function Title({ from }: { from: ImageRef }) {
  return (
    <div className="image-title">
      <DiffIcon size={24} className="muted" />
      <h1>Compare tags of <strong>{from.repo}</strong></h1>
      <AccountChip registry={from.registry} />
    </div>
  );
}

// Only the first tag is known: ask for the other.
function ChooseTag({ from, platform }: { from: ImageRef; platform: string | null }) {
  const navigate = useNavigate();
  const [picking, setPicking] = useState(true);
  return (
    <>
      <PageTitle text={`Compare ${shortRef(from)}`} />
      <Title from={from} />
      <div className="box">
        <div className="box-body">
          <p>Pick the tag to compare <code>{shortRef(from)}</code> with.</p>
          <p className="muted">The comparison shows how the image starts, what its environment sets and which scripts and configuration files changed.</p>
          <div className="step-actions">
            <button className="btn btn-primary" onClick={() => setPicking(true)}>Choose a tag</button>
            <Link className="btn" to={imageLink(formatRef(from))}>Back to the image</Link>
          </div>
        </div>
      </div>
      {picking && (
        <TagPicker
          image={from}
          taken={[formatRef(from)]}
          title="Compare with"
          onPick={(ref) => navigate(linkTo(formatRef(from), ref, platform))}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; a: LoadedImage; b: LoadedImage };

function PairView({ from, to, platform }: { from: ImageRef; to: ImageRef; platform: string | null }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    const load = async (image: ImageRef, wanted: string | null) => {
      try {
        return await loadImage(image, wanted);
      } catch (err) {
        const message = `${formatRef(image)}: ${err instanceof Error ? err.message : String(err)}`;
        throw err instanceof ApiError ? new ApiError(message, err.status, err.code) : new Error(message);
      }
    };
    (async () => {
      const a = await load(from, platform);
      // The same platform on both sides, or the files would differ for no reason.
      const b = await load(to, a.platform ? platformName(a.platform.platform) : platform);
      if (!stale) setState({ status: 'ready', a, b });
    })().catch((err: Error) => { if (!stale) setState({ status: 'error', message: err.message, code: err instanceof ApiError ? err.code : undefined }); });
    return () => { stale = true; };
  }, [from, to, platform, attempt]);

  return (
    <>
      <Title from={from} />
      <Sides from={from} to={to} platform={platform} />
      {state.status !== 'ready' && <PageTitle text={`Compare ${shortRef(from)} with ${shortRef(to)}`} />}
      {state.status === 'loading' && <p className="status"><span className="spinner" /> Loading {shortRef(from)} and {shortRef(to)}...</p>}
      {state.status === 'error' && <LoadError message={state.message} code={state.code} registry={from.registry} onRetry={() => { setState({ status: 'loading' }); setAttempt((n) => n + 1); }} />}
      {state.status === 'ready' && <Compared from={from} to={to} a={state.a} b={state.b} />}
    </>
  );
}

function Sides({ from, to, platform }: { from: ImageRef; to: ImageRef; platform: string | null }) {
  const navigate = useNavigate();
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [a, b] = [formatRef(from), formatRef(to)];
  const side = (label: string, image: ImageRef, which: 'from' | 'to') => (
    <div className="pair-side">
      <span className="toolbar-label">{label}</span>
      <Link className="mono pair-ref" to={imageLink(formatRef(image))} title={formatRef(image)}>{shortRef(image)}</Link>
      <button className="btn btn-sm" onClick={() => setPicking(which)}>Change</button>
    </div>
  );
  return (
    <>
      <div className="pair-sides">
        {side('Before', from, 'from')}
        <button className="btn btn-icon" aria-label="Swap the two tags" title="Swap the two tags" onClick={() => navigate(linkTo(b, a, platform))}><ArrowSwitchIcon /></button>
        {side('After', to, 'to')}
      </div>
      {picking && (
        <TagPicker
          image={picking === 'from' ? from : to}
          taken={[a, b]}
          title={picking === 'from' ? 'Compare from' : 'Compare with'}
          onPick={(ref) => navigate(picking === 'from' ? linkTo(ref, b, platform) : linkTo(a, ref, platform))}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}

// The window over the Files tab of the comparison is the diff of one file.
const FILE_WINDOW = ['file'] as const;

const unchangedEnv = (a: readonly string[] | undefined, b: readonly string[] | undefined): number => {
  const left = new Set(a ?? []);
  return (b ?? []).filter((entry) => left.has(entry)).length;
};

const SEVERITY = { warning: 0, info: 1 } as const;

const markdownSide = (ref: ImageRef, image: LoadedImage): MarkdownSide => ({
  ref: formatRef(ref), digest: image.digest, platform: `${image.config.os}/${image.config.architecture}`,
  created: image.config.created, size: image.layers.reduce((sum, layer) => sum + layer.size, 0), layers: image.layers.length,
});

// The name of the file saved when the clipboard is not there: the repository, the two tags.
// A build named by its digest gets the start of it, so two builds of one tag have two names.
const markdownFile = (from: ImageRef, to: ImageRef): string => {
  const side = (ref: ImageRef) => `${ref.tag ?? 'digest'}${ref.digest ? `-${ref.digest.slice(7, 19)}` : ''}`;
  return `${`${from.repo}-${side(from)}-${side(to)}`.replace(/[^\w.-]+/g, '-')}.md`;
};

const TAB_INFO: Record<CompareTab, { label: string; icon: ReactNode }> = {
  overview: { label: 'Overview', icon: <DiffIcon /> },
  layers: { label: 'Layers', icon: <StackIcon /> },
  files: { label: 'Files', icon: <FileDirectoryIcon /> },
  environment: { label: 'Environment', icon: <TerminalIcon /> },
  packages: { label: 'Packages', icon: <ListUnorderedIcon /> },
  vulnerabilities: { label: 'Vulnerabilities', icon: <ShieldIcon /> },
  secrets: { label: 'Secrets', icon: <LockIcon /> },
  config: { label: 'Config', icon: <GearIcon /> },
};

type Ready = Extract<LayerState, { status: 'ready' }>;

function Compared({ from, to, a, b }: { from: ImageRef; to: ImageRef; a: LoadedImage; b: LoadedImage }) {
  const ownersA = useMemo(() => a.steps.filter((s): s is OwnerStep => s.layer !== null), [a]);
  const ownersB = useMemo(() => b.steps.filter((s): s is OwnerStep => s.layer !== null), [b]);
  const pair = useMemo(() => pairLayers({ image: from, owners: ownersA }, { image: to, owners: ownersB }), [from, to, ownersA, ownersB]);
  // One store for both images: a layer they share is read once.
  const { store, states } = useUnitStore(pair.units);
  const reading = useDelayed(states.some((s) => s.status === 'queued' || s.status === 'loading'), READING_DELAY);

  // The tab in view, and the file whose diff is open in the Files tab (opened from the
  // list or from a hint). Both are in the address, so a link opens them, Back walks back
  // through them, and the state follows the address when it changes from outside.
  const [params] = useSearchParams();
  const [view, setView] = useState<CompareView>(() => readCompareView(params));
  useViewAddress({ view, read: readCompareView, write: (next, query) => writeCompareView(query, next), to: compareQuery, overlays: () => FILE_WINDOW, apply: setView });
  // Each place in the history has its own name: the two tags and the tab in view.
  useDocumentTitle(`Compare ${shortRef(from)} with ${shortRef(to)} - ${TAB_INFO[view.tab].label}`);
  const setTab = (tab: CompareTab) => setView({ tab, file: null });
  // A file only opens in the Files tab, so opening one goes there.
  const openFile = (file: string | null) => setView({ tab: 'files', file });
  // Panels draw the first time they are shown and stay, so a tab nobody opened costs nothing.
  const [seen, setSeen] = useState<ReadonlySet<CompareTab>>(() => new Set([view.tab]));
  useEffect(() => { setSeen((current) => (current.has(view.tab) ? current : new Set(current).add(view.tab))); }, [view.tab]);

  const same = a.digest !== null && a.digest === b.digest;
  const config = useMemo(() => diffConfig(a.config.config, b.config.config), [a, b]);
  const env = useMemo(() => diffEnv(a.config.config?.Env, b.config.config?.Env), [a, b]);
  const envChanges = useMemo(() => envRows(env).length, [env]);
  const sameEnv = unchangedEnv(a.config.config?.Env, b.config.config?.Env);
  const layers = useMemo(() => diffLayers(a.steps, b.steps), [a, b]);

  const allReady = states.length > 0 && states.every((s) => s.status === 'ready');
  const layersOf = useCallback((index: 0 | 1): Ready[] => pair.of[index].map((unit) => states[unit] as Ready), [pair, states]);
  const files = useMemo(() => {
    if (!allReady || same) return null;
    const side = (index: 0 | 1, loaded: LoadedImage, owners: OwnerStep[]) => ({
      layers: layersOf(index),
      digests: owners.map((owner) => owner.layer.digest),
      config: loaded.config.config,
    });
    return compareImages(side(0, a, ownersA), side(1, b, ownersB));
  }, [allReady, same, layersOf, a, b, ownersA, ownersB]);

  // What each image has installed, and what differs. Both need every layer.
  const packages = useMemo(() => {
    if (!allReady || same) return null;
    const [before, after] = [listPackages(layersOf(0)), listPackages(layersOf(1))];
    return { diff: comparePackages(before.packages, after.packages), os: [before.os, after.os] as const, notices: [...before.notices, ...after.notices] };
  }, [allReady, same, layersOf]);

  // Vulnerabilities: the scan of the image page, on both images.
  const sizes = useMemo(() => pair.units.map((unit) => unit.layer.size), [pair]);
  const { scan, start: startScan } = usePairScan(store, states, pair.of, sizes, a.private || b.private);
  const vulns = useMemo(() => (scan.status === 'done' ? diffFindings(scan.results[0].findings, scan.results[1].findings) : null), [scan]);
  const vulnCounts = useMemo(() => (vulns ? countChanges(vulns) : null), [vulns]);
  const worstNewLevel = useMemo(() => (vulns ? worstNew(vulns) : null), [vulns]);

  // Secrets: the environment and the build history need no layer; the files do.
  const baseSecrets = useMemo(() => {
    const side = (image: LoadedImage) => [...scanEnv(buildEnvHistory(image.steps, image.config.config?.Env)), ...scanHistory(image.config.history ?? [], image.steps)];
    return [side(a), side(b)] as const;
  }, [a, b]);
  const secrets = useMemo(() => {
    const side = (index: 0 | 1) => {
      if (!files) return sortFindings(baseSecrets[index]);
      const found = fileFindings(layersOf(index));
      return sortFindings([...baseSecrets[index], ...(found.length ? withPresence(found, files.trees[index]) : [])]);
    };
    return diffSecrets(side(0), side(1));
  }, [baseSecrets, files, layersOf]);
  const secretCounts = useMemo(() => countSecrets(secrets), [secrets]);

  const hints = useMemo(() => {
    const out: Hint[] = [];
    if (a.config.os !== b.config.os || a.config.architecture !== b.config.architecture) {
      out.push({ severity: 'warning', section: 'config', title: 'The two images are not the same platform', detail: 'Their files differ for that reason too.', diff: { before: `${a.config.os}/${a.config.architecture}`, after: `${b.config.os}/${b.config.architecture}` } });
    }
    out.push(...buildHints(config, env), ...(files ? fileHints(files.diff.files) : []), ...(packages ? packageHints(packages.diff, packages.os[0], packages.os[1]) : []));
    return out.map((hint, i) => ({ hint, i })).sort((x, y) => SEVERITY[x.hint.severity] - SEVERITY[y.hint.severity] || x.i - y.i).map(({ hint }) => hint);
  }, [a, b, config, env, files, packages]);

  const configChanges = config.filter((c) => !c.minor).length;
  const counts: Record<CompareTab, number | null> = {
    overview: null,
    layers: changedSteps(layers),
    files: files ? files.diff.files.length + files.diff.other.total : null,
    environment: envChanges,
    packages: packages ? packages.diff.changes.length : null,
    vulnerabilities: vulnCounts ? vulnCounts.new + vulnCounts.fixed : null,
    secrets: files ? secretCounts.new + secretCounts.gone : null,
    config: configChanges,
  };
  // What each number counts, said when the pointer rests on it.
  const countTitles: Partial<Record<CompareTab, (n: number) => string>> = {
    layers: (n) => plural(n, 'build step differs', 'build steps differ'),
    files: (n) => plural(n, 'file differs', 'files differ'),
    environment: (n) => plural(n, 'variable differs', 'variables differ'),
    packages: (n) => plural(n, 'package differs', 'packages differ'),
    vulnerabilities: (n) => `${plural(n, 'vulnerability', 'vulnerabilities')} new or fixed`,
    secrets: (n) => `${plural(n, 'secret', 'secrets')} new or gone`,
    config: (n) => plural(n, 'setting differs', 'settings differ'),
  };
  const tabItems: TabItem[] = COMPARE_TAB_IDS.map((id) => {
    const count = counts[id];
    return {
      id,
      label: TAB_INFO[id].label,
      icon: TAB_INFO[id].icon,
      ...(count == null ? {} : { count: count.toLocaleString(), countTitle: countTitles[id]?.(count) }),
    };
  });

  const size = sizeChange(a.layers.reduce((sum, l) => sum + l.size, 0), b.layers.reduce((sum, l) => sum + l.size, 0));
  const summary: SummaryItem[] = [
    {
      tab: 'layers', label: 'Layers', icon: TAB_INFO.layers.icon, tone: counts.layers ? 'attention' : 'success',
      text: counts.layers ? `${plural(counts.layers, 'step differs', 'steps differ')}` : 'Same build steps',
      detail: `${plural(pair.shared, 'layer is', 'layers are')} in both`,
    },
    // The size has no tab of its own: the card opens the layers, which is where it comes from.
    { tab: 'layers', label: 'Size', icon: <ArchiveIcon />, tone: size.tone, text: size.text, detail: size.detail },
    files
      ? {
        tab: 'files', label: 'Files', icon: TAB_INFO.files.icon, tone: files.diff.files.length ? 'attention' : 'neutral',
        text: plural(counts.files ?? 0, 'file differs', 'files differ'), detail: `${plural(files.diff.files.length, 'script or setting', 'scripts and settings')}`,
      }
      : { tab: 'files', label: 'Files', icon: TAB_INFO.files.icon, tone: 'neutral', text: 'Reading the layers', pending: true },
    {
      tab: 'environment', label: 'Environment', icon: TAB_INFO.environment.icon, tone: envChanges ? 'attention' : 'success',
      text: envChanges ? plural(envChanges, 'variable differs', 'variables differ') : 'Same variables', detail: `${plural(sameEnv, 'variable is', 'variables are')} the same`,
    },
    packages
      ? {
        tab: 'packages', label: 'Packages', icon: TAB_INFO.packages.icon, tone: packages.diff.changes.length ? 'attention' : 'success',
        text: packages.diff.changes.length ? plural(packages.diff.changes.length, 'package differs', 'packages differ') : packages.diff.same ? 'Same packages' : 'No packages listed',
        detail: packages.diff.changes.length || packages.diff.same ? `${plural(packages.diff.same, 'package is', 'packages are')} the same` : 'Neither image has a package database cargopeek reads',
      }
      : { tab: 'packages', label: 'Packages', icon: TAB_INFO.packages.icon, tone: 'neutral', text: 'Reading the layers', pending: true },
    vulnCounts
      ? {
        tab: 'vulnerabilities', label: 'Vulnerabilities', icon: TAB_INFO.vulnerabilities.icon, tone: vulnCounts.new ? 'danger' : vulnCounts.fixed ? 'success' : 'neutral',
        text: `${vulnCounts.new.toLocaleString()} new, ${vulnCounts.fixed.toLocaleString()} fixed`,
        detail: `${worstNewLevel ? `The worst new one is ${SEVERITY_LABEL[worstNewLevel].toLowerCase()}. ` : ''}${plural(vulnCounts.unchanged, 'vulnerability stays', 'vulnerabilities stay')}`,
      }
      : {
        tab: 'vulnerabilities', label: 'Vulnerabilities', icon: TAB_INFO.vulnerabilities.icon, tone: 'neutral', pending: scan.status === 'checking' || scan.status === 'reading',
        text: scan.status === 'idle' ? 'Not checked yet' : scan.status === 'off' ? 'Turned off' : scan.status === 'error' || scan.status === 'layer-error' ? 'Could not check' : 'Checking',
      },
    {
      tab: 'secrets', label: 'Secrets', icon: TAB_INFO.secrets.icon, tone: secretCounts.new ? 'danger' : secretCounts.gone ? 'success' : 'neutral', pending: !files,
      text: secretCounts.new || secretCounts.gone ? `${secretCounts.new.toLocaleString()} new, ${secretCounts.gone.toLocaleString()} gone` : files ? 'No change' : 'Reading the layers',
      detail: files ? (secretCounts.new || secretCounts.gone ? undefined : `${plural(secretCounts.same, 'secret is', 'secrets are')} in both`) : 'Files still to read',
    },
    {
      tab: 'config', label: 'Config', icon: TAB_INFO.config.icon, tone: configChanges ? 'attention' : 'success',
      text: configChanges ? plural(configChanges, 'setting differs', 'settings differ') : 'Same settings', detail: 'Entrypoint, command, user, ports, volumes',
    },
  ];

  if (same) {
    return (
      <div className="box">
        <p className="empty">Both references point to the same image (digest {a.digest?.slice(7, 19)}), so nothing differs.</p>
      </div>
    );
  }
  const shown = (id: CompareTab) => seen.has(id) || view.tab === id;
  const panel = (id: CompareTab, body: () => ReactNode) => (
    <section role="tabpanel" id={`panel-${id}`} aria-label={TAB_INFO[id].label} hidden={view.tab !== id}>
      {shown(id) && body()}
    </section>
  );
  return (
    <div className="pair-sections">
      {/* Every tab but the first two needs the layers, so they are read whichever tab is open. */}
      <LayersGate owners={pair.steps} store={store} states={states} active purpose="Comparing two tags" partial={(status) => status}>{() => null}</LayersGate>
      {reading && <LoadProgress owners={pair.steps} states={states} />}
      <div className="pair-actions">
        <CopyTextButton
          label="Copy as Markdown"
          fileName={markdownFile(from, to)}
          text={() => comparisonMarkdown({
            sides: [markdownSide(from, a), markdownSide(to, b)], hints, config, env, sameEnv,
            files, packages: packages?.diff ?? null, url: window.location.href,
          })}
        />
        <CopyButton text={window.location.href} label="Copy a link to this comparison" icon={<LinkIcon />} />
      </div>
      <TabBar tabs={tabItems} value={view.tab} onChange={(id) => setTab(id as CompareTab)} ariaLabel="Sections of the comparison" />
      {panel('overview', () => (
        <div className="pair-sections">
          <Hints hints={hints} pending={!files || !packages} onOpenFile={openFile} />
          <Summary items={summary} onOpen={setTab} />
          <Overview from={from} to={to} a={a} b={b} shared={pair.shared} />
        </div>
      ))}
      {panel('layers', () => <TagLayers diff={layers} from={from} to={to} />)}
      {panel('files', () => <TagFiles from={from} to={to} ownersA={ownersA} ownersB={ownersB} files={files} open={view.file} onOpen={(file) => setView({ tab: 'files', file })} />)}
      {panel('environment', () => <EnvSection env={env} same={sameEnv} />)}
      {panel('packages', () => (packages ? <TagPackages diff={packages.diff} notices={packages.notices} /> : <Waiting what="packages" />))}
      {panel('vulnerabilities', () => <TagVulns scan={scan} changes={vulns} onScan={startScan} canStart={pair.units.length > 0} from={from} to={to} />)}
      {panel('secrets', () => (
        <TagSecrets from={from} to={to} steps={[a.steps, b.steps]} changes={secrets} partial={!files} />
      ))}
      {panel('config', () => <ConfigSection changes={config} />)}
    </div>
  );
}
