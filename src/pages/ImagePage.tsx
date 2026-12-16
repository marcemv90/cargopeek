import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ConfigTab } from '../components/ConfigTab';
import { FilesTab } from '../components/FilesTab';
import type { FilesView } from '../components/FilesTab';
import { LayersTab } from '../components/LayersTab';
import { SearchForm } from '../components/SearchForm';
import { TagsTab } from '../components/TagsTab';
import { formatSize, platformName } from '../lib/image';
import { loadImage } from '../lib/load';
import type { LoadedImage } from '../lib/load';
import { DOCKER_HUB, formatRef, parseRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { imageLink } from '../links';
import { Home } from './Home';

const TABS = ['layers', 'files', 'config', 'tags'] as const;
type Tab = (typeof TABS)[number];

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
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [tab, setTab] = useState<Tab>('layers');
  const [filesView, setFilesView] = useState<FilesView>({ layer: null, query: '', path: '' });

  useEffect(() => {
    let stale = false;
    loadImage(image, wantedPlatform).then(
      (loaded) => { if (!stale) setState({ status: 'ready', loaded }); },
      (err: Error) => { if (!stale) setState({ status: 'error', message: err.message }); },
    );
    return () => { stale = true; };
  }, [image, wantedPlatform]);

  const openLayer = (index: number) => {
    setFilesView((view) => ({ ...view, layer: index, query: '' }));
    setTab('files');
  };

  let body;
  if (state.status === 'loading') {
    body = <p className="muted">Loading {formatRef(image)}...</p>;
  } else if (state.status === 'error') {
    body = <p className="error">{state.message}</p>;
  } else {
    const { digest, layers, platforms, platform, config, steps } = state.loaded;
    const size = layers.reduce((sum, l) => sum + l.size, 0);
    body = (
      <>
        <header className="image">
          <h2>{image.registry === DOCKER_HUB ? '' : `${image.registry}/`}{image.repo}</h2>
          <p className="meta muted">
            <span>{image.tag || 'by digest'}</span>
            <span className="mono" title={digest || ''}>{(digest || '').slice(7, 19)}</span>
            <span>{formatSize(size)} compressed</span>
            <span>{layers.length} layers</span>
            <span>{config.created ? new Date(config.created).toLocaleDateString() : ''}</span>
            {platforms.length > 1 && platform ? (
              <select
                aria-label="Platform"
                value={platformName(platform.platform)}
                onChange={(e) => navigate(imageLink(formatRef(image), { platform: e.target.value }))}
              >
                {platforms.map((m) => <option key={m.digest}>{platformName(m.platform)}</option>)}
              </select>
            ) : (
              <span>{config.os}/{config.architecture}</span>
            )}
          </p>
          <code className="pull">docker pull {formatRef(image)}</code>
        </header>
        <div role="tablist">
          {TABS.map((name) => (
            <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
              {name[0].toUpperCase() + name.slice(1)}
            </button>
          ))}
        </div>
        <section role="tabpanel" hidden={tab !== 'layers'}>
          <LayersTab steps={steps} onOpenLayer={openLayer} />
        </section>
        <section role="tabpanel" hidden={tab !== 'files'}>
          <FilesTab image={image} steps={steps} active={tab === 'files'} view={filesView} onView={setFilesView} />
        </section>
        <section role="tabpanel" hidden={tab !== 'config'}>
          <ConfigTab config={config} />
        </section>
        <section role="tabpanel" hidden={tab !== 'tags'}>
          <TagsTab image={image} active={tab === 'tags'} />
        </section>
      </>
    );
  }

  return (
    <>
      <SearchForm initial={formatRef(image)} />
      {body}
    </>
  );
}
