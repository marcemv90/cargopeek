// Parses "[registry/]repo[:tag][@digest]" the same way the Docker CLI does.
export const DOCKER_HUB = 'registry-1.docker.io';

export interface ImageRef {
  registry: string;
  repo: string;
  tag: string | null;
  digest: string | null;
}

// Options of `pull` and `FROM` that take their value as the next word.
const VALUE_FLAGS = new Set(['--platform', '--os', '--arch', '--variant', '--label']);

// The first word that is not an option (and not the value of one).
function firstOperand(words: string[]): string | null {
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word.startsWith('-')) return word;
    if (VALUE_FLAGS.has(word)) i++;
  }
  return null;
}

// The reference inside what people paste: a `docker pull` line, a Dockerfile `FROM`,
// an `image:` line of a compose file or a manifest, a Docker Hub page address, or
// the name in quotes. Anything else comes back as it was.
export function referenceIn(input: string): string {
  const lines = String(input).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  // In a pasted file the first line that names an image is the one.
  const own = lines.length > 1 ? lines.find((l) => /^(?:-\s+)?image\s*:\s|^from\s|^(?:sudo\s+)?(?:docker|podman|nerdctl)\s/i.test(l)) : undefined;
  let text = own ?? lines[0] ?? '';
  const words = (s: string) => s.split(/\s+/).filter(Boolean);
  let m: RegExpMatchArray | null;
  if ((m = /^(?:sudo\s+)?(?:docker|podman|nerdctl)\s+(?:image\s+)?pull\s+(.*)$/i.exec(text))) text = firstOperand(words(m[1])) ?? '';
  else if ((m = /^from\s+(.*)$/i.exec(text))) text = firstOperand(words(m[1])) ?? '';
  else if ((m = /^(?:-\s+)?image\s*:\s+(.*)$/i.exec(text))) text = m[1].replace(/\s+#.*$/, '');
  else if ((m = /^(?:https?:\/\/)?(?:www\.)?hub\.docker\.com\/(?:_\/([^/?#\s]+)|r\/([^/?#\s]+\/[^/?#\s]+))/i.exec(text))) text = m[1] ?? m[2];
  return text.trim().replace(/[,;]$/, '').replace(/^(["'`])(.*)\1$/, '$2').replace(/^(?:docker|oci):\/\//, '').replace(/^https?:\/\//, '');
}

export function parseRef(input: string): ImageRef | null {
  let rest = referenceIn(input);
  if (!rest || /\s/.test(rest)) return null;
  let digest: string | null = null;
  const at = rest.indexOf('@');
  if (at !== -1) {
    digest = rest.slice(at + 1);
    rest = rest.slice(0, at);
  }
  let tag: string | null = null;
  const colon = rest.lastIndexOf(':');
  if (colon > rest.lastIndexOf('/')) {
    tag = rest.slice(colon + 1);
    rest = rest.slice(0, colon);
  }
  const parts = rest.split('/');
  let registry = DOCKER_HUB;
  if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) registry = parts.shift()!;
  if (registry === 'docker.io' || registry === 'index.docker.io') registry = DOCKER_HUB;
  // "ghcr.io/" or ":latest" name nothing.
  if (parts.some((part) => !part)) return null;
  if (registry === DOCKER_HUB && parts.length === 1) parts.unshift('library');
  const repo = parts.join('/');
  if (!tag && !digest) tag = 'latest';
  return { registry, repo, tag, digest };
}

// What to tell someone whose text is not a reference. Called only when parseRef said no.
export function refProblem(input: string): string | null {
  const text = referenceIn(input);
  if (!text) return null;
  if (/\s/.test(text)) return 'An image reference has no spaces. Write the name, then :tag or @digest if you need one, for example nginx:1.27 or ghcr.io/org/app:1.0.';
  return 'That is not an image reference. Write the name, with the registry in front unless it is Docker Hub, for example nginx:1.27 or ghcr.io/org/app:1.0.';
}

// The reference as a person reads it: a digest cut to the start of its hash, as `docker`
// shows it. For a title or a label, not for a link, which needs the whole digest.
export const shortRef = (ref: ImageRef): string => formatRef({ ...ref, digest: ref.digest ? ref.digest.slice(0, 19) : null });

export function formatRef({ registry, repo, tag, digest }: ImageRef): string {
  const prefix = registry === DOCKER_HUB ? '' : `${registry}/`;
  const name = registry === DOCKER_HUB ? repo.replace(/^library\//, '') : repo;
  return `${prefix}${name}${tag ? `:${tag}` : ''}${digest ? `@${digest}` : ''}`;
}
