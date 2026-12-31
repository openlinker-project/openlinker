import type { ConnectionConfig } from '../connection.types';
import {
  findInvalidChannelWriteSwitches,
  readSendsPrices,
  readSendsStock,
} from '../channel-write-switches.types';

/** A stored config as JSONB may hold it: any value under any key. */
const raw = (value: Record<string, unknown>): ConnectionConfig => value as unknown as ConnectionConfig;

describe('channel write switches (#4775)', () => {
  it('should keep sending when the config has no switch', () => {
    expect(readSendsStock(undefined)).toBe(true);
    expect(readSendsStock(null)).toBe(true);
    expect(readSendsStock({})).toBe(true);
    expect(readSendsPrices({})).toBe(true);
  });

  it('should keep sending when a switch was cleared to null', () => {
    expect(readSendsStock({ sendStock: null })).toBe(true);
    expect(readSendsPrices({ sendPrices: null })).toBe(true);
  });

  it('should stop sending only when a switch is exactly false', () => {
    expect(readSendsStock({ sendStock: false })).toBe(false);
    expect(readSendsPrices({ sendPrices: false })).toBe(false);
    expect(readSendsStock(raw({ sendStock: 'false' }))).toBe(true);
    expect(readSendsPrices(raw({ sendPrices: 0 }))).toBe(true);
  });

  it('should read the two switches independently', () => {
    const config = { sendStock: false, sendPrices: true };
    expect(readSendsStock(config)).toBe(false);
    expect(readSendsPrices(config)).toBe(true);
  });

  it('should report a present value that is not a boolean', () => {
    expect(findInvalidChannelWriteSwitches(raw({ sendStock: 'no', sendPrices: 1 }))).toEqual([
      'sendStock',
      'sendPrices',
    ]);
  });

  it('should not report absent, null or boolean values', () => {
    expect(findInvalidChannelWriteSwitches(undefined)).toEqual([]);
    expect(findInvalidChannelWriteSwitches({ sendStock: null, sendPrices: false })).toEqual([]);
    expect(findInvalidChannelWriteSwitches({ sendStock: true })).toEqual([]);
  });
});
