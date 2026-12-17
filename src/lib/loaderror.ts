import { DOCKER_HUB } from './ref';

// What an error of the gateway or the browser may mean to someone who typed a name.
// The messages are ours (the gateway writes them) or the browser's, so the match is
// on words; anything not listed gets no hint and shows the message alone.
export function explainLoadError(message: string, registry: string): string | null {
  if (/not found/i.test(message)) return 'Check the name and the tag. Tags are case sensitive, and a registry other than Docker Hub goes in front of the name, as in ghcr.io/org/app:1.0.';
  if (/anonymous access|access denied/i.test(message)) return 'cargopeek signs in to nothing, so it can only open images a registry serves to anyone. A private repository, or a registry that asks for a login first, cannot be read here.';
  if (/rate limit/i.test(message)) {
    return registry === DOCKER_HUB
      ? 'Docker Hub counts the anonymous requests of each address every hour. Wait a while and try again.'
      : 'The registry limits how many requests an address may make. Wait a while and try again.';
  }
  if (/host not allowed|plain https/i.test(message)) return 'This server opens public registries only. A registry on a private network has to be allowed by whoever runs this instance (CARGOPEEK_PRIVATE_HOSTS).';
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) return 'The page could not reach its server. Check the connection and try again.';
  if (/registry answered 5\d\d/i.test(message)) return 'The registry had a problem of its own. Try again in a moment.';
  return null;
}
