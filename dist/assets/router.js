// Hash router: #/path?query. Works from any gateway subpath because nothing depends on location.pathname.
                                                                 
export function parseHash(hash        )        {
  const raw = hash.replace(/^#/, '') || '/';
  const [p, q = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
}
export function navigate(to        )       {
  location.hash = to.startsWith('#') ? to : `#${to}`;
}


//# sourceURL=router.ts