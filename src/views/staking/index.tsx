import { zeroAddress, type Address as Account } from 'viem';
import { FROZEN_NOTICE } from '../../chain/staking';
import { useHub, useLoad, type StakingSnapshot } from '../../data';
import { Address, AsyncState, Notice } from '../../ui';

function AccountValue({ value, label }: { value: Account; label: string }) {
  return value === zeroAddress ? <>Unset</> : <Address value={value} label={label} />;
}

function Snapshot({ data }: { data: StakingSnapshot }) {
  return (
    <>
      <p>Sepolia · Block {data.blockNumber.toString()}</p>
      <dl style={{ overflowWrap: 'anywhere' }}>
        <dt>Owner</dt>
        <dd><AccountValue value={data.owner} label="owner" /></dd>
        <dt>Treasury</dt>
        <dd><AccountValue value={data.treasury} label="treasury" /></dd>
        <dt>Dispute resolver</dt>
        <dd><AccountValue value={data.disputeResolver} label="dispute resolver" /></dd>
        <dt>Dispute threshold</dt>
        <dd>{data.disputeThreshold.toString()}</dd>
      </dl>
      <h2>Supported tokens ({data.tokenCount})</h2>
      {data.partial && (
        <Notice tone="warning" title="Partial results">
          Some token data could not be read.
          {data.failedIndexes.length > 0 && <p>Missing token indexes: {data.failedIndexes.join(', ')}</p>}
        </Notice>
      )}
      {data.tokenCount === 0 && <AsyncState status="empty" message="No supported tokens." />}
      {data.tokens.length > 0 && (
        <ul>
          {data.tokens.map(({ token, index, decimals, supported }) => (
            <li key={index}>
              <AccountValue value={token} label={`token at index ${index}`} />
              <p>Decimals: {decimals ?? 'Unavailable'} · Support: {supported === null ? 'Unknown' : supported ? 'Yes' : 'No'}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function StakingView() {
  const hub = useHub();
  const state = useLoad(() => hub.staking(), [hub]);
  return (
    <section aria-label="Security staking">
      <h1>Security staking</h1>
      <Notice tone="frozen">{FROZEN_NOTICE}</Notice>
      {state.status === 'loading' && <AsyncState status="loading" message="Loading staking data…" />}
      {state.status === 'error' && <AsyncState status="error" error={state.error.message} onRetry={state.reload} />}
      {state.status === 'success' && <Snapshot data={state.data} />}
    </section>
  );
}
