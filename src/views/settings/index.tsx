import { useState, type FormEvent } from 'react';
import { resolveSettings, type Settings, type SettingsOverrides } from '../../settings';
import { Notice } from '../../ui';

export interface SettingsViewProps {
  readonly current: Settings;
  readonly source: 'build' | 'browser' | 'url';
  readonly loadError?: string;
  /** Persist and apply overrides; `null` restores the build defaults. Throws on invalid values. */
  readonly onSave: (overrides: SettingsOverrides | null) => Settings;
}

const FIELDS: readonly { key: keyof SettingsOverrides; label: string; hint: string }[] = [
  { key: 'rpcUrl', label: 'Sepolia RPC URL', hint: 'HTTPS JSON-RPC endpoint. It must report chain 11155111.' },
  { key: 'ipfsGatewayUrl', label: 'IPFS gateway', hint: 'Path gateway ending in /ipfs/. Content is verified against its CID.' },
  { key: 'arweaveGatewayUrl', label: 'Arweave gateway', hint: 'Content is verified against its transaction data root.' },
  { key: 'modelRegistryAddress', label: 'ModelRegistry address', hint: 'View calls only.' },
  { key: 'agentReputationAdapterAddress', label: 'AgentReputationAdapter address', hint: 'View calls only.' },
  { key: 'securityStakingAddress', label: 'SecurityStaking address', hint: 'View calls only.' },
];

const SOURCE_TEXT = {
  build: 'Using the values built into this site.',
  browser: 'Using values saved in this browser.',
  url: 'Using values from this page URL for this visit. Saving stores them in this browser.',
} as const;

function formValues(s: Settings): Record<keyof SettingsOverrides, string> {
  return {
    rpcUrl: s.rpcUrl,
    ipfsGatewayUrl: s.ipfsGatewayUrl,
    arweaveGatewayUrl: s.arweaveGatewayUrl,
    modelRegistryAddress: s.modelRegistryAddress,
    agentReputationAdapterAddress: s.agentReputationAdapterAddress,
    securityStakingAddress: s.securityStakingAddress,
  };
}

/** Network settings: RPC, gateways and contract addresses, saved in this browser only. */
export default function SettingsView({ current, source, loadError, onSave }: SettingsViewProps) {
  const [values, setValues] = useState(() => formValues(current));
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      resolveSettings(values);
      onSave(values);
      setStatus({ tone: 'ok', text: 'Saved. Reads now use these settings.' });
    } catch (e) {
      setStatus({ tone: 'error', text: (e as Error).message });
    }
  }

  function reset() {
    setValues(formValues(onSave(null)));
    setStatus({ tone: 'ok', text: 'Restored the built-in settings.' });
  }

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <h1 id="settings-title">Network settings</h1>
      <p className="intro">{SOURCE_TEXT[source]} Nothing here is sent anywhere except the endpoints you choose.</p>
      {loadError && (
        <Notice tone="warning" title="Override refused">
          <p>{loadError} The built-in settings are in use.</p>
        </Notice>
      )}
      <form className="settings-form" onSubmit={submit} noValidate>
        {FIELDS.map(({ key, label, hint }) => (
          <label key={key} className="settings-field">
            <span>{label}</span>
            <input name={key} value={values[key]} spellCheck={false} autoComplete="off"
              inputMode="url" onChange={e => setValues({ ...values, [key]: e.target.value })} />
            <small className="ui-muted">{hint}</small>
          </label>
        ))}
        <div className="settings-actions">
          <button type="submit" className="ui-button">Save settings</button>
          <button type="button" className="ui-button" onClick={reset}>Restore defaults</button>
        </div>
        <p role="status" className={status?.tone === 'error' ? 'explorer-error' : 'ui-muted'}>{status?.text ?? ''}</p>
      </form>
      <p className="ui-muted">
        One visit can also use page-URL overrides, for example <code>?rpc=https://…#/</code>, with the names
        rpc, ipfs, arweave, registry, reputation and staking.
      </p>
    </section>
  );
}

export { SettingsView };
