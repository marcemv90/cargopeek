import { useEffect, useRef } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

// A modal window on the native <dialog>: it traps focus, closes with Escape and
// closes when the page behind it is clicked.
//
// A click on the backdrop reaches the <dialog> itself, but so does the end of a
// drag that started inside it (selecting text and letting go outside), so the
// press must also have started outside the box before it closes.
export function Modal({ label, className, onClose, onCancel, children }: {
  label: string;
  className?: string;
  // Called once the window is closed, however it was closed.
  onClose: () => void;
  // Escape was pressed. Call `preventDefault` to keep the window open.
  onCancel?: (event: SyntheticEvent) => void;
  // Gets the function that closes the window.
  children: (close: () => void) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);

  useEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
  }, []);

  const close = () => dialog.current?.close();
  const outside = (el: HTMLDialogElement, x: number, y: number): boolean => {
    const box = el.getBoundingClientRect();
    return x < box.left || x > box.right || y < box.top || y > box.bottom;
  };

  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={label}
      onClose={onClose}
      onCancel={onCancel}
      onMouseDown={(e) => { pressedOutside.current = e.target === e.currentTarget && outside(e.currentTarget, e.clientX, e.clientY); }}
      onClick={(e) => {
        const press = pressedOutside.current;
        pressedOutside.current = false;
        if (press && e.target === e.currentTarget && outside(e.currentTarget, e.clientX, e.clientY)) close();
      }}
    >
      {children(close)}
    </dialog>
  );
}
