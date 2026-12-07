import { describe, expect, it } from 'vitest';
import type { AdapterSummary } from '../api/adapters.types';
import { findPlatformAdapter } from './find-platform-adapter';

function adapter(overrides: Partial<AdapterSummary>): AdapterSummary {
  return { adapterKey: 'x.v1', platformType: 'shoper', supportedCapabilities: [], ...overrides };
}

describe('findPlatformAdapter', () => {
  it('should prefer the default adapter when the platform has several', () => {
    const adapters = [
      adapter({ adapterKey: 'shoper.a' }),
      adapter({ adapterKey: 'shoper.b', isDefault: true }),
    ];
    expect(findPlatformAdapter(adapters, 'shoper')?.adapterKey).toBe('shoper.b');
  });

  it('should fall back to the first adapter when none is flagged default', () => {
    const adapters = [
      adapter({ adapterKey: 'other.a', platformType: 'other' }),
      adapter({ adapterKey: 'shoper.a' }),
    ];
    expect(findPlatformAdapter(adapters, 'shoper')?.adapterKey).toBe('shoper.a');
  });

  it('should return undefined when the adapters have not loaded', () => {
    expect(findPlatformAdapter(undefined, 'shoper')).toBeUndefined();
  });
});
