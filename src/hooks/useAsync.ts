import { useEffect, useState } from 'react';

export type AsyncState<T> =
  | { status: 'loading' }
  | { status: 'done'; value: T }
  | { status: 'error'; error: string };

/** Runs an async loader when `key` changes, aborting the previous run. */
export function useAsync<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>): AsyncState<T> | null {
  const [state, setState] = useState<{ key: string; s: AsyncState<T> } | null>(null);
  useEffect(() => {
    if (key == null) return;
    const ctrl = new AbortController();
    setState({ key, s: { status: 'loading' } });
    load(ctrl.signal).then(
      (value) => !ctrl.signal.aborted && setState({ key, s: { status: 'done', value } }),
      (err) => !ctrl.signal.aborted && setState({ key, s: { status: 'error', error: err instanceof Error ? err.message : String(err) } }),
    );
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key == null) return null;
  return state?.key === key ? state.s : { status: 'loading' };
}
