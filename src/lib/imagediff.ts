// What differs, among the files worth comparing (see `relevance`), between the
// filesystems of two images. Both are the merged trees the Files tab shows, so
// the answer is about the image as it runs, not about the layers.
//
// A layer carries no content hashes, but the indexer adds one to the files that
// may be compared, so a rewrite with the same size is told apart from a copy.
// A layer both images share (same digest) holds the same entry in both: it is
// skipped without looking at it.
import type { Accounts } from './accounts';
import { formatDelta, snapshot } from './compare';
import type { FileState } from './compare';
import { formatMode, mergeLayers } from './fs';
import type { DirNode } from './fs';
import { formatSize } from './image';
import type { ContainerConfig } from './image';
import type { IndexResult } from './protocol';
import { CATEGORIES, classifyFile, normalise, startPaths } from './relevance';
import type { Category } from './relevance';
import type { DiffStatus, Hint } from './tagdiff';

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
  // Everything else that differs (libraries, binaries, package data and the like), to
  // show on request. `total` is `items.length`, kept for what only counts them.
  other: { total: number; items: FileDelta[] };
  // Files that matter and have the same size, but were not hashed (never read
  // for their content), so they may or may not have changed.
  unverified: number;
}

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
    // A script that lost its executable bit no longer looks like one, so the
    // side it came from decides too.
    const category = (y && classifyFile(path, y.mode, y.size, entries)) || (x && classifyFile(path, x.mode, x.size, entries)) || null;
    if (status === 'modified' && !aspects.length) {
      if (unknown && category) unverified++;
      return;
    }
    const delta: FileDelta = { path, status, category, before: x, after: y, aspects };
    if (category) {
      files.push(delta);
    } else {
      others.push(delta);
    }
  };

  for (const path of a.files.keys()) consider(path);
  for (const path of b.files.keys()) if (!a.files.has(path)) consider(path);

  const order = (c: Category | null) => (c ? CATEGORIES.indexOf(c) : CATEGORIES.length);
  files.sort((p, q) => order(p.category) - order(q.category) || byPath(p, q));
  others.sort(byPath);
  return { files, other: { total: others.length, items: others }, unverified };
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

// ---------------------------------------------------------------------------
// The two images together

export interface ImageInput {
  // The layers, base first, each read.
  layers: readonly IndexResult[];
  digests: readonly string[];
  config: ContainerConfig | undefined;
}

export interface ImageFiles {
  diff: FilesDiff;
  accounts: [Accounts, Accounts];
  // The merged filesystem of each image, to tell whether a finding is still in it.
  trees: [DirNode, DirNode];
}

export function compareImages(a: ImageInput, b: ImageInput): ImageFiles {
  const merged = [mergeLayers(a.layers), mergeLayers(b.layers)] as const;
  const starts = new Set([...startPaths(a.config), ...startPaths(b.config)]);
  const diff = diffImages(
    { files: snapshot(merged[0].tree), digestOf: (i) => a.digests[i] },
    { files: snapshot(merged[1].tree), digestOf: (i) => b.digests[i] },
    starts,
  );
  return { diff, accounts: [merged[0].accounts, merged[1].accounts], trees: [merged[0].tree, merged[1].tree] };
}

const EXEC = 0o111;
const names = (files: readonly FileDelta[], limit = 3): string => {
  const shown = files.slice(0, limit).map((f) => `/${f.path}`).join(', ');
  return files.length > limit ? `${shown} and ${files.length - limit} more` : shown;
};

// What to look at first among the files, in plain words.
export function fileHints(files: readonly FileDelta[]): Hint[] {
  const hints: Hint[] = [];
  const scripts: FileDelta[] = [];
  const configs: FileDelta[] = [];
  for (const f of files) {
    const path = `/${f.path}`;
    const changed = f.aspects.includes('content') || f.aspects.includes('target') || f.aspects.includes('type');
    if (f.status === 'modified' && f.before && f.after && !(f.before.mode & EXEC) !== !(f.after.mode & EXEC) && f.aspects.includes('mode')) {
      const lost = !!(f.before.mode & EXEC);
      hints.push({
        severity: lost ? 'warning' : 'info', section: 'files',
        title: `${path} ${lost ? 'is no longer' : 'is now'} executable`,
        detail: lost ? 'Starting it directly will fail with "permission denied".' : undefined,
        path: f.path,
      });
    }
    if (f.category === 'entrypoint') {
      if (f.status === 'deleted') {
        hints.push({ severity: 'warning', section: 'files', title: `${path} was removed`, detail: 'It is, or looks like, something the image runs when it starts. Anything that calls it will fail.', path: f.path });
      } else if (f.status === 'added') {
        hints.push({ severity: 'info', section: 'files', title: `${path} is new`, detail: 'It is, or looks like, something the image runs when it starts.', path: f.path });
      } else if (changed) {
        hints.push({
          severity: 'warning', section: 'files', title: `${path} changed`,
          detail: 'It runs when the container starts, so what it reads (variables, arguments, files) may be different now.',
          path: f.path,
        });
      }
    } else if (f.category === 'script' && f.status === 'deleted') {
      hints.push({ severity: 'warning', section: 'files', title: `${path} was removed`, detail: 'Whatever calls it (the entrypoint, a healthcheck, a cron job) will fail.', path: f.path });
    } else if (f.category === 'script' && (f.status !== 'modified' || changed)) {
      scripts.push(f);
    } else if (f.category === 'config' && (f.status !== 'modified' || changed)) {
      configs.push(f);
    }
  }
  if (scripts.length) hints.push({ severity: 'info', section: 'files', title: `${scripts.length} ${scripts.length === 1 ? 'script differs' : 'scripts differ'}`, detail: names(scripts) });
  if (configs.length) hints.push({ severity: 'info', section: 'files', title: `${configs.length} configuration ${configs.length === 1 ? 'file differs' : 'files differ'}`, detail: names(configs) });
  return hints;
}

const ASPECT = { content: 'content', mode: 'permissions', owner: 'owner', type: 'type', target: 'link target' } as const;

// What differs in a file, in words: its size, or the aspects of a modified one.
export function describeFile(file: FileDelta): string {
  const subject = file.after ?? file.before;
  if (!subject) return '';
  if (file.status !== 'modified') return subject.type === 'symlink' ? `link to ${subject.link ?? ''}` : formatSize(subject.size);
  return file.aspects
    .map((aspect) => {
      if (!file.before || !file.after) return ASPECT[aspect];
      if (aspect === 'content' && file.before.size !== file.after.size) return `content, ${formatDelta(file.after.size - file.before.size)}`;
      if (aspect === 'mode') return `permissions ${formatMode(file.before.type, file.before.mode)} to ${formatMode(file.after.type, file.after.mode)}`;
      if (aspect === 'target') return `link to ${file.after.link ?? ''}`;
      return ASPECT[aspect];
    })
    .join('; ');
}
