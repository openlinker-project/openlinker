import { describe, expect, it } from 'vitest';
import { issueModeOf } from './issue-mode';

describe('issueModeOf', () => {
  it('should read both automatic triggers as auto', () => {
    expect(issueModeOf('auto-on-paid')).toBe('auto');
    expect(issueModeOf('auto-on-shipped')).toBe('auto');
  });

  it('should read a batched trigger as batch', () => {
    expect(issueModeOf('batched')).toBe('batch');
  });

  it('should read an unknown or missing trigger as manual', () => {
    expect(issueModeOf('something-new')).toBe('manual');
    expect(issueModeOf(null)).toBe('manual');
  });
});
