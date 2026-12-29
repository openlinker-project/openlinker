import { describe, expect, it } from 'vitest';
import { resolveShipmentCarrierName } from './shipment-carrier-name';

describe('resolveShipmentCarrierName', () => {
  it('should name the connection when it is not a broker', () => {
    expect(
      resolveShipmentCarrierName({ carrier: 'inpost', connectionName: 'My InPost', broker: false }),
    ).toBe('My InPost');
  });

  it('should lead with the real carrier and keep the connection when it is a broker', () => {
    expect(
      resolveShipmentCarrierName({ carrier: 'dpd', connectionName: 'Broker main', broker: true }),
    ).toBe('DPD via Broker main');
  });

  it('should fall back to the connection name when a broker shipment has no carrier yet', () => {
    expect(
      resolveShipmentCarrierName({ carrier: null, connectionName: 'Broker main', broker: true }),
    ).toBe('Broker main');
  });

  it('should name the carrier alone when the connection is unknown', () => {
    expect(resolveShipmentCarrierName({ carrier: 'ups', connectionName: null, broker: true })).toBe('UPS');
  });

  it('should fall back to the carrier when neither is a broker nor named', () => {
    expect(resolveShipmentCarrierName({ carrier: 'dpd', connectionName: null, broker: false })).toBe('DPD');
  });
});
