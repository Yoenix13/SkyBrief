import { useSyncExternalStore } from 'react';

/**
 * State the weather layer reports to the legend: loading/error, data time, and the value
 * under the cursor. Kept outside React state so mouse moves don't re-render the whole app.
 */

export interface WxState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  message: string | null;
  /** When the data on screen is valid for (unix seconds). */
  time: number | null;
  /** E.g. number of stations or SIGMETs on the map. */
  count: number | null;
  /** Readout of the value under the cursor. */
  hover: string | null;
}

let state: WxState = { status: 'idle', message: null, time: null, count: null, hover: null };
const listeners = new Set<() => void>();

export function setWx(patch: Partial<WxState>) {
  const next = { ...state, ...patch };
  if ((Object.keys(patch) as (keyof WxState)[]).every((k) => next[k] === state[k])) return;
  state = next;
  listeners.forEach((l) => l());
}

export function resetWx() {
  setWx({ status: 'idle', message: null, time: null, count: null, hover: null });
}

export function useWx(): WxState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
