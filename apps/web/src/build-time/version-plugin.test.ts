import { describe, expect, it } from 'vitest';
import { resolveBuildId } from './version-plugin';

const SHA = 'cad1281340f0c1d2e3f4a5b6c7d8e9f0a1b2c3d4';
const noGit = (): string => {
  throw new Error('not a git repository');
};

describe('resolveBuildId', () => {
  it('should prefer the id the deploy passes, shortened when it is a full sha', () => {
    expect(resolveBuildId(SHA, () => 'other')).toBe('cad128134');
    expect(resolveBuildId('release-42', () => 'other')).toBe('release-42');
  });

  it('should use the checked-out commit when none is passed', () => {
    expect(resolveBuildId('', () => `${SHA}\n`)).toBe('cad128134');
  });

  it('should fall back to the build time without git', () => {
    expect(resolveBuildId(undefined, noGit, () => new Date('2026-12-28T11:55:03.123Z'))).toBe(
      '20261228T115503',
    );
  });
});
