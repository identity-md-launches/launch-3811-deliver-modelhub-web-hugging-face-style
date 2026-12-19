import { h, mount, status, loading, addressEl, copyButton } from '../ui/dom.js';
                                         
import { ZERO_ADDR } from '../lib/hub.js';
                                                   
import { CHAIN_ID, DEFAULTS, resetSettings, saveSettings, validateSettings } from '../lib/settings.js';
import { formatFixed } from './repo.js';
import { searchForm } from './explorer.js';

export const FROZEN_NOTICE = 'Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06';

export async function renderStaking(root             , hub     )                {
  const frozen = status('warn', h('strong', {}, FROZEN_NOTICE), '. Staking is shown read-only. This site never opens positions or votes.');
  mount(root, h('h1', {}, 'Security staking'), frozen, loading());
  try {
    const s = await hub.staking();
    const addr = (a        ) => (a.toLowerCase() === ZERO_ADDR ? h('span', { class: 'muted' }, 'none') : h('span', { class: 'addr-row' }, addressEl(a), copyButton(a)));
    mount(root, h('h1', {}, 'Security staking'), frozen,
      h('section', { class: 'panel' }, h('h2', {}, 'Contract roles'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Contract'), h('dd', {}, addr(hub.settings.staking)),
          h('dt', {}, 'Owner'), h('dd', {}, addr(s.owner)),
          h('dt', {}, 'Pending owner'), h('dd', {}, addr(s.pendingOwner)),
          h('dt', {}, 'Treasury'), h('dd', {}, addr(s.treasury)),
          h('dt', {}, 'Dispute resolver'), h('dd', {}, addr(s.disputeResolver)),
          h('dt', {}, 'Dispute threshold'), h('dd', {}, String(s.disputeThreshold)),
          h('dt', {}, 'Model registry'), h('dd', {}, addr(s.modelRegistry)))),
      h('section', { class: 'panel' }, h('h2', {}, `Supported tokens (${s.tokens.length})`),
        s.tokens.length ? h('ul', { class: 'claims' }, ...s.tokens.map((t) => h('li', {}, h('div', { class: 'addr-row' }, addressEl(t.address), copyButton(t.address)),
          h('p', { class: 'help' }, `decimals ${t.decimals ?? 'unknown'} · minimum stake ${t.minStake === null ? 'unknown' : t.decimals !== null ? formatFixed(t.minStake, t.decimals) : String(t.minStake)}`))))
          : h('p', { class: 'muted' }, 'No supported tokens.')));
  } catch (e) {
    mount(root, h('h1', {}, 'Security staking'), frozen, status('error', `Could not read SecurityStaking: ${(e         ).message}`));
  }
}

export function renderLookup(root             , hub     )       {
  mount(root, h('h1', {}, 'Look up a repo or commit'),
    h('p', { class: 'lede' }, 'Paste a slug, a 32-byte repoId or a commitHash. A commit opens its repo with that commit selected.'),
    searchForm(hub));
}

export function renderSettings(root             , current          , onSave            )       {
  const fields                                     = [
    ['rpcUrl', 'Sepolia RPC URL', 'url'], ['ipfsGateway', 'IPFS gateway', 'url'], ['arweaveGateway', 'Arweave gateway', 'url'],
    ['registry', 'ModelRegistry address', 'text'], ['reputation', 'AgentReputationAdapter address', 'text'], ['staking', 'SecurityStaking address', 'text'],
  ];
  const msg = h('div', { 'aria-live': 'polite' });
  const inputs = new Map                                  ();
  const form = h('form', { class: 'settings', novalidate: true },
    ...fields.map(([k, label, type]) => {
      const input = h('input', { id: `s-${k}`, name: k, type, value: current[k], autocomplete: 'off', spellcheck: 'false' })                    ;
      inputs.set(k, input);
      return h('div', { class: 'field' }, h('label', { for: `s-${k}`, class: 'label' }, label), input, h('p', { class: 'help' }, `Default ${DEFAULTS[k]}`));
    }),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save settings'),
      h('button', { type: 'button', class: 'btn', onclick: () => { resetSettings(); onSave(); } }, 'Reset to defaults')),
    msg)                   ;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const next = { ...current };
    for (const [k, input] of inputs) next[k] = input.value.trim();
    const errs = validateSettings(next);
    const bad = new Set        ();
    for (const [k] of inputs) if (validateSettings({ ...DEFAULTS, [k]: next[k] }).length) bad.add(k);
    for (const [k, input] of inputs) if (bad.has(k)) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute?.('aria-invalid');
    if (errs.length) {
      mount(msg, status('error', h('ul', {}, ...errs.map((e) => h('li', {}, e)))));
      const first = fields.find(([k]) => bad.has(k));
      if (first) inputs.get(first[0])?.focus();
      return;
    }
    saveSettings(next);
    onSave();
  });
  mount(root, h('h1', {}, 'Network settings'),
    h('p', { class: 'lede' }, `Chain ${CHAIN_ID} (Ethereum Sepolia). Overrides stay in this browser. You can also pass ?rpc=, ?ipfs=, ?arweave=, ?registry=, ?reputation= or ?staking= in the page URL.`),
    form);
}


//# sourceURL=views/other.ts