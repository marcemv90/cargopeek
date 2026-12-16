// What a layer writes, computed from its own tar entries. It does not need the
// layers below it, so a single layer can be inspected on its own.
import type { Owner, TarEntry } from './tar';

export interface DirUsage {
  path: string;
  bytes: number;
  files: number;
}

export interface OwnerUsage extends Owner {
  // Files, directories and links written with this owner.
  count: number;
}

export interface LayerSummary {
  files: number;
  dirs: number;
  links: number;
  // Paths deleted with a whiteout, and directories whose lower content is hidden.
  removed: number;
  cleared: number;
  bytes: number;
  topDirs: DirUsage[];
  largest: { path: string; size: number }[];
  // Owners of what the layer writes, most used first.
  owners: OwnerUsage[];
}

// Groups files by their first two path segments, e.g. "usr/lib".
const groupOf = (path: string): string => {
  const parts = path.split('/');
  return parts.length < 2 ? '/' : parts.slice(0, Math.min(2, parts.length - 1)).join('/');
};

export function summarizeLayer(entries: TarEntry[], limit = 6): LayerSummary {
  const summary: LayerSummary = { files: 0, dirs: 0, links: 0, removed: 0, cleared: 0, bytes: 0, topDirs: [], largest: [], owners: [] };
  const owners = new Map<string, OwnerUsage>();
  const groups = new Map<string, DirUsage>();
  const files: { path: string; size: number }[] = [];

  for (const entry of entries) {
    const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
    if (name.startsWith('.wh.')) {
      if (name === '.wh..wh..opq') summary.cleared++;
      else summary.removed++;
      continue;
    }

    const ownerKey = `${entry.uid}:${entry.gid}:${entry.uname}:${entry.gname}`;
    const used = owners.get(ownerKey) ?? { uid: entry.uid, gid: entry.gid, uname: entry.uname, gname: entry.gname, count: 0 };
    used.count++;
    owners.set(ownerKey, used);

    if (entry.type === 'dir') {
      summary.dirs++;
    } else if (entry.type === 'symlink' || entry.type === 'hardlink') {
      summary.links++;
    } else {
      summary.files++;
      summary.bytes += entry.size;
      files.push({ path: entry.path, size: entry.size });
      const key = groupOf(entry.path);
      const group = groups.get(key) ?? { path: key, bytes: 0, files: 0 };
      group.bytes += entry.size;
      group.files++;
      groups.set(key, group);
    }
  }

  summary.topDirs = [...groups.values()].sort((a, b) => b.bytes - a.bytes || b.files - a.files).slice(0, limit);
  summary.largest = files.sort((a, b) => b.size - a.size).slice(0, limit).filter((f) => f.size > 0);
  summary.owners = [...owners.values()].sort((a, b) => b.count - a.count);
  return summary;
}
