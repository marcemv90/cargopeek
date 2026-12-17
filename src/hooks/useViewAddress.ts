import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { chooseMove } from '../lib/viewurl';

const fromOf = (state: unknown): string | null => {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' ? from : null;
};

// Keeps the state of a page and its address the same thing, in both directions:
//  - the address follows `view`, with a history entry per place the user goes to (see
//    `chooseMove`), so the Back button walks back through tabs, folders and files;
//  - `view` follows the address when something else changes it: Back, Forward, an edited
//    hash. `apply` receives what the address now says.
// The state starts from the address, which the page does on its own with `read`.
//
// `synced` is the query of the entry the user is on as far as this page knows: the one
// it last wrote or last read. It is not the router's location, which can be a render
// behind: a window closing right after a link was followed (the dialog's `close` event
// comes later than the click) would see the old address, and push the same view twice.
// The address is applied when it differs from `synced`; the view is written, as a move,
// when its query differs from it. `from` is the query of the entry this one was pushed
// from, kept in the entry's state so it survives a reload.
//
// `view` must change only when something the address holds changes: a text typed in a
// filter is not part of it, so the page memoises the view on the fields it writes.
export function useViewAddress<V>(options: {
  view: V;
  read: (params: URLSearchParams) => V;
  write: (view: V, params: URLSearchParams) => URLSearchParams;
  // The path and query of a set of parameters.
  to: (params: URLSearchParams) => string;
  // The parameters that make up a window over the view, for an address.
  overlays: (params: URLSearchParams) => readonly string[];
  apply: (view: V) => void;
}): void {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const search = params.toString();
  const synced = useRef(search);
  // The entry the router shows; `from` follows it whenever it moves to another.
  const entry = useRef(location.key);
  const from = useRef(fromOf(location.state));
  if (entry.current !== location.key) {
    entry.current = location.key;
    from.current = fromOf(location.state);
  }
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (search === synced.current) return;
    synced.current = search;
    const { read, apply } = latest.current;
    apply(read(new URLSearchParams(search)));
  }, [search]);

  const { view } = options;
  useEffect(() => {
    const { read, write, to, overlays } = latest.current;
    const current = synced.current;
    const canon = (query: string) => write(read(new URLSearchParams(query)), new URLSearchParams(query)).toString();
    const next = write(view, new URLSearchParams(current)).toString();
    const move = chooseMove(current, next, { canon, overlays, from: from.current });
    if (move === 'stay') return;
    synced.current = next;
    if (move === 'back') {
      from.current = null;
      navigate(-1);
    } else if (move === 'push') {
      from.current = current;
      navigate(to(new URLSearchParams(next)), { state: { from: current } });
    } else {
      navigate(to(new URLSearchParams(next)), { replace: true, state: from.current === null ? undefined : { from: from.current } });
    }
  }, [view, navigate]);
}
