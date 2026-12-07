/**
 * Shipments API client - shipping-service catalog (#4497).
 */
import { describe, it, expect, vi } from 'vitest';
import { createShipmentsApi } from './shipments.api';

describe('createShipmentsApi.listShippingServices', () => {
  it('should read the connection catalog and unwrap the services envelope', async () => {
    const services = [{ id: 'svc-dpd', name: 'DPD Classic', carrier: 'dpd', methods: ['kurier'] }];
    const request = vi.fn().mockResolvedValue({ services });

    const result = await createShipmentsApi(request, vi.fn()).listShippingServices('conn-1');

    expect(request).toHaveBeenCalledWith('/connections/conn-1/shipping-services');
    expect(result).toEqual(services);
  });
});
