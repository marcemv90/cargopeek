// Parses "[registry/]repo[:tag][@digest]" the same way the Docker CLI does.
export const DOCKER_HUB = 'registry-1.docker.io';

export interface ImageRef {
  registry: string;
  repo: string;
  tag: string | null;
  digest: string | null;
}

export function parseRef(input: string): ImageRef | null {
  let rest = String(input).trim().replace(/^docker\s+pull\s+/, '').replace(/^https?:\/\//, '');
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
  if (registry === DOCKER_HUB && parts.length === 1) parts.unshift('library');
  const repo = parts.join('/');
  if (!repo) return null;
  if (!tag && !digest) tag = 'latest';
  return { registry, repo, tag, digest };
}

export function formatRef({ registry, repo, tag, digest }: ImageRef): string {
  const prefix = registry === DOCKER_HUB ? '' : `${registry}/`;
  const name = registry === DOCKER_HUB ? repo.replace(/^library\//, '') : repo;
  return `${prefix}${name}${tag ? `:${tag}` : ''}${digest ? `@${digest}` : ''}`;
}
