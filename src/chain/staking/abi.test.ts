import { describe, expect, it } from 'vitest';
import { decodeFunctionResult, encodeFunctionResult, toFunctionSelector, zeroAddress } from 'viem';
import json from './abi.json';
import { securityStakingReadAbi } from './abi.ts';

const READ_NAMES = [
  'owner',
  'treasury',
  'disputeResolver',
  'disputeThreshold',
  'supportedStablecoinCount',
  'supportedStablecoinAt',
  'stablecoinDecimals',
  'isSupportedStablecoin',
];

type Entry = { type: string; name?: string; stateMutability?: string };
const full = json as Entry[];

describe('securityStakingReadAbi', () => {
  it('is a top-level array JSON ABI', () => {
    expect(Array.isArray(json)).toBe(true);
  });

  it('holds exactly the eight read functions', () => {
    const fns = securityStakingReadAbi.filter((e) => e.type === 'function').map((e) => e.name);
    expect([...fns].sort()).toEqual([...READ_NAMES].sort());
  });

  it('every entry equals its JSON counterpart', () => {
    for (const entry of securityStakingReadAbi) {
      const matches = full.filter((j) => j.type === entry.type && j.name === entry.name);
      expect(matches).toHaveLength(1);
      expect(entry).toEqual(matches[0]);
    }
  });

  it('holds every error of the JSON and nothing else besides the functions', () => {
    const jsonErrors = full.filter((j) => j.type === 'error');
    const errors = securityStakingReadAbi.filter((e) => e.type === 'error');
    expect(errors).toEqual(jsonErrors);
    expect(securityStakingReadAbi).toHaveLength(READ_NAMES.length + jsonErrors.length);
  });

  it('holds nothing that writes', () => {
    for (const entry of securityStakingReadAbi as readonly Entry[]) {
      expect(['function', 'error']).toContain(entry.type);
      if (entry.type === 'function') expect(['view', 'pure']).toContain(entry.stateMutability);
    }
    const writers = full.filter((j) => j.type === 'function' && j.stateMutability !== 'view' && j.stateMutability !== 'pure');
    expect(writers.length).toBeGreaterThan(0);
    for (const w of writers) expect(securityStakingReadAbi.some((e) => e.name === w.name)).toBe(false);
  });

  it('has the expected selectors', () => {
    expect(toFunctionSelector('owner()')).toBe('0x8da5cb5b');
    expect(toFunctionSelector('supportedStablecoinAt(uint256)')).toMatch(/^0x[0-9a-f]{8}$/);
  });
});

describe('ABI decoding of every function', () => {
  const abi = securityStakingReadAbi;
  const a = '0x1111111111111111111111111111111111111111';
  const cases = [
    ['owner', a],
    ['treasury', '0x2222222222222222222222222222222222222222'],
    ['disputeResolver', zeroAddress],
    ['disputeThreshold', 3n],
    ['supportedStablecoinCount', 2n],
    ['supportedStablecoinAt', '0x3333333333333333333333333333333333333333'],
    ['stablecoinDecimals', 6],
    ['isSupportedStablecoin', true],
  ] as const;

  it('covers all eight functions', () => {
    expect(cases.map((c) => c[0]).sort()).toEqual([...READ_NAMES].sort());
  });

  for (const [functionName, value] of cases) {
    it(`round-trips ${functionName}`, () => {
      const data = encodeFunctionResult({ abi, functionName, result: value } as never);
      const decoded = decodeFunctionResult({ abi, functionName, data } as never);
      expect(decoded).toEqual(value);
    });
  }
});
