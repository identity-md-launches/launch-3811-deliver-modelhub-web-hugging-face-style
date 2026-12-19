// Hash router: #/path?query. Works from any gateway subpath because nothing depends on location.pathname.
export interface Route { path: string[]; query: URLSearchParams }
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [p, q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}
export function navigate(to: string): void {
  location.hash = to.startsWith('#') ? to : `#${to}`;
}
