import { CheckIcon, CopyIcon, DownloadIcon } from '@primer/octicons-react';
import { useEffect, useState } from 'react';
import { saveFile } from './saveFile';

// A button that copies a text built when it is pressed, so the text is the page as
// it is at that moment and nothing is built for a button nobody presses. Where the
// browser gives no clipboard (a page over plain HTTP is not a secure context, and
// there `navigator.clipboard` does not exist) or refuses it, the text is saved as a
// file instead and the button says so.
export function CopyTextButton({ label, text, fileName, fileType = 'text/markdown', size = 'sm' }: { label: string; text: () => string; fileName: string; fileType?: string; size?: 'sm' | 'md' }) {
  const [done, setDone] = useState<'copied' | 'saved' | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 1800);
    return () => clearTimeout(timer);
  }, [done]);
  const press = () => {
    const value = text();
    const save = () => {
      saveFile(fileName, value, fileType);
      setDone('saved');
    };
    if (!navigator.clipboard?.writeText) save();
    else navigator.clipboard.writeText(value).then(() => setDone('copied'), save);
  };
  return (
    <button type="button" className={size === 'sm' ? 'btn btn-sm' : 'btn'} onClick={press} aria-live="polite">
      {done === 'copied' ? <CheckIcon className="text-success" /> : done === 'saved' ? <DownloadIcon /> : <CopyIcon />}
      {done === 'copied' ? 'Copied' : done === 'saved' ? 'Saved as a file' : label}
    </button>
  );
}
