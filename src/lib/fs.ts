// Merges per-layer tar indexes into one filesystem, applying whiteouts.
import { NO_ACCOUNTS, parseAccounts } from './accounts';
import type { Accounts } from './accounts';
import type { IndexResult } from './protocol';
import type { EntryType, Owner, TarEntry } from './tar';

export interface FsNode extends Owner {
  type: EntryType;
  mode: number;
  mtime: number;
  size: number;
  // 0-based index of the layer that last changed this node.
  layer: number;
  link?: string;
  // Digest of the content, for the files the indexer hashes.
  hash?: string;
  // Only directories have children.
  children?: Map<string, FsNode>;
}

export interface DirNode extends FsNode {
  type: 'dir';
  children: Map<string, FsNode>;
}

export interface Change {
  path: string;
  change: 'added' | 'modified' | 'deleted';
  size: number;
  type?: EntryType;
  owner?: Owner;
}

const newDir = (layer: number): DirNode => ({ type: 'dir', mode: 0o755, mtime: 0, size: 0, uid: 0, gid: 0, uname: '', gname: '', layer, children: new Map() });

export function createTree(): DirNode {
  return newDir(0);
}

function walk(root: DirNode, parts: string[], layer: number): DirNode {
  let node = root;
  for (const part of parts) {
    let child = node.children.get(part);
    if (!child || child.type !== 'dir') {
      child = newDir(layer);
      node.children.set(part, child);
    }
    node = child as DirNode;
  }
  return node;
}

// layer is the 0-based layer index. Returns the changes made by that layer.
export function applyLayer(root: DirNode, entries: TarEntry[], layer: number): Change[] {
  const changes: Change[] = [];
  const touched: string[][] = [];

  // Whiteouts hide content from lower layers only, so they go first.
  for (const entry of entries) {
    const parts = entry.path.split('/');
    const name = parts.pop()!;
    if (!name.startsWith('.wh.')) continue;
    const parent = walk(root, parts, layer);
    if (name === '.wh..wh..opq') {
      for (const child of parent.children.keys()) changes.push({ path: [...parts, child].join('/'), change: 'deleted', size: 0 });
      parent.children.clear();
    } else if (parent.children.delete(name.slice(4))) {
      changes.push({ path: [...parts, name.slice(4)].join('/'), change: 'deleted', size: 0 });
    }
    touched.push(parts);
  }

  for (const entry of entries) {
    const parts = entry.path.split('/');
    const name = parts.pop()!;
    if (name.startsWith('.wh.')) continue;
    const parent = walk(root, parts, layer);
    const old = parent.children.get(name);
    const owner: Owner = { uid: entry.uid, gid: entry.gid, uname: entry.uname, gname: entry.gname };
    if (entry.type === 'dir' && old?.type === 'dir') {
      // Parent directories are usually repeated in a layer without real changes.
      if (old.mode !== entry.mode || old.uid !== owner.uid || old.gid !== owner.gid || old.uname !== owner.uname || old.gname !== owner.gname) {
        Object.assign(old, { mode: entry.mode, ...owner, layer });
      }
      continue;
    }
    const node: FsNode = { type: entry.type, mode: entry.mode, mtime: entry.mtime, size: entry.size, ...owner, link: entry.link, layer };
    if (entry.hash) node.hash = entry.hash;
    if (entry.type === 'dir') node.children = new Map();
    parent.children.set(name, node);
    changes.push({ path: entry.path, change: old ? 'modified' : 'added', size: entry.size, type: entry.type, owner });
    touched.push(parts);
  }

  // A directory shows the latest layer that changed anything inside it.
  for (const parts of touched) {
    let node: FsNode | undefined = root;
    for (const part of parts) {
      node = node.children?.get(part);
      if (!node) break;
      node.layer = Math.max(node.layer, layer);
    }
  }
  return changes;
}

export function computeSizes(node: FsNode): number {
  if (node.type !== 'dir' || !node.children) return node.size;
  node.size = 0;
  for (const child of node.children.values()) node.size += computeSizes(child);
  return node.size;
}

export function findNode(root: FsNode, path: string): FsNode | null {
  let node: FsNode | undefined = root;
  for (const part of path.split('/').filter(Boolean)) {
    node = node?.children?.get(part);
  }
  return node || null;
}

export function search(root: FsNode, query: string, limit = 500): { path: string; node: FsNode }[] {
  const needle = query.toLowerCase();
  const found: { path: string; node: FsNode }[] = [];
  const visit = (node: FsNode, prefix: string) => {
    for (const [name, child] of node.children ?? []) {
      if (found.length >= limit) return;
      const path = prefix ? `${prefix}/${name}` : name;
      if (path.toLowerCase().includes(needle)) found.push({ path, node: child });
      if (child.type === 'dir') visit(child, path);
    }
  };
  visit(root, '');
  return found;
}

export function formatMode(type: EntryType, mode: number): string {
  const lead = ({ dir: 'd', symlink: 'l', char: 'c', block: 'b', fifo: 'p' } as Partial<Record<EntryType, string>>)[type] || '-';
  const bits = 'rwxrwxrwx'.split('').map((c, i) => (mode & (0o400 >> i) ? c : '-'));
  if (mode & 0o4000) bits[2] = bits[2] === 'x' ? 's' : 'S';
  if (mode & 0o2000) bits[5] = bits[5] === 'x' ? 's' : 'S';
  if (mode & 0o1000) bits[8] = bits[8] === 'x' ? 't' : 'T';
  return lead + bits.join('');
}

// Merges the entries of every layer, base first, into one tree plus the
// changes each layer made. Names for the owners come from the last
// /etc/passwd and /etc/group any layer wrote.
export function mergeLayers(layers: readonly IndexResult[]): { tree: DirNode; changes: Change[][]; accounts: Accounts } {
  const tree = createTree();
  const changes = layers.map((layer, i) => applyLayer(tree, layer.entries, i));
  computeSizes(tree);
  return { tree, changes, accounts: accountsOf(layers) };
}

// The latest passwd and group among the layers, for the names of owners.
export function accountsOf(layers: readonly (Pick<IndexResult, 'passwd' | 'group'> | undefined)[]): Accounts {
  let passwd: string | null = null;
  let group: string | null = null;
  for (const layer of layers) {
    passwd = layer?.passwd ?? passwd;
    group = layer?.group ?? group;
  }
  return passwd === null && group === null ? NO_ACCOUNTS : parseAccounts(passwd, group);
}
