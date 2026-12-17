import { useEffect, useState } from 'react';

// True once `on` has been true for `ms`, false as soon as it is not. It keeps a
// card that would only flash (a cached layer is read in a few milliseconds)
// from pushing the page down and back up.
export function useDelayed(on: boolean, ms: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && shown;
}
