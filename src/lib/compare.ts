// Comparing the filesystem of an image at two layers, and following one path
// through every layer. Both replay the layers with the same merge the Files tab
// uses, so whiteouts and replaced directories behave the same way.
//
// Layers carry no content hashes, only tar headers. A path counts as changed
// when a layer wrote it again, and the aspects that differ (size, mode, owner,
// link target, time) say how. A rewrite that leaves all of them equal is kept,
// and flagged as such, because the content may still differ.
import { applyLayer, createTree, findNode } from './fs';
import type { DirNode, FsNode } from './fs';
import { formatSize } from './image';
import type { IndexResult } from './protocol';

// What one path holds at one point of the build. For a file it is the node of
// the merged tree itself: those are never changed after a layer creates them,
// only replaced. Directories are copied, because they are updated in place.
export type FileState = Omit<FsNode, 'children'>;

export type ChangeStatus = 'added' | 'modified' | 'deleted';
export type Aspect = 'type' | 'size' | 'mode' | 'owner' | 'target' | 'time';

export interface FileChange {
  path: string;
  status: ChangeStatus;
  before: FileState | null;
  after: FileState | null;
  // What differs between before and after. Empty for added and deleted paths,
  // and for a file a layer wrote again with identical headers.
  aspects: Aspect[];
}

type LayerEntries = Pick<IndexResult, 'entries'>;

const stateOf = (node: FsNode): FileState => {
  if (node.type !== 'dir') return node;
  const { children: _children, ...state } = node;
  return state;
};

export function aspectsOf(a: FileState, b: FileState): Aspect[] {
  const out: Aspect[] = [];
  if (a.type !== b.type) out.push('type');
  // The size and time of a directory say nothing about its contents.
  const dirs = a.type === 'dir' && b.type === 'dir';
  if (a.size !== b.size && !dirs) out.push('size');
  if (a.mode !== b.mode) out.push('mode');
  if (a.uid !== b.uid || a.gid !== b.gid || a.uname !== b.uname || a.gname !== b.gname) out.push('owner');
  if ((a.link ?? '') !== (b.link ?? '')) out.push('target');
  if (a.mtime !== b.mtime && !dirs) out.push('time');
  return out;
}

// How a path went from one state to the next, or null when it did not change.
export function changeBetween(before: FileState | null, after: FileState | null): { status: ChangeStatus; aspects: Aspect[] } | null {
  if (!before && !after) return null;
  if (!before) return { status: 'added', aspects: [] };
  if (!after) return { status: 'deleted', aspects: [] };
  const aspects = aspectsOf(before, after);
  // A directory is rewritten by almost every layer that writes inside it, so
  // only its own attributes count. Anything else changed if a layer wrote it.
  const changed = before.type === 'dir' && after.type === 'dir' ? aspects.length > 0 : before.layer !== after.layer;
  return changed ? { status: 'modified', aspects } : null;
}

export function snapshot(root: DirNode): Map<string, FileState> {
  const out = new Map<string, FileState>();
  const visit = (dir: FsNode, prefix: string) => {
    for (const [name, node] of dir.children ?? []) {
      const path = prefix ? `${prefix}/${name}` : name;
      out.set(path, stateOf(node));
      if (node.type === 'dir') visit(node, path);
    }
  };
  visit(root, '');
  return out;
}

// Directory order: a path comes right before what is inside it.
const treeKey = (path: string): string => path.replaceAll('/', '\0');

export function diffSnapshots(before: ReadonlyMap<string, FileState>, after: ReadonlyMap<string, FileState>): FileChange[] {
  const changes: FileChange[] = [];
  for (const [path, a] of before) {
    const b = after.get(path) ?? null;
    const change = changeBetween(a, b);
    if (change) changes.push({ path, before: a, after: b, ...change });
  }
  for (const [path, b] of after) {
    if (!before.has(path)) changes.push({ path, before: null, after: b, status: 'added', aspects: [] });
  }
  const keyed = changes.map((change) => [treeKey(change.path), change] as const);
  keyed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return keyed.map(([, change]) => change);
}

export interface Comparison {
  from: number;
  to: number;
  changes: FileChange[];
  counts: Record<ChangeStatus, number>;
  // Change in the size of the files, uncompressed.
  sizeDelta: number;
}

export const sizeDeltaOf = (change: Pick<FileChange, 'before' | 'after'>): number =>
  (change.after?.type === 'file' ? change.after.size : 0) - (change.before?.type === 'file' ? change.before.size : 0);

// What changed in the filesystem between the state after layer `from` and the
// state after layer `to` (0-based indexes). With from after to, the result is
// the reverse: what was added becomes deleted.
export function compareLayers(layers: readonly LayerEntries[], from: number, to: number): Comparison {
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  const counts: Record<ChangeStatus, number> = { added: 0, modified: 0, deleted: 0 };
  let changes: FileChange[] = [];
  if (low !== high) {
    const tree = createTree();
    for (let i = 0; i <= low; i++) applyLayer(tree, layers[i].entries, i);
    const early = snapshot(tree);
    for (let i = low + 1; i <= high; i++) applyLayer(tree, layers[i].entries, i);
    const late = snapshot(tree);
    changes = from < to ? diffSnapshots(early, late) : diffSnapshots(late, early);
  }
  let sizeDelta = 0;
  for (const change of changes) {
    counts[change.status]++;
    sizeDelta += sizeDeltaOf(change);
  }
  return { from, to, changes, counts, sizeDelta };
}

export interface HistoryEvent {
  // 0-based index of the layer that did it.
  layer: number;
  status: ChangeStatus;
  before: FileState | null;
  after: FileState | null;
  aspects: Aspect[];
}

export interface FileHistory {
  events: HistoryEvent[];
  // What the path is after the last layer, null when it does not exist.
  final: FileState | null;
}

// Every layer that adds, replaces or removes one path, in order. A path is also
// removed when a layer deletes a directory above it.
export function fileHistory(layers: readonly LayerEntries[], path: string): FileHistory {
  const tree = createTree();
  const events: HistoryEvent[] = [];
  let before: FileState | null = null;
  layers.forEach((layer, i) => {
    applyLayer(tree, layer.entries, i);
    const node = findNode(tree, path);
    const after = node && node !== tree ? stateOf(node) : null;
    const change = changeBetween(before, after);
    if (change) events.push({ layer: i, before, after, ...change });
    before = after;
  });
  return { events, final: before };
}

// Every path some layer writes or deletes, with how many layers do. Directories
// are left out: most layers repeat their parents without changing them.
export function indexPaths(layers: readonly LayerEntries[]): Map<string, number> {
  const counts = new Map<string, number>();
  const count = (path: string) => counts.set(path, (counts.get(path) ?? 0) + 1);
  for (const layer of layers) {
    for (const entry of layer.entries) {
      const slash = entry.path.lastIndexOf('/');
      const name = entry.path.slice(slash + 1);
      if (!name.startsWith('.wh.')) {
        if (entry.type !== 'dir') count(entry.path);
      } else if (name !== '.wh..wh..opq') {
        count(`${entry.path.slice(0, slash + 1)}${name.slice(4)}`);
      }
    }
  }
  return counts;
}

export interface PathMatch {
  path: string;
  layers: number;
}

// Paths that contain the text, the ones written by most layers first.
export function searchPaths(index: ReadonlyMap<string, number>, query: string, limit = 200): { matches: PathMatch[]; total: number } {
  const needle = query.trim().toLowerCase();
  const found: PathMatch[] = [];
  for (const [path, layers] of index) {
    if (!needle || path.toLowerCase().includes(needle)) found.push({ path, layers });
  }
  found.sort((a, b) => b.layers - a.layers || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { matches: found.slice(0, limit), total: found.length };
}

const ASPECT_LABEL: Record<Aspect, string> = { type: 'type', size: 'size', mode: 'permissions', owner: 'owner', target: 'link target', time: 'time' };

// "size +120 B, permissions", for the list of changes.
export function describeChange(change: Pick<FileChange, 'status' | 'before' | 'after' | 'aspects'>): string {
  if (change.status === 'added') return change.after?.link ? `${change.after.type} to ${change.after.link}` : change.after?.type ?? '';
  if (change.status === 'deleted') return change.before?.type ?? '';
  if (!change.aspects.length) return change.before?.type === 'dir' ? '' : 'rewritten with the same size and time';
  return change.aspects
    .map((aspect) => (aspect === 'size' && change.before && change.after ? `size ${formatDelta(change.after.size - change.before.size)}` : ASPECT_LABEL[aspect]))
    .join(', ');
}

export const formatDelta = (bytes: number): string => (bytes < 0 ? `-${formatSize(-bytes)}` : bytes > 0 ? `+${formatSize(bytes)}` : '0 B');
