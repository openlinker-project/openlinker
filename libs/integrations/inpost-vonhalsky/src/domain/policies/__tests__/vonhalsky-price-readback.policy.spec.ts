/**
 * InPost Von Halsky Price Read-back Policy - unit tests (#4764)
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import type { VonHalskyOffer } from '../../types/vonhalsky-offer.types';
import { judgeVonHalskyPrice } from '../vonhalsky-price-readback.policy';
import {
  VONHALSKY_READ_LAG_MS,
  VONHALSKY_RUNNING_COMMAND_WAIT_MS,
  VONHALSKY_UNANSWERED_WRITE_WAIT_MS,
} from '../vonhalsky-stock-readback.policy';

const NOW = new Date('2026-12-31T12:00:00Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const showing = (grossAmount: number | null): VonHalskyOffer =>
  ({ price: grossAmount === null ? null : { grossAmount, currency: 'PLN' } }) as VonHalskyOffer;

/** OpenLinker raised the price from 10.00 to 12.50, long enough ago. */
const write = { amountMinor: 1250, amountBeforeMinor: 1000, sentAt: ago(VONHALSKY_READ_LAG_MS), updatedAt: ago(0) };

describe('judgeVonHalskyPrice', () => {
  it('should confirm the same regular price at once, without float noise', () => {
    expect(judgeVonHalskyPrice({ ...write, sentAt: null }, showing(12.5), null, NOW)).toEqual({
      status: 'confirmed',
      amountReadMinor: 1250,
      reason: null,
    });
    expect(
      judgeVonHalskyPrice({ ...write, amountMinor: 1999 }, showing(19.99), null, NOW),
    ).toMatchObject({ status: 'confirmed' });
  });

  it('should wait while a difference is too young', () => {
    expect(judgeVonHalskyPrice({ ...write, sentAt: ago(1_000) }, showing(10), null, NOW)).toBe('wait');
    expect(
      judgeVonHalskyPrice({ ...write, sentAt: null, updatedAt: ago(VONHALSKY_UNANSWERED_WRITE_WAIT_MS - 1) }, showing(10), null, NOW),
    ).toBe('wait');
  });

  it('should fail the price from before the write and say that InPost did not apply it', () => {
    expect(judgeVonHalskyPrice(write, showing(10), { state: 'finished' }, NOW)).toMatchObject({
      status: 'failed',
      amountReadMinor: 1000,
      reason: expect.stringContaining('so InPost did not apply it') as string,
    });
  });

  it('should fail another price and point at the InPost panel', () => {
    expect(judgeVonHalskyPrice(write, showing(15), null, NOW)).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining('InPost shows 15.00 PLN, but OpenLinker wrote 12.50 PLN') as string,
    });
  });

  it('should fail a missing offer and a refused command', () => {
    expect(judgeVonHalskyPrice(write, null, null, NOW)).toMatchObject({
      status: 'failed',
      reason: 'InPost has no offer with this id',
    });
    expect(
      judgeVonHalskyPrice(write, showing(10), { state: 'failed', reasons: [{ field: null, message: 'Too low' }] }, NOW),
    ).toMatchObject({ status: 'failed', reason: 'InPost refused the price 12.50 PLN: Too low' });
  });

  it('should wait for a running command, but not for ever', () => {
    expect(judgeVonHalskyPrice(write, showing(10), { state: 'running' }, NOW)).toBe('wait');
    expect(
      judgeVonHalskyPrice({ ...write, sentAt: ago(VONHALSKY_RUNNING_COMMAND_WAIT_MS) }, showing(10), { state: 'running' }, NOW),
    ).toMatchObject({ status: 'failed' });
  });

  it('should fail an offer without a readable price', () => {
    expect(judgeVonHalskyPrice(write, showing(null), null, NOW)).toMatchObject({
      status: 'failed',
      amountReadMinor: null,
      reason: 'InPost did not report the price of this offer',
    });
  });
});
