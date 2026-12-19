// modelhub.manifest/1: mirrors the modelhub-cli manifest types and validates untrusted JSON.
export const MANIFEST_SCHEMA = 'modelhub.manifest/1';
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const SOURCE_TYPES = ['bittorrent-v1', 'bittorrent-v2', 'ipfs', 'arweave', 'filecoin', 'sia', 'swarm', 'walrus', 'https']         ;
                                                            
                                                           
                                                                                                               
                                                          
                                                     
                                                                                                            
                                                                      
                                                                                                                                                         
                                                                                                                                                                                                  

                                                                                                  
const isObj = (v         )                               => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA = /^(0x)?[0-9a-f]{64}$/i;
const HASH32 = /^0x[0-9a-fA-F]{64}$/;

export function isKnownSource(t        )                       {
  return (SOURCE_TYPES                     ).includes(t);
}
export function normalizeSha(s        )         {
  return s.toLowerCase().replace(/^0x/, '');
}

export function validateManifest(input         )                   {
  const e           = [];
  const str = (v         , path        , allowEmpty = false)              => {
    if (typeof v !== 'string' || (!allowEmpty && v.length === 0)) { e.push(`${path} must be a${allowEmpty ? '' : ' non-empty'} string`); return false; }
    return true;
  };
  const num = (v         , path        , min = 0)              => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) { e.push(`${path} must be a number ≥ ${min}`); return false; }
    return true;
  };
  if (!isObj(input)) return { ok: false, errors: ['manifest must be a JSON object'] };
  if (input.schema !== MANIFEST_SCHEMA) return { ok: false, errors: [`schema must be "${MANIFEST_SCHEMA}" (got ${JSON.stringify(input.schema)})`] };
  str(input.name, 'name');
  str(input.license, 'license');
  if (!Array.isArray(input.links)) e.push('links must be an array');
  else input.links.forEach((l, i) => { if (!isObj(l)) e.push(`links[${i}] must be an object`); else { str(l.rel, `links[${i}].rel`); str(l.href, `links[${i}].href`); } });
  const hw = input.hardware;
  if (!isObj(hw)) e.push('hardware must be an object');
  else {
    num(hw.minRamGb, 'hardware.minRamGb');
    if (hw.minVramGb !== null) num(hw.minVramGb, 'hardware.minVramGb');
    if (!Array.isArray(hw.accelerators) || hw.accelerators.some((a) => typeof a !== 'string')) e.push('hardware.accelerators must be an array of strings');
    str(hw.notes, 'hardware.notes', true);
  }
  const rd = input.readme;
  if (!isObj(rd)) e.push('readme must be an object');
  else { str(rd.uri, 'readme.uri'); if (typeof rd.sha256 !== 'string' || !SHA.test(rd.sha256)) e.push('readme.sha256 must be a 32-byte hex digest'); }
  if (!Array.isArray(input.mergeParents) || input.mergeParents.some((p) => typeof p !== 'string' || !HASH32.test(p))) e.push('mergeParents must be an array of 0x-prefixed 32-byte commit hashes');
  if (!Array.isArray(input.builds)) e.push('builds must be an array');
  else {
    const ids = new Set        ();
    input.builds.forEach((b, i) => {
      const p = `builds[${i}]`;
      if (!isObj(b)) { e.push(`${p} must be an object`); return; }
      if (str(b.id, `${p}.id`)) { if (ids.has(b.id)) e.push(`${p}.id "${b.id}" is duplicated`); ids.add(b.id); }
      str(b.format, `${p}.format`);
      if (b.quantization !== undefined) str(b.quantization, `${p}.quantization`);
      if (b.bittorrent !== undefined) {
        if (!isObj(b.bittorrent)) e.push(`${p}.bittorrent must be an object`);
        else {
          if (b.bittorrent.infoHash !== undefined && !(typeof b.bittorrent.infoHash === 'string' && /^[0-9a-f]{40}$/i.test(b.bittorrent.infoHash))) e.push(`${p}.bittorrent.infoHash must be 40 hex chars`);
          if (b.bittorrent.infoHashV2 !== undefined && !(typeof b.bittorrent.infoHashV2 === 'string' && /^[0-9a-f]{64}$/i.test(b.bittorrent.infoHashV2))) e.push(`${p}.bittorrent.infoHashV2 must be 64 hex chars`);
        }
      }
      num(b.sizeBytes, `${p}.sizeBytes`);
      if (typeof b.sha256 !== 'string' || !SHA.test(b.sha256)) e.push(`${p}.sha256 must be a 32-byte hex digest`);
      if (!Array.isArray(b.shards)) e.push(`${p}.shards must be an array`);
      else b.shards.forEach((s, j) => {
        const q = `${p}.shards[${j}]`;
        if (!isObj(s)) { e.push(`${q} must be an object`); return; }
        num(s.index, `${q}.index`);
        str(s.path, `${q}.path`);
        num(s.sizeBytes, `${q}.sizeBytes`);
        if (typeof s.sha256 !== 'string' || !SHA.test(s.sha256)) e.push(`${q}.sha256 must be a 32-byte hex digest`);
        if (!Array.isArray(s.sources)) e.push(`${q}.sources must be an array`);
        else s.sources.forEach((src, k) => { if (!isObj(src)) e.push(`${q}.sources[${k}] must be an object`); else { str(src.type, `${q}.sources[${k}].type`); str(src.ref, `${q}.sources[${k}].ref`); } });
      });
    });
  }
  return e.length ? { ok: false, errors: e } : { ok: true, manifest: input                        };
}

export function parseManifestBytes(bytes            )                   {
  if (bytes.length > MAX_MANIFEST_BYTES) return { ok: false, errors: [`manifest is ${bytes.length} bytes; the limit is 1 MiB`] };
  let json         ;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return { ok: false, errors: ['manifest is not valid UTF-8 JSON'] }; }
  return validateManifest(json);
}

export function magnetFor(b       )                {
  const bt = b.bittorrent;
  if (!bt || (!bt.infoHash && !bt.infoHashV2)) return null;
  const parts           = [];
  if (bt.infoHash) parts.push(`xt=urn:btih:${bt.infoHash.toLowerCase()}`);
  if (bt.infoHashV2) parts.push(`xt=urn:btmh:1220${bt.infoHashV2.toLowerCase()}`);
  parts.push(`dn=${encodeURIComponent(b.id)}`);
  return `magnet:?${parts.join('&')}`;
}
export const STREAM_HASH_LIMIT = 2 * 1024 ** 3;


//# sourceURL=lib/manifest.ts