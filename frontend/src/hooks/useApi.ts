import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { subscribe } from '../services/api';

type State<T> = { data: T | undefined; error: unknown; loading: boolean };

/**
 * Run an async service call and keep its result. Re-runs when `deps` change and when
 * server data changes (e.g. after a vote). Previous data stays visible while reloading.
 */
export function useApi<T>(fn: () => Promise<T>, deps: DependencyList, opts: { live?: boolean } = {}) {
  const { live = true } = opts;
  const [state, setState] = useState<State<T>>({ data: undefined, error: undefined, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const callId = useRef(0);

  const run = useCallback(() => {
    const id = ++callId.current;
    setState((s) => ({ ...s, loading: true }));
    fnRef
      .current()
      .then((data) => id === callId.current && setState({ data, error: undefined, loading: false }))
      .catch((error) => id === callId.current && setState((s) => ({ data: s.data, error, loading: false })));
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, deps);

  useEffect(() => (live ? subscribe(run) : undefined), [live, run]);

  return { ...state, reload: run };
}
