import { useSyncExternalStore } from 'react';
import { onChange, signedInAs } from '../lib/login';

// Who is signed in to this registry from this page: the username, "a token", or undefined.
export function useSignedIn(registry: string): string | undefined {
  const read = () => signedInAs(registry);
  return useSyncExternalStore(onChange, read, read);
}
