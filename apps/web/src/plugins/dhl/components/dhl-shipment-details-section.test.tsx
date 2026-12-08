import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Shipment } from '../../../features/shipments';
import { DhlShipmentDetailsSection } from './dhl-shipment-details-section';

afterEach(cleanup);

const shipment = (over: Partial<Shipment> = {}): Shipment =>
  ({
    id: 's1',
    providerShipmentId: '90000001234',
    serviceCode: 'AH',
    cashOnDelivery: null,
    ...over,
  }) as unknown as Shipment;

describe('DhlShipmentDetailsSection', () => {
  it('should show the service, no cash on delivery and the DHL shipment number', () => {
    renderWithProviders(
      <DhlShipmentDetailsSection shipment={shipment()} connection={sampleConnection} />,
    );

    expect(screen.getByText('AH')).toBeInTheDocument();
    expect(screen.getByText('none')).toBeInTheDocument();
    expect(screen.getByText('90000001234')).toBeInTheDocument();
    expect(screen.getByText(/every DHL parcel booked for that day/)).toBeInTheDocument();
  });

  it('should say a missing service and shipment number are not stored', () => {
    renderWithProviders(
      <DhlShipmentDetailsSection
        shipment={shipment({ serviceCode: null, providerShipmentId: null })}
        connection={sampleConnection}
      />,
    );

    expect(screen.getAllByText('not stored')).toHaveLength(2);
  });
});
