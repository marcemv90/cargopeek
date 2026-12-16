import { XIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import type { Layer } from '../lib/image';
import { extractFile } from '../lib/layers';
import type { ImageRef } from '../lib/ref';

// Text content only: the file comes from an untrusted image and is shown as
// plain text, never as HTML.
export function FilePreview({ image, layer, path, onClose }: { image: ImageRef; layer: Layer; path: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('Loading...');

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    const cancel = new AbortController();
    extractFile(image, layer, path, cancel.signal).then(
      (result) => {
        if (cancel.signal.aborted) return;
        if (!result) setText('File not found in layer.');
        else if ('tooLarge' in result) setText('File is larger than 1 MB, preview not available.');
        else if (result.bytes.includes(0)) setText('Binary file.');
        else setText(new TextDecoder().decode(result.bytes));
      },
      (err: Error) => { if (!cancel.signal.aborted) setText(err.message); },
    );
    return () => cancel.abort();
  }, [image, layer, path]);

  return (
    <dialog ref={dialog} onClose={onClose} aria-label={`Preview of /${path}`}>
      <header>
        <strong>/{path}</strong>
        <button className="btn btn-invisible btn-icon btn-sm" aria-label="Close preview" onClick={() => dialog.current?.close()}><XIcon /></button>
      </header>
      <pre>{text}</pre>
    </dialog>
  );
}
