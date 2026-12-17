// What the image page shows, as the query of its address: the tab, and for the tabs
// that have one the layer, folder, file or path in view. A link to the page then
// opens the same view, and the back button and a reload keep it. Framework-free.
//
// A layer is written as the number of the build step that made it, the number its
// badge shows, not its position among the layers. Everything that comes from the
// address is checked before it is used: a tab must be one we have, a layer one the
// image has, and a path is only ever looked up in the filesystem of the image.

export const TAB_IDS = [
  'layers', 'files', 'compare', 'history', 'environment', 'packages', 'vulnerabilities', 'secrets', 'config', 'tags',
] as const;
export type Tab = (typeof TAB_IDS)[number];

export interface ViewState {
  tab: Tab;
  // Index of the layer whose changes are listed, or null for the merged filesystem;
  // the folder shown there and the file opened in the viewer.
  files: { layer: number | null; path: string; file: string | null };
  // Layer indexes: the state after `from` against the state after `to`; the path
  // whose diff is open.
  compare: { from: number; to: number; open: string | null };
  history: { path: string | null };
}

// The parameters this module owns. Any other (`ref`, `platform`) is left alone.
const KEYS = ['tab', 'layer', 'dir', 'file', 'from', 'to', 'diff', 'path'] as const;

interface Numbered { number: number }

// The layer a step number names, or null.
function layerOf(value: string | null, steps: readonly Numbered[]): number | null {
  if (value === null || !/^\d{1,6}$/.test(value)) return null;
  const index = steps.findIndex((s) => s.number === Number(value));
  return index === -1 ? null : index;
}

// A path as written in the address: no leading slash, never empty.
export const pathParam = (value: string | null): string | null => {
  const path = value?.replace(/^\/+/, '') ?? '';
  return path ? path : null;
};

// The view an address asks for, over `defaults` for what it does not say or says
// wrongly.
export function readView(params: URLSearchParams, steps: readonly Numbered[], defaults: ViewState): ViewState {
  const tab = TAB_IDS.find((id) => id === params.get('tab')) ?? 'layers';
  return {
    tab,
    files: {
      layer: layerOf(params.get('layer'), steps),
      path: pathParam(params.get('dir')) ?? '',
      file: pathParam(params.get('file')),
    },
    compare: {
      from: layerOf(params.get('from'), steps) ?? defaults.compare.from,
      to: layerOf(params.get('to'), steps) ?? defaults.compare.to,
      open: pathParam(params.get('diff')),
    },
    history: { path: pathParam(params.get('path')) },
  };
}

// The address of a view: the parameters of `params` that are not ours, then the
// tab (left out for the first one) and the state of that tab alone.
export function writeView(params: URLSearchParams, view: ViewState, steps: readonly Numbered[]): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of KEYS) out.delete(key);
  const number = (index: number): string | null => (steps[index] ? String(steps[index].number) : null);
  const set = (key: string, value: string | null) => { if (value) out.set(key, value); };

  if (view.tab !== 'layers') out.set('tab', view.tab);
  if (view.tab === 'files') {
    const { layer, path, file } = view.files;
    if (layer !== null) set('layer', number(layer));
    else {
      set('dir', path);
      set('file', file);
    }
  } else if (view.tab === 'compare') {
    set('from', number(view.compare.from));
    set('to', number(view.compare.to));
    set('diff', view.compare.open);
  } else if (view.tab === 'history') {
    set('path', view.history.path);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The tag comparison page: its tab, and the file whose diff is open in the Files tab.

export const COMPARE_TAB_IDS = ['overview', 'layers', 'files', 'environment', 'packages', 'vulnerabilities', 'secrets', 'config'] as const;
export type CompareTab = (typeof COMPARE_TAB_IDS)[number];

export interface CompareView {
  tab: CompareTab;
  file: string | null;
}

// The parameters the comparison page owns. `from`, `to` and `platform` are not ours.
const COMPARE_KEYS = ['tab', 'file'] as const;

// A link that names a file and no tab (written before the tabs) opens the Files tab.
export function readCompareView(params: URLSearchParams): CompareView {
  const file = pathParam(params.get('file'));
  const named = COMPARE_TAB_IDS.find((id) => id === params.get('tab'));
  const tab = named ?? (file ? 'files' : 'overview');
  return { tab, file: tab === 'files' ? file : null };
}

// The first tab and a closed file are left out, like the image page does.
export function writeCompareView(params: URLSearchParams, view: CompareView): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of COMPARE_KEYS) out.delete(key);
  if (view.tab !== 'overview') out.set('tab', view.tab);
  if (view.tab === 'files' && view.file) out.set('file', view.file);
  return out;
}
