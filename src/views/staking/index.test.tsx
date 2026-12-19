import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { zeroAddress } from 'viem';
import { FROZEN_NOTICE } from '../../chain/staking';
import { HubProvider, type Hub, type StakingSnapshot } from '../../data';
import { createFakeHub } from '../../data/testing';
import StakingView from './index';
import '../../../test/patience';

afterEach(cleanup);

const empty: StakingSnapshot = {
  blockNumber: 123n, disputeThreshold: 9007199254740993n,
  owner: zeroAddress, treasury: zeroAddress, disputeResolver: zeroAddress, resolverSet: false,
  tokenCount: 0, tokens: [], failedIndexes: [], partial: false,
};

function show(staking: Hub['staking']) {
  render(<HubProvider hub={createFakeHub({ staking })}><StakingView /></HubProvider>);
}

it('shows the freeze while waiting for the snapshot', () => {
  show(() => new Promise(() => {}));
  expect(screen.getByText(/Loading staking/)).toBeTruthy();
  expect(screen.getByText(FROZEN_NOTICE)).toBeTruthy();
});

it('keeps exact values and labels unset addresses without tokens', async () => {
  show(async () => ({ ok: true, data: empty }));
  await screen.findByText('No supported tokens.');
  expect(screen.getByText(/Block 123/)).toBeTruthy();
  expect(screen.getByText('9007199254740993')).toBeTruthy();
  expect(screen.getAllByText('Unset')).toHaveLength(3);
  expect(screen.getByText(FROZEN_NOTICE)).toBeTruthy();
});

it('preserves readable tokens and distinguishes missing fields from zero', async () => {
  const token = '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b';
  show(async () => ({ ok: true, data: {
    ...empty, tokenCount: 3, partial: true, failedIndexes: [1],
    tokens: [
      { token, index: 0, decimals: 0, supported: true },
      { token: zeroAddress, index: 2, decimals: null, supported: null },
    ],
  } }));
  await screen.findByText('Missing token indexes: 1');
  expect(screen.getByText(token)).toBeTruthy();
  expect(screen.getByText(/Decimals: 0/)).toBeTruthy();
  expect(screen.getByText(/Decimals: Unavailable · Support: Unknown/)).toBeTruthy();
  expect(screen.getByText(FROZEN_NOTICE)).toBeTruthy();
});

it('keeps the freeze after a read error and allows retry', async () => {
  let calls = 0;
  show(async () => ++calls === 1
    ? { ok: false, error: { code: 'READ_FAILED', message: 'Offline' } }
    : { ok: true, data: empty });
  await screen.findByText('Offline');
  expect(screen.getByText(FROZEN_NOTICE)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No supported tokens.');
  expect(calls).toBe(2);
});
