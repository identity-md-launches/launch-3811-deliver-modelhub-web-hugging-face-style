/**
 * Read-only access to the SecurityStaking contract on Sepolia.
 *
 * Exposes the view-only ABI subset, a snapshot reader that reads every value
 * at one block, and the client-policy {@link FROZEN_NOTICE}. Nothing in this
 * module signs, sends or simulates a transaction.
 *
 * @packageDocumentation
 */
export { securityStakingReadAbi } from './abi.ts';
export {
  createStakingReader,
  DEFAULT_MAX_TOKENS,
  FROZEN_NOTICE,
  type SnapshotOptions,
  type StakingClient,
  type StakingReader,
  type StakingReaderOptions,
  type StakingSnapshot,
  type StakingToken,
} from './reader.ts';
