/**
 * Connection Payment Methods Service - unit tests (#3774)
 *
 * @module apps/api/src/orders/application/services
 */
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import type { IOrderRecordService } from '@openlinker/core/orders';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IConnectionService } from '../../../integrations/application/interfaces/connection.service.interface';
import { PaymentMethodMapUnsupportedError } from '../errors/payment-method-map.errors';
import { ConnectionPaymentMethodsService } from './connection-payment-methods.service';

describe('ConnectionPaymentMethodsService', () => {
  const observed = [
    {
      sourcePaymentMethod: 'payu',
      orderCount: 3,
      lastSeenAt: new Date('2026-07-01T00:00:00Z'),
      label: 'PayU',
      waitingCount: 2,
    },
    {
      sourcePaymentMethod: 'cod',
      orderCount: 1,
      lastSeenAt: new Date('2026-07-02T00:00:00Z'),
      label: 'Cash on delivery',
      waitingCount: 0,
    },
  ];
  let orderRecords: jest.Mocked<
    Pick<IOrderRecordService, 'listObservedSourcePaymentMethods' | 'fillUnknownPaymentMethodForKey'>
  >;
  let integrations: jest.Mocked<
    Pick<IIntegrationsService, 'getAdapter' | 'getCapabilityAdapter' | 'listCapabilityAdapters'>
  >;
  let connections: jest.Mocked<Pick<IConnectionService, 'get' | 'update'>>;
  let service: ConnectionPaymentMethodsService;

  const connection = (config: Record<string, unknown> = {}): { connection: unknown } => ({
    connection: { id: 'c1', config },
  });

  beforeEach(() => {
    orderRecords = {
      listObservedSourcePaymentMethods: jest.fn().mockResolvedValue(observed),
      fillUnknownPaymentMethodForKey: jest.fn().mockResolvedValue(0),
    };
    integrations = {
      getAdapter: jest.fn(),
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    };
    connections = { get: jest.fn(), update: jest.fn() };
    service = new ConnectionPaymentMethodsService(
      orderRecords as unknown as IOrderRecordService,
      integrations as unknown as IIntegrationsService,
      connections as unknown as IConnectionService
    );
  });

  it('should classify through the adapter and the operator map when supported', async () => {
    integrations.getAdapter.mockResolvedValue(
      connection({ paymentMethodMap: { PayU: 'online' } }) as never
    );
    integrations.getCapabilityAdapter.mockResolvedValue({
      classifyPlatformPaymentMethod: (id: string) =>
        id === 'cod' ? 'cash_on_delivery' : 'unknown',
    } as never);

    const view = await service.listObserved('c1');

    expect(view.mapSupport).toBe('supported');
    expect(view.windowDays).toBe(90);
    expect(view.items[0]).toMatchObject({
      sourcePaymentMethod: 'payu',
      platformMethod: 'unknown',
      operatorMethod: 'online',
      resolvedMethod: 'online',
      resolvedBy: 'operator',
    });
    expect(view.items[1]).toMatchObject({
      platformMethod: 'cash_on_delivery',
      operatorMethod: null,
      resolvedBy: 'platform',
    });
  });

  it('should look the operator method up with the same normaliser the resolver uses', async () => {
    orderRecords.listObservedSourcePaymentMethods.mockResolvedValue([
      {
        sourcePaymentMethod: ' PayU\t',
        orderCount: 1,
        lastSeenAt: new Date('2026-07-01T00:00:00Z'),
        label: null,
        waitingCount: 1,
      },
    ]);
    integrations.getAdapter.mockResolvedValue(
      connection({ paymentMethodMap: { payu: 'online' } }) as never
    );
    integrations.getCapabilityAdapter.mockResolvedValue({
      classifyPlatformPaymentMethod: () => 'unknown',
    } as never);

    const view = await service.listObserved('c1');

    expect(view.items[0]).toMatchObject({
      operatorMethod: 'online',
      resolvedMethod: 'online',
      resolvedBy: 'operator',
    });
  });

  it('should report unsupported, with null resolved fields, when the adapter has no classifier', async () => {
    integrations.getAdapter.mockResolvedValue(connection() as never);
    integrations.getCapabilityAdapter.mockResolvedValue({} as never);

    const view = await service.listObserved('c1');

    expect(view.mapSupport).toBe('unsupported');
    expect(view.items).toHaveLength(2);
    expect(view.items[0]).toMatchObject({
      platformMethod: null,
      resolvedMethod: null,
      resolvedBy: null,
    });
  });

  it('should report unknown, still returning observed ids, when the adapter cannot be resolved', async () => {
    integrations.getAdapter.mockResolvedValue(connection() as never);
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('credentials'));

    const view = await service.listObserved('c1');

    expect(view.mapSupport).toBe('unknown');
    expect(view.items).toHaveLength(2);
  });

  it('should report unknown when the connection itself cannot be loaded (e.g. disabled)', async () => {
    integrations.getAdapter.mockRejectedValue(new Error('disabled'));

    const view = await service.listObserved('c1');

    expect(view.mapSupport).toBe('unknown');
    expect(view.items).toHaveLength(2);
  });

  it.each([
    ['supported', { classifyPlatformPaymentMethod: () => 'unknown' }],
    ['unsupported', {}],
  ])('should report map support %s without reading orders or shop payments', async (want, adapter) => {
    const listPaymentMethods = jest.fn();
    integrations.getAdapter.mockResolvedValue(connection() as never);
    integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, listPaymentMethods } as never);

    await expect(service.getMapSupport('c1')).resolves.toBe(want);
    expect(orderRecords.listObservedSourcePaymentMethods).not.toHaveBeenCalled();
    expect(listPaymentMethods).not.toHaveBeenCalled();
  });

  it('should report map support unknown when the connection cannot be asked, and rethrow a missing one', async () => {
    integrations.getAdapter.mockRejectedValueOnce(new Error('disabled'));
    await expect(service.getMapSupport('c1')).resolves.toBe('unknown');

    integrations.getAdapter.mockRejectedValueOnce(new ConnectionNotFoundException('c1'));
    await expect(service.getMapSupport('c1')).rejects.toBeInstanceOf(ConnectionNotFoundException);
  });

  it('should rethrow a missing connection', async () => {
    integrations.getAdapter.mockRejectedValue(new ConnectionNotFoundException('c1'));

    await expect(service.listObserved('c1')).rejects.toBeInstanceOf(ConnectionNotFoundException);
  });

  it('should fail, not return an empty list, when the orders read fails', async () => {
    integrations.getAdapter.mockResolvedValue(connection() as never);
    integrations.getCapabilityAdapter.mockResolvedValue({} as never);
    orderRecords.listObservedSourcePaymentMethods.mockRejectedValue(new Error('db'));

    await expect(service.listObserved('c1')).rejects.toThrow('db');
  });

  it('should name an id from the connection payment list when the orders carry no name', async () => {
    orderRecords.listObservedSourcePaymentMethods.mockResolvedValue([
      { ...observed[0], sourcePaymentMethod: '7', label: null },
    ]);
    integrations.getAdapter.mockResolvedValue(connection() as never);
    integrations.getCapabilityAdapter.mockResolvedValue({
      classifyPlatformPaymentMethod: () => 'unknown',
      listOrderStatuses: jest.fn(),
      listDeliveryMethods: jest.fn(),
      listPaymentMethods: jest.fn().mockResolvedValue([{ value: '7', label: 'Przelew na konto' }]),
    } as never);

    const view = await service.listObserved('c1');

    expect(view.items[0]).toMatchObject({ sourcePaymentMethod: '7', label: 'Przelew na konto' });
  });

  it('should report a failing connection as unknown in the all-connections read', async () => {
    integrations.listCapabilityAdapters.mockResolvedValue([
      { connection: { id: 'c1', name: 'Shop', platformType: 'shoper' } },
    ] as never);
    integrations.getAdapter.mockResolvedValue(connection() as never);
    orderRecords.listObservedSourcePaymentMethods.mockRejectedValue(new Error('db'));

    const view = await service.listObservedAll();

    expect(view.connections).toEqual([
      {
        connectionId: 'c1',
        connectionName: 'Shop',
        platformType: 'shoper',
        mapSupport: 'unknown',
        windowDays: 90,
        items: [],
      },
    ]);
  });

  it('should replace a key that normalises the same, save one entry and fill the waiting orders', async () => {
    connections.get.mockResolvedValue({
      id: 'c1',
      config: { other: 1, paymentMethodMap: { PayU: 'bank_transfer', przelewy24: 'online' } },
    } as never);
    integrations.getCapabilityAdapter.mockResolvedValue({
      classifyPlatformPaymentMethod: () => 'unknown',
    } as never);
    orderRecords.fillUnknownPaymentMethodForKey.mockResolvedValue(4);

    const result = await service.setMapEntry('c1', ' payu ', 'online');

    expect(connections.update).toHaveBeenCalledWith('c1', {
      configPatch: { paymentMethodMap: { przelewy24: 'online', payu: 'online' } },
    });
    expect(orderRecords.fillUnknownPaymentMethodForKey).toHaveBeenCalledWith('c1', 'payu', 'online');
    expect(result).toEqual({ sourcePaymentMethod: 'payu', method: 'online', filledOrders: 4 });
  });

  it('should remove the entry and fill nothing for null', async () => {
    connections.get.mockResolvedValue({
      id: 'c1',
      config: { paymentMethodMap: { payu: 'online' } },
    } as never);

    const result = await service.setMapEntry('c1', 'payu', null);

    expect(connections.update).toHaveBeenCalledWith('c1', { configPatch: { paymentMethodMap: {} } });
    expect(orderRecords.fillUnknownPaymentMethodForKey).not.toHaveBeenCalled();
    expect(result.filledOrders).toBe(0);
  });

  it('should refuse an entry, writing and filling nothing, when the source ignores the map', async () => {
    connections.get.mockResolvedValue({ id: 'c1', config: {} } as never);
    integrations.getCapabilityAdapter.mockResolvedValue({} as never);

    await expect(service.setMapEntry('c1', 'blik', 'online')).rejects.toBeInstanceOf(
      PaymentMethodMapUnsupportedError
    );
    expect(connections.update).not.toHaveBeenCalled();
    expect(orderRecords.fillUnknownPaymentMethodForKey).not.toHaveBeenCalled();
  });

  it('should still let an entry be removed where the source ignores the map', async () => {
    connections.get.mockResolvedValue({
      id: 'c1',
      config: { paymentMethodMap: { blik: 'online' } },
    } as never);
    integrations.getCapabilityAdapter.mockResolvedValue({} as never);

    await service.setMapEntry('c1', 'blik', null);

    expect(connections.update).toHaveBeenCalledWith('c1', { configPatch: { paymentMethodMap: {} } });
  });
});
