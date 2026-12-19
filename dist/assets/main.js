// App shell: header, hash routing and view dispatch.
import { h, mount, status } from './ui/dom.js';
import { Hub } from './lib/hub.js';
import { defaultKV } from './lib/cache.js';
import { DEFAULTS, loadSettings } from './lib/settings.js';
import { parseHash } from './router.js';
import { renderExplorer } from './views/explorer.js';
import { renderRepo } from './views/repo.js';
import { renderLookup, renderSettings, renderStaking } from './views/other.js';

const NAV                     = [['#/', 'Models'], ['#/lookup', 'Lookup'], ['#/staking', 'Staking'], ['#/settings', 'Settings']];
let hub = new Hub(loadSettings(), defaultKV());
const main = document.getElementById('main')               ;
const nav = document.getElementById('nav')               ;
const net = document.getElementById('net')               ;

function drawChrome(active        )       {
  mount(nav, ...NAV.map(([href, label]) => h('a', { href, class: 'nav-link', 'aria-current': active === href ? 'page' : null }, label)));
  const custom = (Object.keys(DEFAULTS)                             ).some((k) => hub.settings[k].toLowerCase() !== DEFAULTS[k].toLowerCase());
  net.textContent = custom ? 'Sepolia · custom' : 'Sepolia';
  net.title = custom ? 'Custom RPC, gateway or contract settings are active' : 'Ethereum Sepolia (11155111), default contracts';
}

let seq = 0;
async function route()                {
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
    mount(main, status('error', `Something failed: ${(e         ).message}`));
  }
  const h1 = main.querySelector('h1');
  if (my === seq && head && h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); void route(); });
void route();


//# sourceURL=main.ts