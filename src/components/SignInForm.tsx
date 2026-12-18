import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { IDLE_MS, loginProblem, signIn } from '../lib/login';
import type { Login } from '../lib/login';

// Asks for the account to open an image from a registry that wants one. What is typed goes
// to the memory of the page (`lib/login`) and nowhere else: this component keeps it only
// while it is typed and clears it as soon as it is sent. The attributes keep a password
// manager from offering to save it, as far as a browser lets a page say so.
export function SignInForm({ registry, onSignedIn }: { registry: string; onSignedIn: () => void }) {
  const id = useId();
  const [kind, setKind] = useState<Login['kind']>('basic');
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const login: Login = kind === 'token' ? { kind, token: secret } : { kind, username, password: secret };
    const wrong = loginProblem(login);
    if (wrong) return setProblem(wrong);
    signIn(registry, login);
    setUsername('');
    setSecret('');
    setProblem(null);
    onSignedIn();
  };
  const choose = (next: Login['kind']) => { setKind(next); setSecret(''); setProblem(null); };
  const never = { 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' } as const;

  return (
    <form className="signin box" onSubmit={submit} autoComplete="off" aria-label={`Sign in to ${registry}`}>
      <div className="box-body">
        <h2 className="signin-title">Sign in to <span className="mono">{registry}</span></h2>
        <p className="signin-note">
          Used only to open this image. It is sent through this server to the registry, and held in the memory of this page: never
          saved in the browser. It is forgotten when you reload or close the page, press Forget, or leave it unused for {IDLE_MS / 60_000} minutes.
          While you are signed in, what you open is not added to Recent and its layers are not cached in this browser.
        </p>
        <div className="signin-kind" role="radiogroup" aria-label="Kind of sign-in">
          <label><input type="radio" name={`${id}-kind`} checked={kind === 'basic'} onChange={() => choose('basic')} /> Username and password</label>
          <label><input type="radio" name={`${id}-kind`} checked={kind === 'token'} onChange={() => choose('token')} /> Token</label>
        </div>
        {kind === 'basic' && (
          <label className="signin-field">
            <span>Username</span>
            <input
              className="input" type="text" name="cp-account" value={username} onChange={(e) => setUsername(e.target.value)}
              autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={256} {...never}
            />
          </label>
        )}
        <label className="signin-field">
          <span>{kind === 'basic' ? 'Password or access token' : 'Bearer token'}</span>
          <input
            className="input" type="password" name="cp-secret" value={secret} onChange={(e) => setSecret(e.target.value)}
            autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} {...never}
          />
        </label>
        {problem && <p className="search-problem" role="alert">{problem}</p>}
        <div className="step-actions">
          <button type="submit" className="btn btn-primary" disabled={!secret || (kind === 'basic' && !username)}>Sign in</button>
        </div>
      </div>
    </form>
  );
}
