import { explainLoadError } from '../lib/loaderror';

// An image that did not load: what the server said, what it may mean, and a way to ask again.
export function LoadError({ message, registry, onRetry }: { message: string; registry: string; onRetry: () => void }) {
  const hint = explainLoadError(message, registry);
  return (
    <div className="error-box" role="alert">
      <p><strong>{message}</strong></p>
      {hint && <p className="error-hint">{hint}</p>}
      <button type="button" className="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}
