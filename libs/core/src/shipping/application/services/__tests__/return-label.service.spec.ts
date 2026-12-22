import { ReturnLabelService } from '../return-label.service';
import { ShipmentDispatchContendedException } from '../../../domain/exceptions/shipment-dispatch-contended.exception';
import { ShippingProviderRejectionException } from '../../../domain/exceptions/shipping-provider-rejection.exception';

const BUYER = { email: 'b@example.com', phone: '500600700', firstName: 'Jan' };
const INPUT = { orderId: 'ol_order_1', connectionId: 'inpost', buyer: BUYER, receivingPointId: 'WAW01M', parcel: { template: 'small' as const } };

function setup(active: unknown = null, prior: unknown = null) {
  const shipments = {
    findActiveByOrderId: jest.fn().mockResolvedValue(active),
    findBranchOneByOrderAndConnection: jest.fn().mockResolvedValue(prior),
    create: jest.fn().mockResolvedValue({ id: 'ship-1', carrier: null }),
    update: jest.fn((id: string, patch: object) => Promise.resolve({ id, ...patch })),
  };
  const adapter = { issuesReturnLabels: true, generateLabel: jest.fn().mockResolvedValue({ providerShipmentId: '123', trackingNumber: 'T1', labelPdfRef: 'l' }) };
  const integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
  const lock = { acquire: jest.fn().mockResolvedValue('token'), release: jest.fn().mockResolvedValue(undefined) };
  return { service: new ReturnLabelService(shipments as never, integrations as never, lock as never), shipments, adapter, lock };
}

describe('ReturnLabelService (#4624 E5)', () => {
  it('should buy a return-direction label with the buyer as the sender', async () => {
    const { service, shipments, adapter } = setup();
    const shipment = await service.issue(INPUT);
    expect(shipments.create).toHaveBeenCalledWith(expect.objectContaining({ direction: 'return', paczkomatId: 'WAW01M' }));
    expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ direction: 'return', recipient: BUYER }));
    expect(shipment).toMatchObject({ status: 'generated', providerShipmentId: '123' });
  });

  it('should hand back the live label instead of buying a second', async () => {
    const live = { id: 'ship-0', connectionId: 'inpost', providerShipmentId: '99' };
    const { service, adapter } = setup(live);
    expect(await service.issue(INPUT)).toBe(live);
    expect(adapter.generateLabel).not.toHaveBeenCalled();
  });

  it('should record a refused label as failed and rethrow when the carrier rejects it', async () => {
    const { service, shipments, adapter } = setup();
    adapter.generateLabel.mockRejectedValue(new ShippingProviderRejectionException('InPost', 'NO_FUNDS', 'no balance'));
    await expect(service.issue(INPUT)).rejects.toThrow('no balance');
    expect(shipments.update).toHaveBeenLastCalledWith(
      'ship-1',
      expect.objectContaining({ status: 'failed', errorMessage: 'no balance', providerCode: 'NO_FUNDS' }),
    );
  });

  it('should keep the row in doubt and not mark it failed when the carrier times out', async () => {
    const { service, shipments, adapter, lock } = setup();
    adapter.generateLabel.mockRejectedValue(new Error('socket timeout'));
    await expect(service.issue(INPUT)).rejects.toThrow('socket timeout');
    expect(shipments.update).toHaveBeenLastCalledWith('ship-1', { errorMessage: 'socket timeout' });
    expect(lock.release).toHaveBeenCalledWith('shipment:dispatch:ol_order_1', 'token');
  });

  it('should adopt the carrier label and not call generateLabel when retrying an in-doubt row', async () => {
    const prior = { id: 'ship-1', orderId: 'ol_order_1', status: 'draft', carrier: null };
    const { service, adapter } = setup(null, prior);
    const findShipmentByReference = jest.fn().mockResolvedValue({ providerShipmentId: '777', trackingNumber: 'T7' });
    Object.assign(adapter, { findShipmentByReference });
    const shipment = await service.issue(INPUT);
    expect(findShipmentByReference).toHaveBeenCalledWith({ reference: 'ship-1' });
    expect(adapter.generateLabel).not.toHaveBeenCalled();
    expect(shipment).toMatchObject({ status: 'generated', providerShipmentId: '777', trackingNumber: 'T7' });
  });

  it('should refuse and not call generateLabel when an in-doubt row cannot be looked up', async () => {
    const prior = { id: 'ship-1', orderId: 'ol_order_1', status: 'draft', carrier: null };
    const { service, adapter } = setup(null, prior);
    Object.assign(adapter, { findShipmentByReference: jest.fn().mockRejectedValue(new Error('ShipX 503')) });
    await expect(service.issue(INPUT)).rejects.toBeInstanceOf(ShipmentDispatchContendedException);
    expect(adapter.generateLabel).not.toHaveBeenCalled();
  });

  it('should buy a fresh label when retrying a rejected row the carrier holds nothing for', async () => {
    const prior = { id: 'ship-1', orderId: 'ol_order_1', status: 'failed', carrier: null };
    const { service, adapter } = setup(null, prior);
    Object.assign(adapter, { findShipmentByReference: jest.fn().mockResolvedValue(null) });
    await service.issue(INPUT);
    expect(adapter.generateLabel).toHaveBeenCalledTimes(1);
  });

  it('should hand back the finished label when a double click finds the lock held', async () => {
    const live = { id: 'ship-0', connectionId: 'inpost', providerShipmentId: '99' };
    const { service, adapter, lock, shipments } = setup(live);
    lock.acquire.mockResolvedValue(null);
    expect(await service.issue(INPUT)).toBe(live);
    expect(adapter.generateLabel).not.toHaveBeenCalled();
    expect(shipments.create).not.toHaveBeenCalled();
  });

  it('should throw the contended error and buy nothing when the lock is held mid-purchase', async () => {
    const { service, adapter, lock, shipments } = setup();
    lock.acquire.mockResolvedValue(null);
    await expect(service.issue(INPUT)).rejects.toBeInstanceOf(ShipmentDispatchContendedException);
    expect(adapter.generateLabel).not.toHaveBeenCalled();
    expect(shipments.create).not.toHaveBeenCalled();
  });

  it('should refuse a carrier that does not declare return labels, buying nothing', async () => {
    const { service, shipments, adapter } = setup();
    delete (adapter as { issuesReturnLabels?: boolean }).issuesReturnLabels;
    await expect(service.issue(INPUT)).rejects.toThrow('cannot issue return labels');
    expect(adapter.generateLabel).not.toHaveBeenCalled();
    expect(shipments.create).not.toHaveBeenCalled();
  });
});
