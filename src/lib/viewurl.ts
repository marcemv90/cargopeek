// What the image page shows, as the query of its address: the tab, and for the tabs
// that have one the layer, folder, file or path in view. A link to the page then
// opens the same view, the back button walks back through the views and a reload keeps
// the one in view. Framework-free.
//
// A layer is written as the number of the build step that made it, the number its
// badge shows, not its position among the layers. Everything that comes from the
// address is checked before it is used: a tab must be one we have, a layer one the
// image has, and a path is only ever looked up in the filesystem of the image.

export const TAB_IDS = [
  'overview', 'layers', 'files', 'compare', 'history', 'environment', 'packages', 'vulnerabilities', 'secrets', 'config', 'tags',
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
  // The file a finding points at, open in the viewer: the layer whose copy it is, its
  // path and the line to mark (0 for none).
  secrets: { layer: number; path: string; line: number } | null;
}

// The parameters this module owns. Any other (`ref`, `platform`) is left alone.
const KEYS = ['tab', 'layer', 'dir', 'file', 'line', 'from', 'to', 'diff', 'path'] as const;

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

// A line number as written in the address: a whole number, 0 for none.
const lineOf = (value: string | null): number => (value !== null && /^\d{1,7}$/.test(value) ? Number(value) : 0);

// The view an address asks for, over `defaults` for what it does not say or says
// wrongly. Each tab reads its own parameters only: a `layer` that opens a file in the
// Secrets tab is not the layer the Files tab lists.
export function readView(params: URLSearchParams, steps: readonly Numbered[], defaults: ViewState): ViewState {
  const tab = TAB_IDS.find((id) => id === params.get('tab')) ?? 'overview';
  const secretLayer = tab === 'secrets' ? layerOf(params.get('layer'), steps) : null;
  const secretPath = tab === 'secrets' ? pathParam(params.get('file')) : null;
  return {
    tab,
    files: tab === 'files'
      ? { layer: layerOf(params.get('layer'), steps), path: pathParam(params.get('dir')) ?? '', file: pathParam(params.get('file')) }
      : defaults.files,
    compare: {
      from: (tab === 'compare' ? layerOf(params.get('from'), steps) : null) ?? defaults.compare.from,
      to: (tab === 'compare' ? layerOf(params.get('to'), steps) : null) ?? defaults.compare.to,
      open: tab === 'compare' ? pathParam(params.get('diff')) : null,
    },
    history: { path: tab === 'history' ? pathParam(params.get('path')) : null },
    secrets: secretLayer !== null && secretPath !== null ? { layer: secretLayer, path: secretPath, line: lineOf(params.get('line')) } : null,
  };
}

// The address of a view: the parameters of `params` that are not ours, then the
// tab (left out for the first one) and the state of that tab alone.
export function writeView(params: URLSearchParams, view: ViewState, steps: readonly Numbered[]): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of KEYS) out.delete(key);
  const number = (index: number): string | null => (steps[index] ? String(steps[index].number) : null);
  const set = (key: string, value: string | null) => { if (value) out.set(key, value); };

  if (view.tab !== 'overview') out.set('tab', view.tab);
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
  } else if (view.tab === 'secrets' && view.secrets) {
    const { layer, path, line } = view.secrets;
    if (number(layer)) {
      set('layer', number(layer));
      set('file', path);
      if (line > 0) out.set('line', String(line));
    }
  }
  return out;
}

// The parameters that make up the window over the view of an address, if it has one:
// the viewer of the Files tab, the diff of the Compare tab, the viewer a finding opens.
// What closes it is what leaves the address without them.
export function overlayKeys(params: URLSearchParams): readonly string[] {
  switch (params.get('tab')) {
    case 'files': return ['file'];
    case 'compare': return ['diff'];
    case 'secrets': return ['layer', 'file', 'line'];
    default: return [];
  }
}

// ---------------------------------------------------------------------------
// How the browser history follows the view.
//
// A view the user moved to is a place: it gets its own entry, so Back returns to the
// tab, folder or layer they came from and does not leave the app. Two cases are not:
//  - the address already means this view and only spells it differently (an unknown
//    tab, a layer the image does not have, parameters in another order): it is tidied
//    in place, the user went nowhere;
//  - a window over the view (the file viewer, a diff) closing: the entry that opened it
//    is the one to go back to, so closing is Back and no copy of the view is stacked on
//    top of it. A window that was not opened from here (a pasted link) is closed in place.
// Everything is compared as the query that URLSearchParams writes.

export type Move = 'stay' | 'push' | 'replace' | 'back';

export interface MoveRules {
  // The query a view is written as, for any query: what it reads to, written again.
  canon: (query: string) => string;
  // The parameters that make up a window over the view, for an address.
  overlays: (params: URLSearchParams) => readonly string[];
  // The query of the entry this one was pushed from, when it was pushed by the page.
  from: string | null;
}

export function chooseMove(current: string, next: string, { canon, overlays, from }: MoveRules): Move {
  if (next === current) return 'stay';
  const now = canon(current);
  if (now === next) return 'replace';
  const bare = new URLSearchParams(now);
  const keys = overlays(bare);
  const open = keys.some((key) => bare.has(key));
  for (const key of keys) bare.delete(key);
  if (open && bare.toString() === next) return from !== null && canon(from) === next ? 'back' : 'replace';
  return 'push';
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
