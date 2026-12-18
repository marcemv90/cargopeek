import { DOCKER_HUB } from './ref';

// What an error of the gateway or the browser may mean to someone who typed a name.
// The messages are ours (the gateway writes them) or the browser's, so the match is
// on words; anything not listed gets no hint and shows the message alone.
export function explainLoadError(message: string, registry: string, canSignIn = true): string | null {
  if (/not found/i.test(message)) return 'Check the name and the tag. Tags are case sensitive, and a registry other than Docker Hub goes in front of the name, as in ghcr.io/org/app:1.0.';
  // The account typed in the page.
  if (/did not accept that username and password/i.test(message)) return 'Check the username and the password. Many registries want an access token in place of the account password: create one in the registry and use it as the password.';
  if (/did not give that account access/i.test(message)) return 'The account signed in, but the registry does not let it read this image. Check the name, or use an account that can.';
  if (/kind of sign-in that these credentials do not fit/i.test(message)) return 'The registry wants another kind of sign-in. Try a token if you gave a username and password, or the other way round.';
  if (/signs in at a service on another host/i.test(message)) return 'This registry signs in at another site, and this server sends a password only to the registry itself and to the services it knows (Docker Hub and GitLab). A token from that registry does not need the other site: try one.';
  if (/sign-in from the page is turned off|signing in from the page is turned off/i.test(message)) return 'Whoever runs this instance turned off signing in from the page (CARGOPEEK_DISABLE_LOGIN). It can give the server an account for this registry instead (CARGOPEEK_REGISTRY_AUTH).';
  if (/sign-in sent with the request is not valid/i.test(message)) return 'This server could not read what was sent. A username, a password or a token cannot have line breaks, and a token has no spaces.';
  if (/credentials configured on this server do not give access/i.test(message)) return 'This server signs in to the registry, but its account cannot read this image. Ask whoever runs this instance, or check the name.';
  if (/rejected the credentials|credentials configured on this server do not fit|token service that this server is not set up/i.test(message)) return 'This server has an account for this registry, but the registry does not accept it. Whoever runs this instance has to fix its credentials (see the log of the server).';
  if (/anonymous access|access denied/i.test(message)) {
    return canSignIn
      ? 'The registry asks for a login, or the repository is private. Sign in below with an account that can read it, or ask whoever runs this instance to give the server one (CARGOPEEK_REGISTRY_AUTH).'
      : 'The registry asks for a login, or the repository is private, and this server has no account for it. Whoever runs this instance can give it one (CARGOPEEK_REGISTRY_AUTH).';
  }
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

// Should the box to sign in come with this error? When the account typed in the page is the
// problem (the gateway says `login`), when the registry asks for a login the page has none
// for, and on Docker Hub when it limits anonymous requests (an account has a higher limit).
export function offersSignIn(message: string, code: string | undefined, registry: string): boolean {
  if (/turned off on this server/i.test(message) || /sign-in sent with the request is not valid/i.test(message)) return false;
  if (code === 'login') return true;
  if (/anonymous access|access denied/i.test(message)) return true;
  return registry === DOCKER_HUB && /rate limit/i.test(message);
}
