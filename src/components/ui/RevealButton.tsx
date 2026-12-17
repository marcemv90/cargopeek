import { EyeClosedIcon, EyeIcon } from '@primer/octicons-react';

// Shows or hides a value that the Secrets scan reports. Values like that start hidden
// on every screen, as they do in the Secrets tab, so a screen shared by chance does not
// carry them; copying one still copies the real value.
export const CONCEALED = '********';

export function RevealButton({ shown, name, onToggle }: { shown: boolean; name: string; onToggle: () => void }) {
  const label = `${shown ? 'Hide' : 'Show'} the value of ${name}`;
  return (
    <button type="button" className="btn btn-invisible btn-icon btn-sm" aria-pressed={shown} aria-label={label} title={label} onClick={onToggle}>
      {shown ? <EyeClosedIcon /> : <EyeIcon />}
    </button>
  );
}
