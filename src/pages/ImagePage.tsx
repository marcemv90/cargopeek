import { ArrowSwitchIcon, CalendarIcon, DiffIcon, FileDirectoryIcon, GearIcon, HistoryIcon, LinkIcon, ListUnorderedIcon, LockIcon, PackageIcon, ShieldIcon, StackIcon, TagIcon, TerminalIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { LoadProgress } from '../components/LoadProgress';
import { PackagesTab } from '../components/PackagesTab';
import { SearchForm } from '../components/SearchForm';
import { SecretsTab } from '../components/SecretsTab';
import { TagsTab } from '../components/TagsTab';
import { VulnerabilitiesTab } from '../components/VulnerabilitiesTab';
import { CopyButton } from '../components/ui/CopyButton';
import { SelectMenu } from '../components/ui/SelectMenu';
import { BASE_LABEL, useBaseImages } from '../hooks/useBaseImages';
import { useDelayed } from '../hooks/useDelayed';
import { useLayerStore } from '../hooks/useLayerStore';
import { useVulnScan } from '../hooks/useVulnScan';
import type { OwnerStep } from '../hooks/useLayerStore';
import { buildEnvHistory } from '../lib/env';
import { formatSize, platformName } from '../lib/image';
import { listPackages } from '../lib/inventory';
import { loadImage } from '../lib/load';
import type { LoadedImage } from '../lib/load';
import { DOCKER_HUB, formatRef, parseRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { fileFindings, scanEnv, scanHistory } from '../lib/secrets';
import { TAB_IDS, readView, writeView } from '../lib/viewurl';
import type { Tab, ViewState } from '../lib/viewurl';
import { compareLink, imageLink, imageQuery } from '../links';
import { Home } from './Home';

const TAB_INFO: Record<Tab, { label: string; icon: ReactNode }> = {
  layers: { label: 'Layers', icon: <StackIcon /> },
  files: { label: 'Files', icon: <FileDirectoryIcon /> },
  compare: { label: 'Compare', icon: <DiffIcon /> },
  history: { label: 'History', icon: <HistoryIcon /> },
  environment: { label: 'Environment', icon: <TerminalIcon /> },
  packages: { label: 'Packages', icon: <ListUnorderedIcon /> },
  vulnerabilities: { label: 'Vulnerabilities', icon: <ShieldIcon /> },
  secrets: { label: 'Secrets', icon: <LockIcon /> },
  config: { label: 'Config', icon: <GearIcon /> },
  tags: { label: 'Tags', icon: <TagIcon /> },
};
const TABS = TAB_IDS.map((id) => ({ id, ...TAB_INFO[id] }));

// A layer already in the cache is read in a few milliseconds: the progress card
// only shows when the reading lasts longer than this.
const READING_DELAY = 300;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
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

  useEffect(() => {
    let stale = false;
    loadImage(image, wantedPlatform).then(
      (loaded) => { if (!stale) setState({ status: 'ready', loaded }); },
      (err: Error) => { if (!stale) setState({ status: 'error', message: err.message }); },
    );
    return () => { stale = true; };
  }, [image, wantedPlatform]);

  let body: ReactNode;
  if (state.status === 'loading') {
    body = <p className="status"><span className="spinner" /> Loading {formatRef(image)}...</p>;
  } else if (state.status === 'error') {
    body = <div className="error-box"><p>{state.message}</p></div>;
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
  // Without one it starts on the last layer against the one before it.
  const defaults = useMemo<ViewState>(() => ({
    tab: 'layers',
    files: { layer: null, path: '', file: null },
    compare: { from: Math.max(0, owners.length - 2), to: Math.max(0, owners.length - 1), open: null },
    history: { path: null },
  }), [owners]);
  const [initial] = useState(() => readView(params, owners, defaults));
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [filesView, setFilesView] = useState<FilesView>({ ...initial.files, query: '' });
  const [compareView, setCompareView] = useState<CompareView>({ ...initial.compare, status: 'all', query: '' });
  const [historyView, setHistoryView] = useState<HistoryView>({ query: '', path: initial.history.path });

  // The address follows the view, and the view follows the address when something
  // else changes it (back, forward, a pasted link). `synced` is the query that the
  // view is known to match: the one it wrote, or the one it last read.
  const search = params.toString();
  const searchNow = useRef(search);
  searchNow.current = search;
  const synced = useRef(search);
  useEffect(() => {
    if (search === synced.current) return;
    synced.current = search;
    const next = readView(new URLSearchParams(search), owners, defaults);
    setTab(next.tab);
    setFilesView((view) => ({ ...view, ...next.files }));
    setCompareView((view) => ({ ...view, ...next.compare }));
    setHistoryView((view) => ({ ...view, path: next.history.path }));
  }, [search, owners, defaults]);
  useEffect(() => {
    const view: ViewState = {
      tab,
      files: { layer: filesView.layer, path: filesView.path, file: filesView.file },
      compare: { from: compareView.from, to: compareView.to, open: compareView.open },
      history: { path: historyView.path },
    };
    const next = writeView(new URLSearchParams(searchNow.current), view, owners).toString();
    synced.current = next;
    if (next !== searchNow.current) navigate(imageQuery(new URLSearchParams(next)), { replace: true });
  }, [tab, filesView.layer, filesView.path, filesView.file, compareView.from, compareView.to, compareView.open, historyView.path, owners, navigate]);
  const envVars = useMemo(() => buildEnvHistory(steps, config.config?.Env), [steps, config]);
  const { store, states } = useLayerStore(image, owners);
  // What the config alone shows. The files add theirs once every layer is read.
  const baseSecrets = useMemo(() => [...scanEnv(envVars), ...scanHistory(config.history ?? [], steps)], [envVars, config, steps]);
  const fileSecrets = useMemo(() => {
    const ready = states.filter((s) => s.status === 'ready');
    return states.length > 0 && ready.length === states.length ? fileFindings(ready).length : null;
  }, [states]);
  // What is installed, once every layer is read (the Packages tab asks for them).
  const packages = useMemo(() => {
    const ready = states.filter((s) => s.status === 'ready');
    return states.length > 0 && ready.length === states.length ? listPackages(ready) : null;
  }, [states]);
  const bases = useBaseImages(image, layers, config.config?.Labels?.[BASE_LABEL]);
  const { scan, start: startScan } = useVulnScan(store, states);
  // Whatever asks for layers (a tab, the Layers timeline, the scan), the card
  // that shows the download is the same and is always here.
  const reading = useDelayed(states.some((s) => s.status === 'queued' || s.status === 'loading'), READING_DELAY);

  const size = layers.reduce((sum, l) => sum + l.size, 0);
  const ref = formatRef(image);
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

  return (
    <>
      <div className="image-title">
        <PackageIcon size={24} className="muted" />
        <h1>
          {image.registry !== DOCKER_HUB && <span className="registry">{image.registry}/</span>}
          <strong>{image.repo}</strong>
        </h1>
        {image.tag && <span className="label">{image.tag}</span>}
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
        <span>{layers.length} {layers.length === 1 ? 'layer' : 'layers'}</span>
        {created && <span><CalendarIcon size={16} />{created.toLocaleDateString()}</span>}
        {digest && <span className="mono" title={digest}>{digest.slice(7, 19)}</span>}
      </div>
      <div className="pull">
        <span className="prompt mono">$</span>
        <code>docker pull {ref}</code>
        <CopyButton text={`docker pull ${ref}`} label="Copy pull command" />
      </div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`} className="tab" onClick={() => setTab(t.id)}>
            <span className="tab-inner">
              {t.icon}
              {t.label}
              {t.id === 'layers' && <span className="counter">{owners.length}</span>}
              {t.id === 'environment' && <span className="counter">{envVars.length}</span>}
              {t.id === 'packages' && packages && <span className="counter">{packages.packages.length.toLocaleString()}</span>}
              {t.id === 'vulnerabilities' && scan.status === 'done' && <span className="counter">{scan.result.findings.length.toLocaleString()}</span>}
              {t.id === 'secrets' && fileSecrets !== null && <span className="counter">{(baseSecrets.length + fileSecrets).toLocaleString()}</span>}
            </span>
          </button>
        ))}
      </div>
      {reading && <div className="load-global"><LoadProgress owners={owners} states={states} /></div>}
      <section role="tabpanel" id="panel-layers" aria-labelledby="tab-layers" hidden={tab !== 'layers'}>
        <LayersTab steps={steps} store={store} states={states} bases={bases} image={image} onOpenLayer={openLayer} />
      </section>
      <section role="tabpanel" id="panel-files" aria-labelledby="tab-files" hidden={tab !== 'files'}>
        <FilesTab image={image} owners={owners} store={store} states={states} active={tab === 'files'} view={filesView} onView={setFilesView} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-compare" aria-labelledby="tab-compare" hidden={tab !== 'compare'}>
        <CompareTab image={image} owners={owners} store={store} states={states} active={tab === 'compare'} view={compareView} onView={setCompareView} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-history" aria-labelledby="tab-history" hidden={tab !== 'history'}>
        <HistoryTab image={image} owners={owners} store={store} states={states} active={tab === 'history'} bases={bases} view={historyView} onView={setHistoryView} />
      </section>
      <section role="tabpanel" id="panel-environment" aria-labelledby="tab-environment" hidden={tab !== 'environment'}>
        <EnvTab vars={envVars} />
      </section>
      <section role="tabpanel" id="panel-packages" aria-labelledby="tab-packages" hidden={tab !== 'packages'}>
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
      <section role="tabpanel" id="panel-vulnerabilities" aria-labelledby="tab-vulnerabilities" hidden={tab !== 'vulnerabilities'}>
        <VulnerabilitiesTab owners={owners} states={states} scan={scan} onScan={startScan} onOpenLayer={openLayer} />
      </section>
      <section role="tabpanel" id="panel-secrets" aria-labelledby="tab-secrets" hidden={tab !== 'secrets'}>
        <SecretsTab image={image} owners={owners} steps={steps} base={baseSecrets} store={store} states={states} active={tab === 'secrets'} onOpenLayer={openLayer} onHistory={openHistory} />
      </section>
      <section role="tabpanel" id="panel-config" aria-labelledby="tab-config" hidden={tab !== 'config'}>
        <ConfigTab config={config} />
      </section>
      <section role="tabpanel" id="panel-tags" aria-labelledby="tab-tags" hidden={tab !== 'tags'}>
        <TagsTab image={image} active={tab === 'tags'} />
      </section>
    </>
  );
}
