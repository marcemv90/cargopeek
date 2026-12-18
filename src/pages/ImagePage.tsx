import { ArrowSwitchIcon, CalendarIcon, DiffIcon, EyeIcon, FileDirectoryIcon, GearIcon, HistoryIcon, LinkIcon, ListUnorderedIcon, LockIcon, PackageIcon, PinIcon, ShieldIcon, StackIcon, TagIcon, TerminalIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CompareTab } from '../components/CompareTab';
import type { CompareView } from '../components/CompareTab';
import { ConfigTab } from '../components/ConfigTab';
import { EnvTab } from '../components/EnvTab';
import { FilesTab } from '../components/FilesTab';
import type { FilesView } from '../components/FilesTab';
import { HistoryTab } from '../components/HistoryTab';
import type { HistoryView } from '../components/HistoryTab';
import { LayersTab } from '../components/LayersTab';
import { AccountChip } from '../components/AccountChip';
import { LoadError } from '../components/LoadError';
import { LoadProgress } from '../components/LoadProgress';
import { Overview } from '../components/Overview';
import { PackagesTab } from '../components/PackagesTab';
import { SearchForm } from '../components/SearchForm';
import { SecretsTab } from '../components/SecretsTab';
import { TagsTab } from '../components/TagsTab';
import { VulnerabilitiesTab } from '../components/VulnerabilitiesTab';
import { CopyButton } from '../components/ui/CopyButton';
import { PageTitle } from '../components/ui/PageTitle';
import { TabBar } from '../components/ui/TabBar';
import type { TabItem } from '../components/ui/TabBar';
import { SelectMenu } from '../components/ui/SelectMenu';
import { BASE_LABEL, useBaseImages } from '../hooks/useBaseImages';
import { useDelayed } from '../hooks/useDelayed';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useLayerStore } from '../hooks/useLayerStore';
import { useViewAddress } from '../hooks/useViewAddress';
import { useVulnScan } from '../hooks/useVulnScan';
import type { OwnerStep } from '../hooks/useLayerStore';
import { ApiError } from '../lib/api';
import { buildEnvHistory } from '../lib/env';
import { formatSize, platformName } from '../lib/image';
import { listPackages } from '../lib/inventory';
import { loadImage } from '../lib/load';
import type { LoadedImage } from '../lib/load';
import { signedInAs } from '../lib/login';
import { addRecent } from '../lib/recent';
import { DOCKER_HUB, formatRef, parseRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { fileFindings, scanEnv, scanHistory } from '../lib/secrets';
import { TAB_IDS, overlayKeys, readView, writeView } from '../lib/viewurl';
import type { Tab, ViewState } from '../lib/viewurl';
import { compareLink, imageLink, imageQuery } from '../links';
import { Home } from './Home';
import { plural } from '../lib/plural';

const TAB_INFO: Record<Tab, { label: string; icon: ReactNode }> = {
  overview: { label: 'Overview', icon: <EyeIcon /> },
  layers: { label: 'Layers', icon: <StackIcon /> },
  files: { label: 'Files', icon: <FileDirectoryIcon /> },
  compare: { label: 'Layer diff', icon: <DiffIcon /> },
  history: { label: 'History', icon: <HistoryIcon /> },
  environment: { label: 'Environment', icon: <TerminalIcon /> },
  packages: { label: 'Packages', icon: <ListUnorderedIcon /> },
  vulnerabilities: { label: 'Vulnerabilities', icon: <ShieldIcon /> },
  secrets: { label: 'Secrets', icon: <LockIcon /> },
  config: { label: 'Config', icon: <GearIcon /> },
  tags: { label: 'Tags', icon: <TagIcon /> },
};

// A layer already in the cache is read in a few milliseconds: the progress card
// only shows when the reading lasts longer than this.
const READING_DELAY = 300;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; loaded: LoadedImage };

export function ImagePage() {
  const [params] = useSearchParams();
  const raw = params.get('ref') ?? '';
  const image = useMemo(() => parseRef(raw), [raw]);
  if (!image) return <Home />;
  const platform = params.get('platform');
  // A new image or platform starts from scratch, like loading a new page.
  return <ImageView key={`${formatRef(image)}|${platform ?? ''}`} image={image} wantedPlatform={platform} />;
}

function ImageView({ image, wantedPlatform }: { image: ImageRef; wantedPlatform: string | null }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  // "Try again" asks the registry once more.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    loadImage(image, wantedPlatform).then(
      (loaded) => {
        if (stale) return;
        setState({ status: 'ready', loaded });
        // An image opened with an account typed in the page is not written down anywhere.
        if (signedInAs(image.registry) === undefined) addRecent(formatRef(image));
      },
      (err: Error) => { if (!stale) setState({ status: 'error', message: err.message, code: err instanceof ApiError ? err.code : undefined }); },
    );
    return () => { stale = true; };
  }, [image, wantedPlatform, attempt]);

  let body: ReactNode;
  if (state.status === 'loading') {
    body = <><PageTitle text={formatRef(image)} /><p className="status"><span className="spinner" /> Loading {formatRef(image)}...</p></>;
  } else if (state.status === 'error') {
    body = (
      <>
        <PageTitle text={formatRef(image)} />
        <LoadError message={state.message} code={state.code} registry={image.registry} onRetry={() => { setState({ status: 'loading' }); setAttempt((n) => n + 1); }} />
      </>
    );
  } else {
    body = <ImageContent image={image} loaded={state.loaded} />;
  }

  return (
    <>
      <SearchForm initial={formatRef(image)} compact />
      {body}
    </>
  );
}

function ImageContent({ image, loaded }: { image: ImageRef; loaded: LoadedImage }) {
  const navigate = useNavigate();
  const { digest, layers, platforms, platform, config, steps } = loaded;
  const [params] = useSearchParams();
  const owners = useMemo(() => steps.filter((s): s is OwnerStep => s.layer !== null), [steps]);
  // The view starts from the address, so a link opens what it was copied from.
  // Without one it starts on the overview, and the layer diff on the last layer against the one before it.
  const defaults = useMemo<ViewState>(() => ({
    tab: 'overview',
    files: { layer: null, path: '', file: null },
    compare: { from: Math.max(0, owners.length - 2), to: Math.max(0, owners.length - 1), open: null },
    history: { path: null },
    secrets: null,
  }), [owners]);
  const [initial] = useState(() => readView(params, owners, defaults));
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [filesView, setFilesView] = useState<FilesView>({ ...initial.files, query: '' });
  const [compareView, setCompareView] = useState<CompareView>({ ...initial.compare, status: 'all', query: '' });
  const [historyView, setHistoryView] = useState<HistoryView>({ query: '', path: initial.history.path });
  // The file a finding opened in the viewer: in the address, so Back closes it.
  const [secretsOpen, setSecretsOpen] = useState(initial.secrets);

  // The address follows the view, a history entry per place the user goes to, and the
  // view follows the address when something else changes it (Back, Forward, a pasted
  // link). What the address holds is memoised so that typing in a filter is not a move.
  const view = useMemo<ViewState>(() => ({
    tab,
    files: { layer: filesView.layer, path: filesView.path, file: filesView.file },
    compare: { from: compareView.from, to: compareView.to, open: compareView.open },
    history: { path: historyView.path },
    secrets: secretsOpen,
  }), [tab, filesView.layer, filesView.path, filesView.file, compareView.from, compareView.to, compareView.open, historyView.path, secretsOpen]);
  useViewAddress({
    view,
    read: (query) => readView(query, owners, defaults),
    write: (next, query) => writeView(query, next, owners),
    to: imageQuery,
    overlays: overlayKeys,
    apply: (next) => {
      setTab(next.tab);
      setFilesView((current) => ({ ...current, ...next.files }));
      setCompareView((current) => ({ ...current, ...next.compare }));
      setHistoryView((current) => ({ ...current, path: next.history.path }));
      setSecretsOpen(next.secrets);
    },
  });
  const envVars = useMemo(() => buildEnvHistory(steps, config.config?.Env), [steps, config]);
  const { store, states } = useLayerStore(image, owners);
  // What the config alone shows. The files add theirs once every layer is read.
  const baseSecrets = useMemo(() => [...scanEnv(envVars), ...scanHistory(config.history ?? [], steps)], [envVars, config, steps]);
  const fileSecretList = useMemo(() => {
    const ready = states.filter((s) => s.status === 'ready');
    return states.length > 0 && ready.length === states.length ? fileFindings(ready) : null;
  }, [states]);
  const fileSecrets = fileSecretList?.length ?? null;
  // What the Overview says about secrets: everything so far, which is all of it once the files are read.
  const allSecrets = useMemo(() => [...baseSecrets, ...(fileSecretList ?? [])], [baseSecrets, fileSecretList]);
  // What is installed, once every layer is read (the Packages tab asks for them).
  const packages = useMemo(() => {
    const ready = states.filter((s) => s.status === 'ready');
    return states.length > 0 && ready.length === states.length ? listPackages(ready) : null;
  }, [states]);
  const bases = useBaseImages(image, layers, config.config?.Labels?.[BASE_LABEL]);
  const { scan, start: startScan } = useVulnScan(store, states, useMemo(() => owners.map((o) => o.layer.size), [owners]), loaded.private);
  // Whatever asks for layers (a tab, the Layers timeline, the scan), the card
  // that shows the download is the same and is always here.
  const reading = useDelayed(states.some((s) => s.status === 'queued' || s.status === 'loading'), READING_DELAY);

  const size = layers.reduce((sum, l) => sum + l.size, 0);
  const ref = formatRef(image);
  // Each place in the history has its own name: the image and the tab in view.
  useDocumentTitle(`${ref} - ${TAB_INFO[tab].label}`);
  // Reproducible builds set the date to the epoch, which says nothing.
  const date = config.created ? new Date(config.created) : null;
  const created = date && date.getFullYear() >= 1980 ? date : null;
  const platformOptions = platforms.map((m) => ({ value: platformName(m.platform), label: platformName(m.platform) }));

  const openLayer = (index: number) => {
    setFilesView((view) => ({ ...view, layer: index, query: '' }));
    setTab('files');
  };

  const openHistory = (path: string) => {
    setHistoryView((view) => ({ ...view, path }));
    setTab('history');
  };

  // What each tab counts, once it is known.
  const counts: Partial<Record<Tab, number | null>> = {
    layers: owners.length,
    environment: envVars.length,
    packages: packages?.packages.length ?? null,
    vulnerabilities: scan.status === 'done' ? scan.result.findings.length : null,
    secrets: fileSecrets === null ? null : baseSecrets.length + fileSecrets,
  };
  // What each number counts, said when the pointer rests on it.
  const countTitles: Partial<Record<Tab, (n: number) => string>> = {
    layers: (n) => `${plural(n, 'layer', 'layers')} in ${plural(steps.length, 'build step', 'build steps')}`,
    environment: (n) => plural(n, 'variable', 'variables'),
    packages: (n) => plural(n, 'package', 'packages'),
    vulnerabilities: (n) => plural(n, 'known vulnerability', 'known vulnerabilities'),
    secrets: (n) => plural(n, 'possible secret', 'possible secrets'),
  };
  const tabItems: TabItem[] = TAB_IDS.map((id) => {
    const count = counts[id];
    return {
      id,
      label: TAB_INFO[id].label,
      icon: TAB_INFO[id].icon,
      ...(count == null ? {} : { count: count.toLocaleString(), countTitle: countTitles[id]?.(count) }),
    };
  });

  return (
    <>
      <div className="image-title">
        <PackageIcon size={24} className="muted" />
        <h1>
          {image.registry !== DOCKER_HUB && <span className="registry">{image.registry}/</span>}
          <strong>{image.repo}</strong>
        </h1>
        {image.tag && <span className="label">{image.tag}</span>}
        <AccountChip registry={image.registry} />
        <Link className="btn btn-sm title-action" to={compareLink(ref, null, platform && platforms.length > 1 ? { platform: platformName(platform.platform) } : {})}>
          <ArrowSwitchIcon size={16} /> Compare with another tag
        </Link>
        {/* The address is the view: the tab, layer, folder or file in view. */}
        <CopyButton text={window.location.href} label="Copy a link to this view" icon={<LinkIcon />} />
      </div>
      <div className="image-meta">
        {platforms.length > 1 && platform ? (
          <SelectMenu
            ariaLabel="Platform"
            value={platformName(platform.platform)}
            options={platformOptions}
            onChange={(value) => navigate(imageLink(ref, { platform: value }))}
          />
        ) : (
          <span>{config.os}/{config.architecture}</span>
        )}
        <span>{formatSize(size)} compressed</span>
        <span title="A layer is what a build step writes to the filesystem. Steps that only set metadata (ENV, CMD, LABEL...) write none.">
          {plural(layers.length, 'layer', 'layers')}{steps.length !== layers.length && `, ${plural(steps.length, 'step', 'steps')}`}
        </span>
        {created && <span><CalendarIcon size={16} />{created.toLocaleDateString()}</span>}
        {digest && <span className="mono" title={digest}>{digest.slice(7, 19)}</span>}
      </div>
      <div className="pull">
        <span className="prompt mono">$</span>
        <code>docker pull {ref}</code>
        <CopyButton text={`docker pull ${ref}`} label="Copy pull command" />
        {/* The digest of what was read: the same bytes whatever the tag becomes. Not offered when the address already has one. */}
        {digest && !image.digest && (
          <CopyButton
            text={`docker pull ${formatRef({ ...image, digest })}`}
            label={`Copy the pull command pinned to this digest (${digest.slice(7, 19)})${platforms.length > 1 && platform ? `, for ${platformName(platform.platform)} only` : ''}`}
            icon={<PinIcon />}
          />
        )}
      </div>
      <TabBar tabs={tabItems} value={tab} onChange={(id) => setTab(id as Tab)} ariaLabel="Sections of the image" />
      {reading && <div className="load-global"><LoadProgress owners={owners} states={states} /></div>}
      <section role="tabpanel" id="panel-overview" aria-label="Overview" hidden={tab !== 'overview'}>
        <Overview
          image={image}
          config={config}
          steps={steps}
          owners={owners}
          store={store}
          states={states}
          active={tab === 'overview'}
          created={created}
          secrets={allSecrets}
          filesRead={fileSecretList !== null || owners.length === 0}
          packages={packages}
          scan={scan}
          info={TAB_INFO}
          onOpen={setTab}
        />
      </section>
      <section role="tabpanel" id="panel-layers" aria-label="Layers" hidden={tab !== 'layers'}>
        <LayersTab steps={steps} store={store} states={states} bases={bases} image={image} onOpenLayer={openLayer} />
      </section>
      <section role="tabpanel" id="panel-files" aria-label="Files" hidden={tab !== 'files'}>
        <FilesTab image={image} owners={owners} store={store} states={states} active={tab === 'files'} view={filesView} onView={setFilesView} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-compare" aria-label="Layer diff" hidden={tab !== 'compare'}>
        <CompareTab image={image} owners={owners} store={store} states={states} active={tab === 'compare'} view={compareView} onView={setCompareView} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-history" aria-label="History" hidden={tab !== 'history'}>
        <HistoryTab image={image} owners={owners} store={store} states={states} active={tab === 'history'} bases={bases} view={historyView} onView={setHistoryView} />
      </section>
      <section role="tabpanel" id="panel-environment" aria-label="Environment" hidden={tab !== 'environment'}>
        <EnvTab vars={envVars} secrets={baseSecrets} />
      </section>
      <section role="tabpanel" id="panel-packages" aria-label="Packages" hidden={tab !== 'packages'}>
        <PackagesTab
          image={image}
          digest={digest}
          platform={platform ? platformName(platform.platform) : null}
          owners={owners}
          store={store}
          states={states}
          active={tab === 'packages'}
          list={packages}
          onOpenLayer={openLayer}
        />
      </section>
      <section role="tabpanel" id="panel-vulnerabilities" aria-label="Vulnerabilities" hidden={tab !== 'vulnerabilities'}>
        <VulnerabilitiesTab owners={owners} scan={scan} bases={bases} image={image} onScan={startScan} onOpenLayer={openLayer} />
      </section>
      <section role="tabpanel" id="panel-secrets" aria-label="Secrets" hidden={tab !== 'secrets'}>
        <SecretsTab image={image} owners={owners} steps={steps} base={baseSecrets} store={store} states={states} active={tab === 'secrets'} open={secretsOpen} onOpen={setSecretsOpen} onOpenLayer={openLayer} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-config" aria-label="Config" hidden={tab !== 'config'}>
        <ConfigTab config={config} onEnvironment={() => setTab('environment')} />
      </section>
      <section role="tabpanel" id="panel-tags" aria-label="Tags" hidden={tab !== 'tags'}>
        <TagsTab image={image} active={tab === 'tags'} />
      </section>
    </>
  );
}
