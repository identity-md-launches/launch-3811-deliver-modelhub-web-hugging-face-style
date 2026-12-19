import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toHex } from 'viem';
import { expect, it, vi } from 'vitest';
import { HubProvider, useHub, useLoad, type HubResult, type RepoPage } from './index';
import { createFakeHub } from './testing';
import '../../test/patience';

it('provides a fake hub and reloads a failed lookup', async () => {
  const history = vi.fn()
    .mockResolvedValueOnce({ ok: false, error: { code: 'READ_FAILED', message: 'offline' } })
    .mockResolvedValueOnce({ ok: true, data: { total: 0n, next: null, commits: [] } });
  const hub = createFakeHub({ history });
  const { result } = renderHook(() => ({
    context: useHub(),
    state: useLoad(h => h.history(toHex(1, { size: 32 })), []),
  }), { wrapper: ({ children }) => <HubProvider hub={hub}>{children}</HubProvider> });
  expect(result.current.context).toBe(hub);
  expect(result.current.state.status).toBe('loading');
  await waitFor(() => expect(result.current.state.error?.message).toBe('offline'));
  act(() => result.current.state.reload());
  await waitFor(() => expect(result.current.state).toMatchObject({ status: 'success', data: { commits: [] }, error: null }));
  expect(history).toHaveBeenCalledTimes(2);
  expect(await hub.staking()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
});

it('ignores a late response after dependencies change and catches rejected loaders', async () => {
  let finish!: (result: HubResult<RepoPage>) => void;
  const slow = new Promise<HubResult<RepoPage>>(resolve => { finish = resolve; });
  const hub = createFakeHub({
    async repos(offset) {
      if (offset === 0) return slow;
      if (offset === 1) return { ok: true, data: { total: 2n, rows: [], failed: [] } };
      throw new Error('unexpected');
    },
  });
  const wrapper = ({ children }: { children: ReactNode }) => <HubProvider hub={hub}>{children}</HubProvider>;
  const { result, rerender } = renderHook((page: number) => useLoad(h => h.repos(page, 1), [page]),
    { wrapper, initialProps: 0 });
  rerender(1);
  await waitFor(() => expect(result.current.data?.total).toBe(2n));
  await act(async () => finish({ ok: true, data: { total: 1n, rows: [], failed: [] } }));
  expect(result.current.data?.total).toBe(2n);
  rerender(2);
  expect(result.current.data).toBeNull();
  await waitFor(() => expect(result.current.error?.code).toBe('READ_FAILED'));
});
