/**
 * Shipping Services Controller unit tests (#4497).
 */
import {
  BadGatewayException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CapabilityNotEnabledException,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import { ShippingServicesController } from './shipping-services.controller';

const CONN = 'conn-broker';
const catalog = [
  { id: 'svc-dpd', name: 'DPD Classic', carrier: 'dpd', methods: ['kurier' as const] },
  { id: 'svc-orlen', name: 'ORLEN Paczka', carrier: null, methods: ['pickup' as const] },
];

describe('ShippingServicesController', () => {
  let integrations: jest.Mocked<IIntegrationsService>;
  let controller: ShippingServicesController;

  beforeEach(() => {
    integrations = {
      getAdapter: jest.fn(),
      getCapabilityAdapter: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;
    controller = new ShippingServicesController(integrations);
  });

  it('should return the catalog of an adapter that implements it', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      listShippingServices: jest.fn().mockResolvedValue(catalog),
    });

    const result = await controller.list(CONN);

    expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(CONN, 'ShippingProviderManager');
    expect(result).toEqual({ services: catalog });
  });

  it('should answer 422 for an adapter without a catalog', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({ generateLabel: jest.fn() });

    await expect(controller.list(CONN)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('should answer 422 for a connection without the shipping capability', async () => {
    integrations.getCapabilityAdapter.mockRejectedValue(
      new CapabilityNotEnabledException(CONN, 'furgonetka.v1', 'ShippingProviderManager'),
    );

    await expect(controller.list(CONN)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('should propagate a connection-lifecycle error to the global filter', async () => {
    integrations.getCapabilityAdapter.mockRejectedValue(new ConnectionNotFoundException(CONN));

    await expect(controller.list(CONN)).rejects.toBeInstanceOf(ConnectionNotFoundException);
  });

  it('should answer 502 when the provider fails to list its services', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      listShippingServices: jest.fn().mockRejectedValue(new Error('upstream 500')),
    });

    await expect(controller.list(CONN)).rejects.toBeInstanceOf(BadGatewayException);
  });
});
