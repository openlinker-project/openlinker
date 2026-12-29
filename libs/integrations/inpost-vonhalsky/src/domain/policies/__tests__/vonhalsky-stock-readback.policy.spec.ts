/**
 * InPost Von Halsky Stock Read-back Policy - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import type { VonHalskyOffer } from '../../types/vonhalsky-offer.types';
import {
  judgeVonHalskyStock,
  VONHALSKY_READ_LAG_MS,
  VONHALSKY_RUNNING_COMMAND_WAIT_MS,
  VONHALSKY_UNANSWERED_WRITE_WAIT_MS,
} from '../vonhalsky-stock-readback.policy';

const NOW = new Date('2026-12-29T12:00:00Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const showing = (stockQuantity: number | null): VonHalskyOffer => ({ stockQuantity }) as VonHalskyOffer;

/** OpenLinker raised the stock from 3 to 10, long enough ago. */
const write = { quantity: 10, quantityBefore: 3, sentAt: ago(VONHALSKY_READ_LAG_MS), updatedAt: ago(0) };

describe('judgeVonHalskyStock', () => {
  it('should confirm the same quantity at once', () => {
    expect(judgeVonHalskyStock({ ...write, sentAt: null }, showing(10), null, NOW)).toEqual({
      status: 'confirmed',
      quantityRead: 10,
      reason: null,
    });
  });

  it('should fail a higher quantity, because a sale cannot raise it', () => {
    expect(judgeVonHalskyStock(write, showing(11), { state: 'finished' }, NOW)).toMatchObject({
      status: 'failed',
      quantityRead: 11,
      reason: expect.stringContaining('InPost shows 11, but OpenLinker wrote 10') as string,
    });
  });

  it('should not call a lower quantity a failure or a confirmation', () => {
    expect(judgeVonHalskyStock(write, showing(8), { state: 'finished' }, NOW)).toMatchObject({
      status: 'lower',
      quantityRead: 8,
      reason: expect.stringContaining('A sale on InPost lowers the stock') as string,
    });
  });

  it('should say when a lower quantity is the one from before the write', () => {
    expect(judgeVonHalskyStock(write, showing(3), null, NOW)).toMatchObject({
      status: 'lower',
      reason: expect.stringContaining('may not have applied it') as string,
    });
  });

  it('should fail an offer that does not exist, although the command succeeded', () => {
    expect(judgeVonHalskyStock(write, null, { state: 'finished' }, NOW)).toEqual({
      status: 'failed',
      quantityRead: null,
      reason: 'InPost has no offer with this id',
    });
  });

  it('should fail with the words of InPost when the command failed', () => {
    const refused = { state: 'failed' as const, reasons: [{ field: null, message: 'Offer is locked' }] };
    expect(judgeVonHalskyStock(write, showing(3), refused, NOW)).toMatchObject({
      status: 'failed',
      reason: 'InPost refused the quantity 10: Offer is locked',
    });
  });

  it('should fail when InPost does not report the stock', () => {
    expect(judgeVonHalskyStock(write, showing(null), null, NOW)).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['the answer came a moment ago', { ...write, sentAt: ago(VONHALSKY_READ_LAG_MS - 1) }],
    [
      'no answer came yet',
      { ...write, sentAt: null, updatedAt: ago(VONHALSKY_UNANSWERED_WRITE_WAIT_MS - 1) },
    ],
  ])('should wait with a difference when %s', (_case, young) => {
    expect(judgeVonHalskyStock(young, showing(20), null, NOW)).toBe('wait');
    expect(judgeVonHalskyStock(young, null, null, NOW)).toBe('wait');
  });

  it('should decide about a write that InPost never answered after the longer wait', () => {
    const lost = { ...write, sentAt: null, updatedAt: ago(VONHALSKY_UNANSWERED_WRITE_WAIT_MS) };
    expect(judgeVonHalskyStock(lost, showing(20), null, NOW)).toMatchObject({ status: 'failed' });
  });

  it('should wait for a running command, but not for ever', () => {
    expect(judgeVonHalskyStock(write, showing(20), { state: 'running' }, NOW)).toBe('wait');
    const old = { ...write, sentAt: ago(VONHALSKY_RUNNING_COMMAND_WAIT_MS) };
    expect(judgeVonHalskyStock(old, showing(20), { state: 'running' }, NOW)).toMatchObject({ status: 'failed' });
  });
});
