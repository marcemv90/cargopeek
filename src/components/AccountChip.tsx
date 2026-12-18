import { KeyIcon } from '@primer/octicons-react';
import { useSignedIn } from '../hooks/useSignedIn';
import { TOKEN_USER, signOut } from '../lib/login';

// Who is signed in to this registry from the page, and the way to forget it. Shows nothing
// when nobody is.
export function AccountChip({ registry }: { registry: string }) {
  const who = useSignedIn(registry);
  if (who === undefined) return null;
  return (
    <span className="account" role="group" aria-label={`Signed in to ${registry}`}>
      <KeyIcon size={16} />
      <span>{who === TOKEN_USER ? 'Signed in with a token' : <>Signed in as <strong>{who}</strong></>}</span>
      <button
        type="button" className="btn btn-sm"
        title="Forget the account. What is already on the page stays until you reload it."
        onClick={() => signOut(registry)}
      >Forget</button>
    </span>
  );
}
