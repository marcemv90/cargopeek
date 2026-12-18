// Which base images the layers of an image come from.
//
// An image carries no record of its parents, but a registry keeps every layer
// of every image under the repository it was pushed to. So a layer of ours that
// is found in the repository of `python` was put there by an image of that
// repository, and the layers it holds, counted from the bottom, are the part we
// share with it. Asking "does repository R hold this blob" is one HEAD request,
// and the length of the shared prefix of each known repository gives the chain
// (debian, then buildpack-deps, then python, then this image).
//
// The lookup only knows the repositories listed below, plus the one the image
// names in its `org.opencontainers.image.base.name` label. It never guesses: a
// layer that no known repository holds belongs to "this image".
import { DOCKER_HUB, formatRef, parseRef } from './ref';
import type { ImageRef } from './ref';

export interface BaseRepo {
  registry: string;
  repo: string;
  // Only known when the image says so itself (the base.name label).
  tag: string | null;
}

// Layers [from, to) of the image. `base` is null for what the image adds itself.
export interface BaseGroup {
  base: BaseRepo | null;
  from: number;
  to: number;
}

export type HasBlob = (base: BaseRepo, digest: string, signal?: AbortSignal) => Promise<boolean>;

const hub = (name: string): BaseRepo => ({ registry: DOCKER_HUB, repo: `library/${name}`, tag: null });
const at = (registry: string, repo: string): BaseRepo => ({ registry, repo, tag: null });

// Repositories whose images start from nothing: their first layer is their own.
// An image starts from one of them, so the common ones are asked first and the
// rest only when none of those holds the layer. Order matters only for ties,
// which go to the earlier one.
export const FOUNDATIONS: readonly (readonly BaseRepo[])[] = [
  [hub('debian'), hub('ubuntu'), hub('alpine')],
  [
    hub('busybox'), hub('fedora'), hub('amazonlinux'), hub('rockylinux'), hub('almalinux'),
    at('mcr.microsoft.com', 'azurelinux/base/core'),
    at('gcr.io', 'distroless/static-debian12'), at('gcr.io', 'distroless/base-debian12'), at('gcr.io', 'distroless/cc-debian12'),
  ],
];

// Repositories built on top of a foundation. Looked up from the first layer a
// foundation does not cover. Earlier means more basic.
export const DERIVED: readonly BaseRepo[] = [
  hub('buildpack-deps'), hub('python'), hub('node'), hub('golang'), hub('ruby'), hub('php'), hub('rust'),
  hub('openjdk'), hub('eclipse-temurin'), hub('maven'), hub('gradle'), hub('tomcat'),
  hub('nginx'), hub('httpd'), hub('redis'), hub('postgres'), hub('mysql'), hub('mariadb'), hub('mongo'),
  at('mcr.microsoft.com', 'dotnet/runtime-deps'), at('mcr.microsoft.com', 'dotnet/runtime'),
  at('mcr.microsoft.com', 'dotnet/aspnet'), at('mcr.microsoft.com', 'dotnet/sdk'),
];

// An empty tar compresses to a few dozen bytes and has the same digest in
// every repository, so a layer that small says nothing about where it came from.
export const MIN_LAYER_SIZE = 100;

const keyOf = (base: Pick<BaseRepo, 'registry' | 'repo'>): string => `${base.registry}/${base.repo}`;

export const baseName = (base: BaseRepo): string => formatRef({ registry: base.registry, repo: base.repo, tag: base.tag, digest: null });

// What a group is called: the base image, or the image itself without its tag.
export const originName = (group: BaseGroup, image: ImageRef): string =>
  group.base ? baseName(group.base) : formatRef({ ...image, tag: null, digest: null });

// "docker.io/library/python:3.12" from the label of a BuildKit image.
export function labelBase(label: string | undefined | null): BaseRepo | null {
  const value = (label ?? '').trim();
  if (!value || value === 'scratch') return null;
  const ref = parseRef(value);
  return ref ? { registry: ref.registry, repo: ref.repo, tag: ref.tag } : null;
}

export interface Match {
  base: BaseRepo;
  // The repository holds layers [0, layers) of the image.
  layers: number;
}

// Turns what each repository holds into contiguous groups. A layer goes to the
// repository that first covers it (the shortest prefix that includes it), and
// when two repositories hold exactly the same prefix the earlier one in `matches`
// is named, because the more basic image is the one that was built first.
export function groupLayers(matches: readonly Match[], total: number): BaseGroup[] {
  const best = new Map<number, Match>();
  for (const match of matches) {
    const layers = Math.min(match.layers, total);
    if (layers > 0 && !best.has(layers)) best.set(layers, { ...match, layers });
  }
  const groups: BaseGroup[] = [];
  let from = 0;
  for (const layers of [...best.keys()].sort((a, b) => a - b)) {
    groups.push({ base: best.get(layers)!.base, from, to: layers });
    from = layers;
  }
  if (groups.length && from < total) groups.push({ base: null, from, to: total });
  return groups;
}

// The group a layer (by index) belongs to, or -1 when there are no groups.
export const groupOfLayer = (groups: readonly BaseGroup[], layer: number): number => groups.findIndex((g) => layer >= g.from && layer < g.to);

// Which group each step belongs to. A step that owns a layer goes with that
// layer. A metadata step (ENV, CMD, LABEL...) has none, and sits between two
// layers that may belong to different images, so it goes to the one whose layer
// was built closer in time: a base image records its own trailing steps when it
// is built, long before the image on top of it. Without dates it stays with the
// layer before it.
export function assignSteps(steps: readonly { layer: { index: number } | null; created?: string }[], groups: readonly BaseGroup[]): number[] {
  const groupOf = (layer: number) => Math.max(0, groups.findIndex((g) => layer >= g.from && layer < g.to));
  const out = steps.map((step) => (step.layer ? groupOf(step.layer.index) : -1));
  const time = (i: number) => Date.parse(steps[i].created ?? '');
  for (let i = 0; i < steps.length; i++) {
    if (out[i] !== -1) continue;
    let end = i;
    while (end < steps.length && out[end] === -1) end++;
    // A run of metadata steps between two layer steps, or at an end of the list.
    const before = i - 1;
    const after = end < steps.length ? end : -1;
    const ga = before >= 0 ? out[before] : after >= 0 ? out[after] : 0;
    const gb = after >= 0 ? out[after] : ga;
    const dated = before >= 0 && after >= 0 && !Number.isNaN(time(before)) && !Number.isNaN(time(after));
    let switched = false;
    for (let j = i; j < end; j++) {
      // Once a step goes to the later image, so do the rest of the run.
      if (!switched && ga !== gb && dated && Math.abs(time(j) - time(after)) < Math.abs(time(j) - time(before))) switched = true;
      out[j] = switched ? gb : ga;
    }
    i = end - 1;
  }
  return out;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export interface FindOptions {
  signal?: AbortSignal;
  concurrency?: number;
}

// Groups the layers of an image by the base image they come from. Returns an
// empty list when no known repository holds the first layer, and throws when
// the lookup itself fails (the caller decides whether that matters).
export async function findBases(
  layers: readonly { digest: string; size: number }[],
  own: Pick<ImageRef, 'registry' | 'repo'>,
  label: string | undefined | null,
  has: HasBlob,
  { signal, concurrency = 6 }: FindOptions = {},
): Promise<BaseGroup[]> {
  // Positions that can tell repositories apart.
  const informative = layers.map((l, i) => (l.size >= MIN_LAYER_SIZE ? i : -1)).filter((i) => i >= 0);
  if (!informative.length) return [];
  const mine = keyOf(own);
  const declared = labelBase(label);
  const holds = (base: BaseRepo, index: number) => has(base, layers[index].digest, signal);

  // The repository holds the informative layer at `position`; how far does it go?
  // The layers of a repository are a prefix of ours, so this is a search for
  // where that prefix ends.
  // Most repositories share a few layers, so it first climbs in growing steps.
  const reach = async (base: BaseRepo, position: number): Promise<Match> => {
    let lo = position;
    let hi = informative.length - 1;
    for (let step = 1; lo < hi; step *= 2) {
      const next = Math.min(lo + step, hi);
      if (!await holds(base, informative[next])) { hi = next - 1; break; }
      lo = next;
    }
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (await holds(base, informative[mid])) lo = mid;
      else hi = mid - 1;
    }
    return { base, layers: informative[lo] + 1 };
  };

  // Asks every repository about one layer, then measures the ones that hold it.
  const probe = async (list: readonly BaseRepo[], position: number): Promise<Match[]> => {
    const answers = await mapLimit(list, concurrency, async (base) => ((await holds(base, informative[position])) ? base : null));
    const hits = answers.filter((base): base is BaseRepo => base !== null);
    return mapLimit(hits, concurrency, (base) => reach(base, position));
  };

  const asked = new Set<string>([mine]);
  const fresh = (list: readonly BaseRepo[]) => list.filter((base) => {
    const key = keyOf(base);
    if (asked.has(key)) return false;
    asked.add(key);
    return true;
  });

  // A repository that holds every layer of ours is not a base of ours: it is an
  // image built on top of this one (or the same image), so it is left out.
  const partial = (list: Match[]) => list.filter((m) => m.layers < layers.length);
  const matches: Match[] = [];
  for (const [i, wave] of FOUNDATIONS.entries()) {
    matches.push(...partial(await probe(fresh(declared && i === 0 ? [declared, ...wave] : wave), 0)));
    if (matches.length) break;
  }
  if (!matches.length) return [];

  // The first layer that no foundation covers is where derived images start.
  const covered = Math.min(...matches.map((m) => m.layers));
  const position = informative.findIndex((i) => i >= covered);
  if (position !== -1) matches.push(...partial(await probe(fresh(DERIVED), position)));

  // The declared base names itself with its tag, and wins ties over a plain repository.
  const isDeclared = (m: Match) => (declared && keyOf(m.base) === keyOf(declared) ? 0 : 1);
  return groupLayers([...matches].sort((a, b) => isDeclared(a) - isDeclared(b)), layers.length);
}
