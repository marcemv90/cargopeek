// Merges per-layer tar indexes into one filesystem, applying whiteouts.
const newDir = (layer) => ({ type: 'dir', mode: 0o755, mtime: 0, size: 0, layer, children: new Map() });

export function createTree() {
  return newDir(0);
}

function walk(root, parts, layer) {
  let node = root;
  for (const part of parts) {
    let child = node.children.get(part);
    if (!child || child.type !== 'dir') {
      child = newDir(layer);
      node.children.set(part, child);
    }
    node = child;
  }
  return node;
}

// layer is the 0-based layer index. Returns the changes made by that layer.
export function applyLayer(root, entries, layer) {
  const changes = [];
  const touched = [];

  // Whiteouts hide content from lower layers only, so they go first.
  for (const entry of entries) {
    const parts = entry.path.split('/');
    const name = parts.pop();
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
    const name = parts.pop();
    if (name.startsWith('.wh.')) continue;
    const parent = walk(root, parts, layer);
    const old = parent.children.get(name);
    if (entry.type === 'dir' && old?.type === 'dir') {
      // Parent directories are usually repeated in a layer without real changes.
      if (old.mode !== entry.mode) Object.assign(old, { mode: entry.mode, layer });
      continue;
    }
    const node = { type: entry.type, mode: entry.mode, mtime: entry.mtime, size: entry.size, link: entry.link, layer };
    if (entry.type === 'dir') node.children = new Map();
    parent.children.set(name, node);
    changes.push({ path: entry.path, change: old ? 'modified' : 'added', size: entry.size, type: entry.type });
    touched.push(parts);
  }

  // A directory shows the latest layer that changed anything inside it.
  for (const parts of touched) {
    let node = root;
    for (const part of parts) {
      node = node.children.get(part);
      if (!node) break;
      node.layer = Math.max(node.layer, layer);
    }
  }
  return changes;
}

export function computeSizes(node) {
  if (node.type !== 'dir') return node.size;
  node.size = 0;
  for (const child of node.children.values()) node.size += computeSizes(child);
  return node.size;
}

export function findNode(root, path) {
  let node = root;
  for (const part of path.split('/').filter(Boolean)) {
    node = node?.children?.get(part);
  }
  return node || null;
}

export function search(root, query, limit = 500) {
  const needle = query.toLowerCase();
  const found = [];
  const visit = (node, prefix) => {
    for (const [name, child] of node.children) {
      if (found.length >= limit) return;
      const path = prefix ? `${prefix}/${name}` : name;
      if (path.toLowerCase().includes(needle)) found.push({ path, node: child });
      if (child.type === 'dir') visit(child, path);
    }
  };
  visit(root, '');
  return found;
}

export function formatMode(type, mode) {
  const lead = { dir: 'd', symlink: 'l', char: 'c', block: 'b', fifo: 'p' }[type] || '-';
  const bits = 'rwxrwxrwx'.split('').map((c, i) => (mode & (0o400 >> i) ? c : '-'));
  if (mode & 0o4000) bits[2] = bits[2] === 'x' ? 's' : 'S';
  if (mode & 0o2000) bits[5] = bits[5] === 'x' ? 's' : 'S';
  if (mode & 0o1000) bits[8] = bits[8] === 'x' ? 't' : 'T';
  return lead + bits.join('');
}
