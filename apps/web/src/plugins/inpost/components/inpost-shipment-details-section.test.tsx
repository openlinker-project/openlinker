import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Shipment } from '../../../features/shipments';
import { InpostShipmentDetailsSection } from './inpost-shipment-details-section';

afterEach(cleanup);

const shipment = (over: Partial<Shipment> = {}): Shipment =>
  ({
    id: 's1',
    providerShipmentId: '1749305512',
    paczkomatId: 'KRA01M',
    serviceCode: 'inpost_locker_standard',
    cashOnDelivery: null,
    ...over,
  }) as unknown as Shipment;

describe('InpostShipmentDetailsSection', () => {
  it('should show the ShipX service, the shipment id, the locker and no cash on delivery', () => {
    renderWithProviders(
      <InpostShipmentDetailsSection shipment={shipment()} connection={sampleConnection} />,
    );
    expect(screen.getByText('inpost_locker_standard')).toBeInTheDocument();
    expect(screen.getByText('1749305512')).toBeInTheDocument();
    expect(screen.getByText('KRA01M')).toBeInTheDocument();
    expect(screen.getByText('none')).toBeInTheDocument();
  });

  it('should say a service the shipment does not carry is not stored, never guess it', () => {
    renderWithProviders(
      <InpostShipmentDetailsSection
        shipment={shipment({ serviceCode: null })}
        connection={sampleConnection}
      />,
    );
    expect(screen.getByText('not stored')).toBeInTheDocument();
  });

  it('should leave the locker row out for a courier shipment and show the cash on delivery', () => {
    renderWithProviders(
      <InpostShipmentDetailsSection
        shipment={shipment({ paczkomatId: null, cashOnDelivery: { amount: 129.9, currency: 'PLN' } })}
        connection={sampleConnection}
      />,
    );
    expect(screen.queryByText('Locker or pickup point')).toBeNull();
    expect(screen.getByText(/129/)).toBeInTheDocument();
  });
});
