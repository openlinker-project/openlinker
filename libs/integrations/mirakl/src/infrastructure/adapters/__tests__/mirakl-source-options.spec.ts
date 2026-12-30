/**
 * Mirakl Source Options: unit tests
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters
 */
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import { MiraklSourceOptions } from '../mirakl-source-options';

describe('MiraklSourceOptions', () => {
  it('should list SH12 shipping types as delivery methods, keyed by code', async () => {
    const get = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        shipping_types: [
          { code: 'PACKSTATION', label: 'Paczkomaty InPost' },
          { code: 'STORE', label: 'Salon Empik' },
          { code: 'DIGITAL' },
          { code: 'STORE', label: 'duplicate' },
          { label: 'no code' },
        ],
      },
    });

    const options = await new MiraklSourceOptions({
      get,
    } as unknown as IMiraklHttpClient).listDeliveryMethods();

    expect(get).toHaveBeenCalledWith('/api/shipping/types');
    expect(options).toEqual([
      { value: 'PACKSTATION', label: 'Paczkomaty InPost' },
      { value: 'STORE', label: 'Salon Empik' },
      { value: 'DIGITAL', label: 'DIGITAL' },
    ]);
  });

  it('should list order statuses as the OpenLinker statuses an order arrives in', async () => {
    // A status mapping is looked up by the order's OpenLinker status, so a
    // Mirakl state as the key would never match an order.
    const options = await new MiraklSourceOptions({} as IMiraklHttpClient).listOrderStatuses();

    expect(options.map((option) => option.value)).toEqual([
      'pending',
      'processing',
      'shipped',
      'delivered',
      'cancelled',
    ]);
    expect(options.find((option) => option.value === 'shipped')?.label).toBe(
      'Shipped (Mirakl: Shipped, Waiting at pickup point)'
    );
  });

  it('should list the two payment methods', async () => {
    const reader = new MiraklSourceOptions({} as IMiraklHttpClient);

    expect((await reader.listPaymentMethods()).map((option) => option.value)).toEqual([
      'online',
      'cash_on_delivery',
    ]);
  });
});
