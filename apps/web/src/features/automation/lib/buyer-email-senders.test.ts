import { describe, expect, it } from 'vitest';
import { readBuyerEmailSenders, readSenders } from './buyer-email-senders';

describe('readBuyerEmailSenders', () => {
  it('should be null for a rule that emails no buyer', () => {
    expect(readBuyerEmailSenders({ actions: [{ action: 'send-email', recipient: { kind: 'address', address: 'a@b.pl' } }] })).toBeNull();
    expect(readBuyerEmailSenders({ actions: [{ action: 'issue-sales-document' }] })).toBeNull();
  });

  it('should read the per-connection senders of a buyer email step', () => {
    expect(
      readBuyerEmailSenders({
        actions: [{ action: 'send-email', recipient: { kind: 'buyer' }, senders: { c1: 'mb-1', c2: 'none', c3: 7 } }],
      }),
    ).toEqual({ c1: 'mb-1', c2: 'none' });
    expect(readBuyerEmailSenders({ actions: [{ action: 'send-email', recipient: { kind: 'buyer' } }] })).toEqual({});
  });
});

describe('readSenders', () => {
  it('should drop empty and non-string values', () => {
    expect(readSenders({ a: '', b: 'mb', c: null })).toEqual({ b: 'mb' });
    expect(readSenders(null)).toEqual({});
  });
});
