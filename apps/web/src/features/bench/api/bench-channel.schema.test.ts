import { describe, expect, it } from 'vitest';

import { benchChannelSchema } from './bench-parcel.schema';

describe('benchChannelSchema (#4367)', () => {
  it('should keep a channel the API sent', () => {
    const channel = { connectionId: 'c1', name: 'Sklep główny', platformType: 'prestashop', salesSpace: null };

    expect(benchChannelSchema.parse(channel)).toEqual(channel);
  });

  it('should read an absent or null channel as null so an older API still parses', () => {
    expect(benchChannelSchema.parse(undefined)).toBeNull();
    expect(benchChannelSchema.parse(null)).toBeNull();
  });
});
