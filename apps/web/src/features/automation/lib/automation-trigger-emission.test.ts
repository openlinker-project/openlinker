import { describe, expect, it } from 'vitest';
import { isTriggerEmitted } from './automation-trigger-emission';

const vocabulary = {
  triggers: [
    { value: 'order.packed', emitted: true },
    { value: 'return.disposed', emitted: false },
  ],
} as never;

describe('isTriggerEmitted', () => {
  it('should read the flag the vocabulary reports', () => {
    expect(isTriggerEmitted(vocabulary, 'order.packed')).toBe(true);
    expect(isTriggerEmitted(vocabulary, 'return.disposed')).toBe(false);
  });

  it('should read a trigger the vocabulary does not list as emitted', () => {
    expect(isTriggerEmitted(vocabulary, 'order.shipped')).toBe(true);
  });

  it('should read a missing vocabulary as emitted so nothing is falsely marked', () => {
    expect(isTriggerEmitted(undefined, 'return.disposed')).toBe(true);
  });
});
