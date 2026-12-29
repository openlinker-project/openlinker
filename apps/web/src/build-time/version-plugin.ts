/**
 * Build id (#4466)
 *
 * A release can ship without a version bump, so the version number alone cannot
 * tell an open tab that it is stale. Every build therefore carries an id: baked
 * into the bundle (`__BUILD_ID__`) and written next to it as `/version.json`,
 * which the running app compares with its own.
 *
 * @module build-time
 */
import { execFileSync } from 'node:child_process';

import type { Plugin } from 'vite';

/** Length of the short commit sha shown in Settings and written to the file. */
const SHORT_SHA = 9;

/**
 * `VITE_BUILD_ID` when the deploy passes one (the Docker context has no `.git`),
 * then the checked-out commit, then the build time - so a build made by hand
 * from an image still differs from the one before it.
 */
export function resolveBuildId(
  fromEnv: string | undefined,
  readCommit: () => string = readGitCommit,
  now: () => Date = () => new Date()
): string {
  const explicit = fromEnv?.trim();
  if (explicit) return shorten(explicit);
  try {
    const commit = readCommit().trim();
    if (commit) return shorten(commit);
  } catch {
    // No git here (the Docker build): fall through to the build time.
  }
  return now().toISOString().slice(0, 19).replace(/[-:]/g, '');
}

function shorten(id: string): string {
  return /^[0-9a-f]{40}$/i.test(id) ? id.slice(0, SHORT_SHA) : id;
}

function readGitCommit(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

export function createVersionPlugin(build: { buildId: string; version: string }): Plugin {
  return {
    name: 'openlinker-version',
    apply: 'build',
    generateBundle(): void {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(build) });
    },
  };
}
