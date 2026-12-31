import {
  isPresentButInvalidRefundObservation,
  isRefundObservationOn,
  readRefundObservationSetting,
  resolveRefundObservationDefault,
} from './refund-observation-flag.types';

describe('refund observation switch (#4767)', () => {
  const envOn = { OL_REFUND_OBSERVATION_ENABLED: 'true' };
  const envOff = {};

  it('should read only a boolean as the connection setting', () => {
    expect(readRefundObservationSetting({ refundObservation: true })).toBe(true);
    expect(readRefundObservationSetting({ refundObservation: false })).toBe(false);
    expect(readRefundObservationSetting({ refundObservation: null })).toBeNull();
    expect(readRefundObservationSetting({ refundObservation: 'true' })).toBeNull();
    expect(readRefundObservationSetting({})).toBeNull();
    expect(readRefundObservationSetting(null)).toBeNull();
  });

  it('should report a present non-boolean value as invalid, and accept null or absence', () => {
    expect(isPresentButInvalidRefundObservation({ refundObservation: 'true' })).toBe(true);
    expect(isPresentButInvalidRefundObservation({ refundObservation: 1 })).toBe(true);
    expect(isPresentButInvalidRefundObservation({ refundObservation: null })).toBe(false);
    expect(isPresentButInvalidRefundObservation({ refundObservation: false })).toBe(false);
    expect(isPresentButInvalidRefundObservation({})).toBe(false);
  });

  it('should report no default when the adapter declares nothing', () => {
    expect(resolveRefundObservationDefault(undefined, envOn)).toBeNull();
  });

  it('should default to on when the adapter declares on, with or without the env flag', () => {
    expect(resolveRefundObservationDefault('on', envOff)).toBe(true);
    expect(resolveRefundObservationDefault('on', envOn)).toBe(true);
  });

  it('should default an off adapter to the env flag', () => {
    expect(resolveRefundObservationDefault('off', envOff)).toBe(false);
    expect(resolveRefundObservationDefault('off', envOn)).toBe(true);
  });

  it('should let the connection setting win over the default and the env flag', () => {
    expect(isRefundObservationOn({ config: { refundObservation: false }, declared: 'on', env: envOn })).toBe(
      false
    );
    expect(isRefundObservationOn({ config: { refundObservation: true }, declared: 'off', env: envOff })).toBe(
      true
    );
  });

  it('should fall back to the declared default, then to the env flag', () => {
    expect(isRefundObservationOn({ config: {}, declared: 'on', env: envOff })).toBe(true);
    expect(isRefundObservationOn({ config: {}, declared: 'off', env: envOff })).toBe(false);
    expect(isRefundObservationOn({ config: {}, declared: undefined, env: envOn })).toBe(true);
    expect(isRefundObservationOn({ config: {}, declared: undefined, env: envOff })).toBe(false);
  });
});
