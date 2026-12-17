// "Packages" tab: everything the image says it has installed, from the dpkg, apk
// and rpm databases and the Python and npm metadata of every layer, with the layer
// that brought each one. The list can be saved as a CycloneDX software bill of
// materials. It needs every layer, read by the indexer the other tabs share.
import { DownloadIcon, ListUnorderedIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { formatSize } from '../lib/image';
import type { InstalledPackage, PackageList } from '../lib/inventory';
import type { LayerState, LayerStore } from '../lib/layer-store';
import type { PackageKind } from '../lib/packages';
import type { ImageRef } from '../lib/ref';
import { cycloneDx, sbomFileName } from '../lib/sbom';
import { LayerLink } from './LayerLink';
import { LayersGate } from './LayersGate';
import { hasNoGroup } from '../lib/jarname';
import { layerOptions } from './layerOptions';
import { NameGuess } from './NameGuess';
import { saveFile } from './ui/saveFile';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';

interface Props {
  image: ImageRef;
  // The manifest that was read and its platform, for the document that is saved.
  digest: string | null;
  platform: string | null;
  owners: OwnerStep[];
  store: LayerStore | null;
  states: readonly LayerState[];
  active: boolean;
  // What is installed, once every layer is read. The page computes it, because its
  // tab shows the count.
  list: PackageList | null;
  onOpenLayer: (index: number) => void;
}

export function PackagesTab({ image, digest, platform, owners, store, states, active, list, onOpenLayer }: Props) {
  return (
    <LayersGate owners={owners} store={store} states={states} active={active} purpose="Listing the packages">
      {() => (list ? <Report image={image} digest={digest} platform={platform} owners={owners} list={list} onOpenLayer={onOpenLayer} /> : null)}
    </LayersGate>
  );
}

const PAGE = 100;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const KIND_LABEL: Record<PackageKind, string> = {
  deb: 'deb', apk: 'apk', rpm: 'rpm', pypi: 'Python', npm: 'npm', maven: 'Java', go: 'Go', gem: 'Ruby', composer: 'PHP', nuget: '.NET',
};
const KINDS: PackageKind[] = ['deb', 'apk', 'rpm', 'pypi', 'npm', 'maven', 'go', 'gem', 'composer', 'nuget'];

const SORTS: MenuOption[] = [
  { value: 'name', label: 'Name', buttonLabel: <span><span className="muted">Sort:</span> Name</span> },
  { value: 'size', label: 'Largest first', buttonLabel: <span><span className="muted">Sort:</span> Largest first</span> },
  { value: 'layer', label: 'Layer', buttonLabel: <span><span className="muted">Sort:</span> Layer</span> },
];

const searchable = (p: InstalledPackage): string => [p.name, p.source, p.license, p.arch, p.path].filter(Boolean).join(' ').toLowerCase();

function sorted(packages: readonly InstalledPackage[], by: string): readonly InstalledPackage[] {
  if (by === 'size') return [...packages].sort((a, b) => (b.size ?? -1) - (a.size ?? -1));
  // Stable: inside a layer the list keeps its name order.
  if (by === 'layer') return [...packages].sort((a, b) => a.layer - b.layer);
  return packages;
}

function Report({ image, digest, platform, owners, list, onOpenLayer }: Omit<Props, 'store' | 'states' | 'active'> & { list: PackageList }) {
  const [text, setText] = useState('');
  const [kinds, setKinds] = useState<ReadonlySet<PackageKind>>(new Set());
  const [layer, setLayer] = useState('all');
  const [sort, setSort] = useState('name');

  const { packages } = list;
  const counts = useMemo(() => {
    const out: Partial<Record<PackageKind, number>> = {};
    for (const p of packages) out[p.kind] = (out[p.kind] ?? 0) + 1;
    return out;
  }, [packages]);
  const needle = text.trim().toLowerCase();
  const shown = useMemo(
    () => sorted(
      packages.filter((p) => (!kinds.size || kinds.has(p.kind)) && (layer === 'all' || p.layer === Number(layer)) && (!needle || searchable(p).includes(needle))),
      sort,
    ),
    [packages, kinds, layer, needle, sort],
  );
  const totalSize = useMemo(() => shown.reduce((sum, p) => sum + (p.size ?? 0), 0), [shown]);

  const layerMenu = useMemo(
    () => layerOptions(owners, [{ value: 'all', label: 'All layers', buttonLabel: <span><span className="muted">Layer:</span> All</span> }]),
    [owners],
  );
  const toggleKind = (kind: PackageKind) => setKinds((current) => {
    const next = new Set(current);
    if (!next.delete(kind)) next.add(kind);
    return next;
  });

  const save = () => {
    const bom = cycloneDx({ image, digest, platform, os: list.os, packages, layerDigests: owners.map((o) => o.layer.digest), timestamp: new Date().toISOString() });
    saveFile(sbomFileName(image), `${JSON.stringify(bom, null, 2)}\n`, 'application/vnd.cyclonedx+json');
  };

  return (
    <div>
      <div className="notes">
        <p className="muted">
          What the image says is installed: the packages of the dpkg, apk and rpm databases, the Python and npm packages that carry metadata, and the libraries that
          Java archives, Go programs and the like carry. A program a build step copied in with nothing of the kind has no record and is not listed.
        </p>
        {list.notices.map((notice) => <p key={notice} className="muted">{notice}</p>)}
      </div>
      {packages.length > 0 && (
        <div className="toolbar">
          <div className="input-wrap">
            <SearchIcon size={16} />
            <input className="input" type="search" placeholder="Filter by name, license or file" aria-label="Filter packages" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <SelectMenu ariaLabel="Layer" value={layer} options={layerMenu} searchable={owners.length > 8} onChange={setLayer} />
          <SelectMenu ariaLabel="Sort" value={sort} options={SORTS} onChange={setSort} />
        </div>
      )}
      {KINDS.filter((k) => counts[k]).length > 1 && (
        <div className="chips" role="group" aria-label="Type">
          {KINDS.filter((k) => counts[k]).map((k) => (
            <button key={k} className="chip" aria-pressed={kinds.has(k)} onClick={() => toggleKind(k)}>
              {KIND_LABEL[k]} <span className="count">{counts[k]!.toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
      <div className="box">
        <div className="box-head">
          <ListUnorderedIcon size={16} />
          <h2>
            {packages.length
              ? `${plural(shown.length, 'package', 'packages')}${shown.length < packages.length ? ` of ${packages.length.toLocaleString()}` : ''}`
              : 'No packages found'}
          </h2>
          {list.os?.name && <span className="muted">{list.os.name}</span>}
          {totalSize > 0 && <span className="muted" title="The installed size each package says it has, added up">{formatSize(totalSize)} installed</span>}
          <span className="spacer" />
          {packages.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={save} title="Every package of the image, as a CycloneDX 1.5 JSON file">
              <DownloadIcon size={16} /> Download SBOM
            </button>
          )}
        </div>
        {packages.length === 0 && (
          <p className="empty">
            This image has no package database cargopeek reads and no Python or npm package. An image built from scratch around a static binary looks like this.
          </p>
        )}
        {packages.length > 0 && shown.length === 0 && <p className="empty">No package matches.</p>}
        {shown.length > 0 && (
          <Table key={`${[...kinds].join()}|${layer}|${needle}|${sort}`} packages={shown} owners={owners} onOpenLayer={onOpenLayer} />
        )}
      </div>
    </div>
  );
}

function Table({ packages, owners, onOpenLayer }: { packages: readonly InstalledPackage[]; owners: OwnerStep[]; onOpenLayer: (index: number) => void }) {
  const [visible, setVisible] = useState(PAGE);
  const rows = packages.slice(0, visible);
  return (
    <>
      <div className="scroll">
        <table className="pkg-table">
          <thead>
            <tr>
              <th>Package</th>
              <th>Version</th>
              <th>Type</th>
              <th className="num">Size</th>
              <th>License</th>
              <th>Layer</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const owner = owners[p.layer];
              return (
                <tr key={`${p.kind}|${p.name}|${p.version}|${p.arch ?? ''}`}>
                  <td>
                    <span className="pkg-name">{p.name}</span>
                    {p.inferred && <span className="pkg-sub"><NameGuess grouped={!hasNoGroup(p)} /></span>}
                    {(p.arch || p.source) && (
                      <span className="pkg-sub">{[p.arch, p.source ? `from ${p.source}` : ''].filter(Boolean).join(', ')}</span>
                    )}
                  </td>
                  <td className="pkg-version"><code>{p.version}</code></td>
                  <td><span className="label" title={`Listed in /${p.path}`}>{KIND_LABEL[p.kind]}</span></td>
                  <td className="num">{p.size === undefined ? <span className="muted">-</span> : formatSize(p.size)}</td>
                  <td className="pkg-license">{p.license ?? <span className="muted">-</span>}</td>
                  <td className="pkg-layer">{owner && <LayerLink step={owner} onOpen={() => onOpenLayer(owner.layer.index)} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length < packages.length && (
        <div className="list-foot">
          <button className="btn" onClick={() => setVisible((v) => v + PAGE)}>Show {Math.min(PAGE, packages.length - rows.length)} more</button>
          <span>{rows.length.toLocaleString()} of {packages.length.toLocaleString()}</span>
        </div>
      )}
    </>
  );
}
