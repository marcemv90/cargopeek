import { HistoryIcon, XIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import { loadText } from '../lib/contents';
import type { Layer } from '../lib/image';
import type { ImageRef } from '../lib/ref';

// Text content only: the file comes from an untrusted image and is shown as
// plain text, never as HTML.
export function FilePreview({ image, layer, path, onHistory, onClose }: {
  image: ImageRef;
  layer: Layer;
  path: string;
  // Opens the History tab on this path.
  onHistory: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('Loading...');

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    const cancel = new AbortController();
    loadText(image, layer, path, cancel.signal).then(
      (result) => {
        if (cancel.signal.aborted) return;
        if (result.kind === 'missing') setText('File not found in layer.');
        else if (result.kind === 'large') setText('File is larger than 1 MB, preview not available.');
        else if (result.kind === 'binary') setText('Binary file.');
        else setText(result.text);
      },
      (err: Error) => { if (!cancel.signal.aborted) setText(err.message); },
    );
    return () => cancel.abort();
  }, [image, layer, path]);

  return (
    <dialog ref={dialog} onClose={onClose} aria-label={`Preview of /${path}`}>
      <header>
        <strong>/{path}</strong>
        <button className="btn btn-sm" onClick={() => { dialog.current?.close(); onHistory(path); }}><HistoryIcon /> History</button>
        <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close preview" onClick={() => dialog.current?.close()}><XIcon /></button>
      </header>
      <pre>{text}</pre>
    </dialog>
  );
}
