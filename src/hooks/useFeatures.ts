import { useEffect, useState } from 'react';
import { getFeatures } from '../lib/api';
import type { Features } from '../lib/api';

let known: Promise<Features> | undefined;

// What the server lets the page do. `undefined` while it is being asked and `null`
// when the answer could not be had; the page then does nothing on its own that
// sends data away, and leaves it to the user.
export function useFeatures(): Features | null | undefined {
  const [features, setFeatures] = useState<Features | null | undefined>();
  useEffect(() => {
    let stale = false;
    // One answer for the whole visit; a failed one is asked again next time.
    const asked = (known ??= getFeatures().catch((err: unknown) => { known = undefined; throw err; }));
    asked.then(
      (value) => { if (!stale) setFeatures(value); },
      () => { if (!stale) setFeatures(null); },
    );
    return () => { stale = true; };
  }, []);
  return features;
}
