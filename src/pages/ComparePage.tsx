// Two tags of one image side by side: what changed in how the image starts, in
// its environment and in the scripts and configuration it carries. The things
// that break a deployment without the release notes saying so.
import { ArrowSwitchIcon, DiffIcon, LinkIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ConfigSection, EnvSection, Hints, Overview } from '../components/TagSections';
import { LoadProgress } from '../components/LoadProgress';
import { TagFiles } from '../components/TagFiles';
import { TagPackages } from '../components/TagPackages';
import { TagPicker } from '../components/TagPicker';
import { CopyButton } from '../components/ui/CopyButton';
import { CopyTextButton } from '../components/ui/CopyTextButton';
import { useDelayed } from '../hooks/useDelayed';
import { useUnitStore } from '../hooks/useLayerStore';
import type { OwnerStep } from '../hooks/useLayerStore';
import { platformName } from '../lib/image';
import { compareImages, fileHints } from '../lib/imagediff';
import { listPackages } from '../lib/inventory';
import { loadImage } from '../lib/load';
import type { LoadedImage } from '../lib/load';
import { comparisonMarkdown } from '../lib/markdown';
import type { MarkdownSide } from '../lib/markdown';
import { pairLayers } from '../lib/pair';
import { comparePackages, packageHints } from '../lib/pkgdiff';
import { formatRef, parseRef } from '../lib/ref';
import type { ImageRef } from '../lib/ref';
import { buildHints, diffConfig, diffEnv } from '../lib/tagdiff';
import type { Hint } from '../lib/tagdiff';
import { pathParam } from '../lib/viewurl';
import { compareLink, compareQuery, imageLink } from '../links';
import { Home } from './Home';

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
    </div>
  );
}

// Only the first tag is known: ask for the other.
function ChooseTag({ from, platform }: { from: ImageRef; platform: string | null }) {
  const navigate = useNavigate();
  const [picking, setPicking] = useState(true);
  return (
    <>
      <Title from={from} />
      <div className="box">
        <div className="box-body">
          <p>Pick the tag to compare <code>{formatRef(from)}</code> with.</p>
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
  | { status: 'error'; message: string }
  | { status: 'ready'; a: LoadedImage; b: LoadedImage };

function PairView({ from, to, platform }: { from: ImageRef; to: ImageRef; platform: string | null }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let stale = false;
    const load = async (image: ImageRef, wanted: string | null) => {
      try {
        return await loadImage(image, wanted);
      } catch (err) {
        throw new Error(`${formatRef(image)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    (async () => {
      const a = await load(from, platform);
      // The same platform on both sides, or the files would differ for no reason.
      const b = await load(to, a.platform ? platformName(a.platform.platform) : platform);
      if (!stale) setState({ status: 'ready', a, b });
    })().catch((err: Error) => { if (!stale) setState({ status: 'error', message: err.message }); });
    return () => { stale = true; };
  }, [from, to, platform]);

  return (
    <>
      <Title from={from} />
      <Sides from={from} to={to} platform={platform} />
      {state.status === 'loading' && <p className="status"><span className="spinner" /> Loading {formatRef(from)} and {formatRef(to)}...</p>}
      {state.status === 'error' && <div className="error-box"><p>{state.message}</p></div>}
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
      <Link className="mono pair-ref" to={imageLink(formatRef(image))}>{formatRef(image)}</Link>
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
const markdownFile = (from: ImageRef, to: ImageRef): string =>
  `${`${from.repo}-${from.tag ?? 'digest'}-${to.tag ?? 'digest'}`.replace(/[^\w.-]+/g, '-')}.md`;

function Compared({ from, to, a, b }: { from: ImageRef; to: ImageRef; a: LoadedImage; b: LoadedImage }) {
  const ownersA = useMemo(() => a.steps.filter((s): s is OwnerStep => s.layer !== null), [a]);
  const ownersB = useMemo(() => b.steps.filter((s): s is OwnerStep => s.layer !== null), [b]);
  const pair = useMemo(() => pairLayers({ image: from, owners: ownersA }, { image: to, owners: ownersB }), [from, to, ownersA, ownersB]);
  // One store for both images: a layer they share is read once.
  const { store, states } = useUnitStore(pair.units);
  const reading = useDelayed(states.some((s) => s.status === 'queued' || s.status === 'loading'), READING_DELAY);

  // The file whose diff is open: opened from the list of files or from a hint. It is
  // in the address (`file`), so a link opens it, and the address follows it.
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [openFile, setOpenFile] = useState<string | null>(() => pathParam(params.get('file')));
  const search = params.toString();
  const searchNow = useRef(search);
  searchNow.current = search;
  const synced = useRef(search);
  useEffect(() => {
    if (search === synced.current) return;
    synced.current = search;
    setOpenFile(pathParam(new URLSearchParams(search).get('file')));
  }, [search]);
  useEffect(() => {
    const next = new URLSearchParams(searchNow.current);
    if (openFile) next.set('file', openFile);
    else next.delete('file');
    synced.current = next.toString();
    if (synced.current !== searchNow.current) navigate(compareQuery(next), { replace: true });
  }, [openFile, navigate]);
  const same = a.digest !== null && a.digest === b.digest;
  const config = useMemo(() => diffConfig(a.config.config, b.config.config), [a, b]);
  const env = useMemo(() => diffEnv(a.config.config?.Env, b.config.config?.Env), [a, b]);

  const allReady = states.length > 0 && states.every((s) => s.status === 'ready');
  const files = useMemo(() => {
    if (!allReady || same) return null;
    const side = (index: 0 | 1, loaded: LoadedImage, owners: OwnerStep[]) => {
      const units = pair.of[index];
      return {
        layers: units.map((unit) => states[unit] as Extract<typeof states[number], { status: 'ready' }>),
        digests: owners.map((owner) => owner.layer.digest),
        config: loaded.config.config,
      };
    };
    return compareImages(side(0, a, ownersA), side(1, b, ownersB));
  }, [allReady, same, states, pair, a, b, ownersA, ownersB]);

  // What each image has installed, and what differs. Both need every layer.
  const packages = useMemo(() => {
    if (!allReady || same) return null;
    const side = (index: 0 | 1) => listPackages(pair.of[index].map((unit) => states[unit] as Extract<typeof states[number], { status: 'ready' }>));
    const [before, after] = [side(0), side(1)];
    return { diff: comparePackages(before.packages, after.packages), os: [before.os, after.os] as const, notices: [...before.notices, ...after.notices] };
  }, [allReady, same, states, pair]);

  const hints = useMemo(() => {
    const out: Hint[] = [];
    if (a.config.os !== b.config.os || a.config.architecture !== b.config.architecture) {
      out.push({ severity: 'warning', section: 'config', title: 'The two images are not the same platform', detail: 'Their files differ for that reason too.', diff: { before: `${a.config.os}/${a.config.architecture}`, after: `${b.config.os}/${b.config.architecture}` } });
    }
    out.push(...buildHints(config, env), ...(files ? fileHints(files.diff.files) : []), ...(packages ? packageHints(packages.diff, packages.os[0], packages.os[1]) : []));
    return out.map((hint, i) => ({ hint, i })).sort((x, y) => SEVERITY[x.hint.severity] - SEVERITY[y.hint.severity] || x.i - y.i).map(({ hint }) => hint);
  }, [a, b, config, env, files, packages]);

  if (same) {
    return (
      <div className="box">
        <p className="empty">Both references point to the same image (digest {a.digest?.slice(7, 19)}), so nothing differs.</p>
      </div>
    );
  }
  return (
    <div className="pair-sections">
      {reading && <LoadProgress owners={pair.steps} states={states} />}
      <div className="pair-actions">
        <CopyTextButton
          label="Copy as Markdown"
          fileName={markdownFile(from, to)}
          text={() => comparisonMarkdown({
            sides: [markdownSide(from, a), markdownSide(to, b)], hints, config, env, sameEnv: unchangedEnv(a.config.config?.Env, b.config.config?.Env),
            files, packages: packages?.diff ?? null, url: window.location.href,
          })}
        />
        <CopyButton text={window.location.href} label="Copy a link to this comparison" icon={<LinkIcon />} />
      </div>
      <Hints hints={hints} pending={!files || !packages} onOpenFile={setOpenFile} />
      <Overview from={from} to={to} a={a} b={b} shared={pair.shared} />
      <ConfigSection changes={config} />
      <EnvSection env={env} same={unchangedEnv(a.config.config?.Env, b.config.config?.Env)} />
      {packages && <TagPackages diff={packages.diff} notices={packages.notices} />}
      <TagFiles from={from} to={to} ownersA={ownersA} ownersB={ownersB} pair={pair} store={store} states={states} files={files} open={openFile} onOpen={setOpenFile} />
    </div>
  );
}
