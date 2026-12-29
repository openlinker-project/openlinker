import type { ConnectionConfig } from '../connection.types';
import {
  isPresentButInvalidSendUnmappedAttributes,
  readSendUnmappedAttributes,
} from '../unmapped-attributes.types';

const config = (sendUnmappedAttributes: unknown): ConnectionConfig =>
  ({ sendUnmappedAttributes }) as ConnectionConfig;

describe('sendUnmappedAttributes', () => {
  it('should be on only for a literal true', () => {
    expect(readSendUnmappedAttributes(config(true))).toBe(true);
    for (const value of [false, null, undefined, 'true', 1, {}]) {
      expect(readSendUnmappedAttributes(config(value))).toBe(false);
    }
  });

  it('should be off when the key or the config is absent', () => {
    expect(readSendUnmappedAttributes({})).toBe(false);
    expect(readSendUnmappedAttributes(null)).toBe(false);
    expect(readSendUnmappedAttributes(undefined)).toBe(false);
  });

  it('should call only a present non-boolean invalid', () => {
    for (const value of ['true', 1, {}, []]) {
      expect(isPresentButInvalidSendUnmappedAttributes(config(value))).toBe(true);
    }
    for (const value of [true, false, null, undefined]) {
      expect(isPresentButInvalidSendUnmappedAttributes(config(value))).toBe(false);
    }
    expect(isPresentButInvalidSendUnmappedAttributes(undefined)).toBe(false);
  });
});
