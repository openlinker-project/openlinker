import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Shipment } from '../../../features/shipments';
import { DpdShipmentDetailsSection } from './dpd-shipment-details-section';

afterEach(cleanup);

const shipment = (over: Partial<Shipment> = {}): Shipment =>
  ({
    id: 's1',
    providerShipmentId: '7f3a91c2-04de',
    serviceCode: 'DPD Classic',
    cashOnDelivery: null,
    ...over,
  }) as unknown as Shipment;

describe('DpdShipmentDetailsSection', () => {
  it('should show the service, no cash on delivery and the carrier reference', () => {
    renderWithProviders(
      <DpdShipmentDetailsSection shipment={shipment()} connection={sampleConnection} />,
    );
    expect(screen.getByText('DPD Classic')).toBeInTheDocument();
    expect(screen.getByText('none')).toBeInTheDocument();
    expect(screen.getByText('7f3a91c2-04de')).toBeInTheDocument();
  });

  it('should say a missing service is not stored', () => {
    renderWithProviders(
      <DpdShipmentDetailsSection
        shipment={shipment({ serviceCode: null })}
        connection={sampleConnection}
      />,
    );
    expect(screen.getByText('not stored')).toBeInTheDocument();
  });
});
