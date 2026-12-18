import { DOCKER_HUB } from './ref';

// What an error of the gateway or the browser may mean to someone who typed a name.
// The messages are ours (the gateway writes them) or the browser's, so the match is
// on words; anything not listed gets no hint and shows the message alone.
export function explainLoadError(message: string, registry: string): string | null {
  if (/not found/i.test(message)) return 'Check the name and the tag. Tags are case sensitive, and a registry other than Docker Hub goes in front of the name, as in ghcr.io/org/app:1.0.';
  if (/credentials configured on this server do not give access/i.test(message)) return 'This server signs in to the registry, but its account cannot read this image. Ask whoever runs this instance, or check the name.';
  if (/rejected the credentials|credentials configured on this server do not fit|token service that this server is not set up/i.test(message)) return 'This server has an account for this registry, but the registry does not accept it. Whoever runs this instance has to fix its credentials (see the log of the server).';
  if (/anonymous access|access denied/i.test(message)) return 'The registry asks for a login, or the repository is private, and this server has no account for it. The person who runs this instance can give it one (CARGOPEEK_REGISTRY_AUTH); the public site opens only what a registry serves to anyone.';
  if (/rate limit/i.test(message)) {
    return registry === DOCKER_HUB
      ? 'Docker Hub counts the anonymous requests of each address every hour. Wait a while and try again.'
      : 'The registry limits how many requests an address may make. Wait a while and try again.';
  }
  if (/host not allowed|plain https/i.test(message)) return 'This server opens registries on the public Internet only. A registry on a private network has to be allowed by whoever runs this instance (CARGOPEEK_PRIVATE_HOSTS).';
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) return 'The page could not reach its server. Check the connection and try again.';
  if (/registry answered 5\d\d/i.test(message)) return 'The registry had a problem of its own. Try again in a moment.';
  return null;
}
