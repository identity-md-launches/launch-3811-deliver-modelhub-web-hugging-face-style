import { useEffect, useRef, useState } from 'react';
import { useHub, useLoad, type CommitRow, type RepoRow } from '../../data';
import {
  canHashInBrowser, describeSource, formatBytes, hashFile, magnetLinks, verifyCommand,
} from '../../files';
import type { ManifestBuild, ManifestShard } from '../../manifest';
import { AsyncState, CopyButton, HashText, Notice, Tabs, type Bytes32 } from '../../ui';
import './files.css';

const command = verifyCommand('manifest.json', './model');

function Digest({ value, label }: { value: string; label: string }) {
  return (
    <div className="files-row">
      <span className="ui-muted">SHA-256</span>
      <code>{value}</code>
      <CopyButton value={value} label={label + ' SHA-256'} />
    </div>
  );
}

function LocalCheck({ shard }: { shard: ManifestShard }) {
  const current = useRef<AbortController | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => () => current.current?.abort(), []);

  if (!canHashInBrowser(shard.sizeBytes)) {
    return <p>For shards of 2 GB or more, use <code>{command}</code>.</p>;
  }

  async function verify(file: File | undefined) {
    current.current?.abort();
    if (!file) return setMessage('');
    if (!canHashInBrowser(file.size)) {
      setMessage(`Files must be under 2 GB for browser checks. Use ${command}.`);
      return;
    }

    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setMessage('Checking SHA-256…');
    try {
      const result = await hashFile(file, {
        expectedSize: shard.sizeBytes, expectedSha256: shard.sha256, signal,
        onProgress: (read, total) => {
          if (!signal.aborted && total) setMessage(`Checking SHA-256… ${Math.floor(read / total * 100)}%`);
        },
      });
      if (signal.aborted) return;
      if (!result.hashMatches) setMessage(`SHA-256 mismatch. Computed ${result.sha256}`);
      else if (!result.sizeMatches) setMessage('File size mismatch.');
      else setMessage('SHA-256 and file size match.');
    } catch {
      if (!signal.aborted) setMessage(`Could not read this file. Try again or use ${command}.`);
    }
  }

  return (
    <div className="files-row files-check">
      <label>Check local file
        <input type="file" aria-label={`Check local file for ${shard.path}`}
          onChange={event => { void verify(event.currentTarget.files?.[0]); }} />
      </label>
      <span role="status">{message}</span>
    </div>
  );
}

function Shard({ shard }: { shard: ManifestShard }) {
  // Links follow the visitor's effective gateways, the same ones the manifest was verified through.
  const { gateways } = useHub();
  return (
    <article className="files-shard">
      <div className="files-row">
        <h4><bdi>{shard.path}</bdi></h4>
        <span className="files-size">{formatBytes(shard.sizeBytes)}</span>
      </div>
      <Digest value={shard.sha256} label={shard.path} />
      {shard.sources.length === 0 ? <p className="ui-muted">No sources listed for this shard.</p> : (
        <ul aria-label={`Sources for ${shard.path}`}>
          {shard.sources.map((source, index) => {
            const { label, type, href, text, unverifiedMirror } = describeSource(source, gateways);
            return (
              <li key={index}>
                <span className={unverifiedMirror ? 'files-warning' : 'ui-muted'}>
                  {unverifiedMirror ? `${type} · ${label}` : label}
                </span>{' '}
                {href ? <a href={href} rel="noreferrer"><bdi>{text}</bdi></a> : <bdi>{text}</bdi>}
              </li>
            );
          })}
        </ul>
      )}
      <LocalCheck shard={shard} />
    </article>
  );
}

function Build({ build }: { build: ManifestBuild }) {
  const { shards } = build;
  return (
    <>
      <div className="files-row">
        <h3>{build.format} {build.quantization}</h3>
        <span className="files-size">{formatBytes(build.sizeBytes)}</span>
        <span>{shards.length} {shards.length === 1 ? 'shard' : 'shards'}</span>
        {magnetLinks(build, build.id).map(link => (
          <a key={link.version} href={link.uri}>Magnet {link.version}</a>
        ))}
      </div>
      <Digest value={build.sha256} label={build.id} />
      {shards.map(shard => <Shard key={shard.index} shard={shard} />)}
    </>
  );
}

export interface FilesViewProps {
  repoId: Bytes32;
  commit?: Bytes32;
}

export default function FilesView({ repoId, commit }: FilesViewProps) {
  const hub = useHub();
  const load = useLoad<RepoRow | CommitRow>(
    () => commit === undefined ? hub.repo(repoId) : hub.byCommit(commit),
    [hub, repoId, commit],
  );

  if (load.status === 'loading') return <AsyncState status="loading" message="Loading files…" />;
  if (load.status === 'error') return <AsyncState status="error" error={load.error.message} onRetry={load.reload} />;

  const row = load.data;
  const revision = 'commit' in row ? row.commit : row.head;
  if (!revision) return <AsyncState status="empty" message="This repository has no commits yet." />;
  if (revision.repoId.toLowerCase() !== repoId.toLowerCase() ||
      row.repoId.toLowerCase() !== repoId.toLowerCase() ||
      (commit !== undefined && revision.commitHash.toLowerCase() !== commit.toLowerCase())) {
    return <Notice tone="warning">The returned revision does not match this repository and commit.</Notice>;
  }

  const { manifest } = row;
  return (
    <section className="files-view ui-kit" aria-label="Model files">
      <div className="files-row">
        <h2>Files</h2>
        <span className="ui-muted">Commit</span>
        <HashText value={revision.commitHash} label="commit hash" />
      </div>
      {!manifest?.ok ? (
        <AsyncState status="partial" loaded={1} total={2} onRetry={load.reload}
          message="The commit loaded, but its manifest could not be verified.">
          <Notice tone="warning">{manifest?.message ?? 'Manifest unavailable.'}</Notice>
        </AsyncState>
      ) : manifest.manifest.builds.length === 0 ? (
        <AsyncState status="empty" message="This manifest lists no builds." />
      ) : (
        <>
          <p className="ui-muted">Manifest verified. Your browser can check files under 2 GB without uploading them.</p>
          <Tabs label="Builds" items={manifest.manifest.builds.map(build => ({
            id: build.id, label: build.id, content: <Build build={build} />,
          }))} />
          <aside>
            <h3>Verify the full model</h3>
            <p>
              Use the original manifest.json and model directory. If you saved the registry manifest, write any
              embedded README text to its listed path, then remove only readme.content from your local JSON copy.
              Keep the listed shard paths under the model directory.
            </p>
            <div className="files-row">
              <code>{command}</code>
              <CopyButton value={command} label="verification command" />
            </div>
          </aside>
        </>
      )}
    </section>
  );
}
