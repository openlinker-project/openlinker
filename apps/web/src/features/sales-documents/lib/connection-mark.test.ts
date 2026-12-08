import { describe, expect, it } from 'vitest';
import { connectionMark } from './connection-mark';

describe('connectionMark', () => {
  it('should return the brand tile for a known platform', () => {
    expect(connectionMark('infakt')).toEqual({ color: 'var(--sd-prov-infakt)', mark: 'iF' });
  });

  it('should fall back to a neutral tile with the label initial for an unknown platform', () => {
    expect(connectionMark('baselinker', 'BaseLinker')).toEqual({ color: 'var(--text-secondary)', mark: 'B' });
  });
});
