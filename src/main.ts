// App shell: header, hash routing and view dispatch.
import { h, mount, status } from './ui/dom.ts';
import { Hub } from './lib/hub.ts';
import { defaultKV } from './lib/cache.ts';
import { DEFAULTS, loadSettings } from './lib/settings.ts';
import { parseHash } from './router.ts';
import { renderExplorer } from './views/explorer.ts';
import { renderRepo } from './views/repo.ts';
import { renderLookup, renderSettings, renderStaking } from './views/other.ts';

const NAV: [string, string][] = [['#/', 'Models'], ['#/lookup', 'Lookup'], ['#/staking', 'Staking'], ['#/settings', 'Settings']];
let hub = new Hub(loadSettings(), defaultKV());
const main = document.getElementById('main') as HTMLElement;
const nav = document.getElementById('nav') as HTMLElement;
const net = document.getElementById('net') as HTMLElement;

function drawChrome(active: string): void {
  mount(nav, ...NAV.map(([href, label]) => h('a', { href, class: 'nav-link', 'aria-current': active === href ? 'page' : null }, label)));
  const custom = (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).some((k) => hub.settings[k].toLowerCase() !== DEFAULTS[k].toLowerCase());
  net.textContent = custom ? 'Sepolia · custom' : 'Sepolia';
  net.title = custom ? 'Custom RPC, gateway or contract settings are active' : 'Ethereum Sepolia (11155111), default contracts';
}

let seq = 0;
async function route(): Promise<void> {
  const r = parseHash(location.hash);
  const my = ++seq;
  const [head, id, sub] = r.path;
  drawChrome(head === 'repo' || head === 'commit' ? '#/' : `#/${head ?? ''}`);
  try {
    if (!head) await renderExplorer(main, hub);
    else if (head === 'repo' && id) await renderRepo(main, hub, id, sub === 'files' ? 'files' : sub === 'reputation' ? 'reputation' : 'card', r.query);
    else if (head === 'commit' && id) {
      const hit = await hub.lookup(id);
      if (my !== seq) return;
      if (hit) location.replace(`#/repo/${hit.repoId}?commit=${id}`);
      else mount(main, status('error', `Commit ${id} is not in this registry.`));
    } else if (head === 'lookup') renderLookup(main, hub);
    else if (head === 'staking') await renderStaking(main, hub);
    else if (head === 'settings') renderSettings(main, hub.settings, () => { hub = new Hub(loadSettings(), defaultKV()); location.hash = '#/'; });
    else mount(main, h('h1', {}, 'Page not found'), h('p', {}, h('a', { href: '#/' }, 'Back to models')));
  } catch (e) {
    mount(main, status('error', `Something failed: ${(e as Error).message}`));
  }
  const h1 = main.querySelector('h1');
  if (my === seq && head && h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); void route(); });
void route();
