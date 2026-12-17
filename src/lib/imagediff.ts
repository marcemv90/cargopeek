// What differs, among the files worth comparing (see `relevance`), between the
// filesystems of two images. Both are the merged trees the Files tab shows, so
// the answer is about the image as it runs, not about the layers.
//
// A layer carries no content hashes, but the indexer adds one to the files that
// may be compared, so a rewrite with the same size is told apart from a copy.
// A layer both images share (same digest) holds the same entry in both: it is
// skipped without looking at it.
import type { FileState } from './compare';
import { classifyFile, normalise } from './relevance';
import type { Category } from './relevance';
import { CATEGORIES } from './relevance';
import type { DiffStatus } from './tagdiff';

export type FileAspect = 'content' | 'mode' | 'owner' | 'type' | 'target';

export interface FileDelta {
  path: string;
  status: DiffStatus;
  // null for a file that does not matter: only counted and listed on request.
  category: Category | null;
  before: FileState | null;
  after: FileState | null;
  // What differs in a modified path.
  aspects: FileAspect[];
}

export interface ImageSide {
  files: ReadonlyMap<string, FileState>;
  // The digest of the layer at an index of this image.
  digestOf: (layer: number) => string;
}

export interface FilesDiff {
  files: FileDelta[];
  // Everything else that differs, to show on request.
  other: { total: number; items: FileDelta[] };
  // Files that matter and have the same size, but were not hashed (never read
  // for their content), so they may or may not have changed.
  unverified: number;
}

const OTHER_LIMIT = 1000;

// Files and links are compared; directories hold nothing of their own and the
// rest (devices, hard links) are not part of an image that someone starts.
const comparable = (state: FileState | undefined): FileState | null => (state && (state.type === 'file' || state.type === 'symlink') ? state : null);

// The links among the paths the images start, followed to what they point at:
// `/entrypoint.sh` is often a link to the script that matters.
export function followLinks(paths: ReadonlySet<string>, sides: readonly ReadonlyMap<string, FileState>[]): Set<string> {
  const out = new Set(paths);
  for (const path of paths) {
    for (const side of sides) {
      let current = path;
      for (let hop = 0; hop < 4; hop++) {
        const node = side.get(current);
        if (!node || node.type !== 'symlink' || !node.link) break;
        const slash = current.lastIndexOf('/');
        current = node.link.startsWith('/') ? normalise(node.link) : normalise(`${slash < 0 ? '' : current.slice(0, slash)}/${node.link}`);
        out.add(current);
      }
    }
  }
  return out;
}

const byPath = (a: FileDelta, b: FileDelta) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export function diffImages(a: ImageSide, b: ImageSide, starts: ReadonlySet<string>): FilesDiff {
  const entries = followLinks(starts, [a.files, b.files]);
  const files: FileDelta[] = [];
  const others: FileDelta[] = [];
  let otherTotal = 0;
  let unverified = 0;

  const consider = (path: string) => {
    const x = comparable(a.files.get(path));
    const y = comparable(b.files.get(path));
    if (!x && !y) return;
    const aspects: FileAspect[] = [];
    let status: DiffStatus;
    let unknown = false;
    if (x && y) {
      if (a.digestOf(x.layer) === b.digestOf(y.layer)) return;
      if (x.type !== y.type) {
        aspects.push('type');
      } else if (x.type === 'symlink') {
        if ((x.link ?? '') !== (y.link ?? '')) aspects.push('target');
      } else {
        if (x.hash && y.hash) {
          if (x.hash !== y.hash) aspects.push('content');
        } else if (x.size !== y.size) {
          aspects.push('content');
        } else {
          unknown = true;
        }
        if (x.mode !== y.mode) aspects.push('mode');
        if (x.uid !== y.uid || x.gid !== y.gid || x.uname !== y.uname || x.gname !== y.gname) aspects.push('owner');
      }
      status = 'modified';
    } else {
      status = y ? 'added' : 'deleted';
    }
    const subject = (y ?? x)!;
    const category = classifyFile(path, subject.mode, subject.size, entries);
    if (status === 'modified' && !aspects.length) {
      if (unknown && category) unverified++;
      return;
    }
    const delta: FileDelta = { path, status, category, before: x, after: y, aspects };
    if (category) {
      files.push(delta);
    } else {
      otherTotal++;
      if (others.length < OTHER_LIMIT) others.push(delta);
    }
  };

  for (const path of a.files.keys()) consider(path);
  for (const path of b.files.keys()) if (!a.files.has(path)) consider(path);

  const order = (c: Category | null) => (c ? CATEGORIES.indexOf(c) : CATEGORIES.length);
  files.sort((p, q) => order(p.category) - order(q.category) || byPath(p, q));
  others.sort(byPath);
  return { files, other: { total: otherTotal, items: others }, unverified };
}

export interface FilesSummary {
  byCategory: Record<Category, number>;
  byStatus: Record<DiffStatus, number>;
}

export function summarise(files: readonly FileDelta[]): FilesSummary {
  const byCategory: Record<Category, number> = { entrypoint: 0, script: 0, config: 0 };
  const byStatus: Record<DiffStatus, number> = { added: 0, deleted: 0, modified: 0 };
  for (const file of files) {
    if (file.category) byCategory[file.category]++;
    byStatus[file.status]++;
  }
  return { byCategory, byStatus };
}
