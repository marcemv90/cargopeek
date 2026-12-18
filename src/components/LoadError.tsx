import { useFeatures } from '../hooks/useFeatures';
import { useSignedIn } from '../hooks/useSignedIn';
import { explainLoadError, offersSignIn } from '../lib/loaderror';
import { SignInForm } from './SignInForm';

// An image that did not load: what the server said, what it may mean, a way to ask again
// and, when an account would help, the form to sign in (which asks again by itself).
export function LoadError({ message, registry, code, onRetry }: { message: string; registry: string; code?: string; onRetry: () => void }) {
  const features = useFeatures();
  const canSignIn = features?.login !== false;
  const hint = explainLoadError(message, registry, canSignIn);
  const signedIn = useSignedIn(registry);
  const form = offersSignIn(message, code, registry) && canSignIn && signedIn === undefined;
  return (
    <>
      <div className="error-box" role="alert">
        <p><strong>{message}</strong></p>
        {hint && <p className="error-hint">{hint}</p>}
        <button type="button" className="btn" onClick={onRetry}>Try again</button>
      </div>
      {form && <SignInForm registry={registry} onSignedIn={onRetry} />}
    </>
  );
}
