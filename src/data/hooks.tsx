import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type DependencyList, type ReactNode,
} from 'react';
import type { Hub, HubError, HubResult } from './index';

const HubContext = createContext<Hub | null>(null);

export function HubProvider({ hub, children }: { hub: Hub; children: ReactNode }) {
  return <HubContext.Provider value={hub}>{children}</HubContext.Provider>;
}

export function useHub(): Hub {
  const hub = useContext(HubContext);
  if (!hub) throw new Error('useHub requires a HubProvider');
  return hub;
}

export type LoadState<T> = { reload: () => void } & (
  | { status: 'loading'; data: null; error: null }
  | { status: 'success'; data: T; error: null }
  | { status: 'error'; data: null; error: HubError }
);

/** useLoad(hub => hub.repo(id), [id]). List all captured inputs in deps.
 * Reload repeats the request under the hub's normal cache policy. */
export function useLoad<T>(fn: (hub: Hub) => Promise<HubResult<T>>, deps: DependencyList): LoadState<T> {
  const hub = useHub();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  const request = useMemo(() => () => fn(hub), [hub, revision, ...deps]);
  const [settled, setSettled] = useState<{ request: typeof request; result: HubResult<T> }>();

  useEffect(() => {
    let active = true;
    async function load() {
      let result: HubResult<T>;
      try {
        result = await request();
      } catch {
        result = { ok: false, error: { code: 'READ_FAILED', message: 'Could not load hub data.' } };
      }
      if (active) setSettled({ request, result });
    }
    void load();
    return () => { active = false; };
  }, [request]);

  if (settled?.request !== request) return { status: 'loading', data: null, error: null, reload };
  const { result } = settled;
  return result.ok
    ? { status: 'success', data: result.data, error: null, reload }
    : { status: 'error', data: null, error: result.error, reload };
}
