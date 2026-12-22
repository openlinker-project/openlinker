import { ReturnLabelService } from '../return-label.service';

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
  return { service: new ReturnLabelService(shipments as never, integrations as never), shipments, adapter };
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

  it('should record a refused label as failed and rethrow', async () => {
    const { service, shipments, adapter } = setup();
    adapter.generateLabel.mockRejectedValue(new Error('no balance'));
    await expect(service.issue(INPUT)).rejects.toThrow('no balance');
    expect(shipments.update).toHaveBeenLastCalledWith('ship-1', expect.objectContaining({ status: 'failed', errorMessage: 'no balance' }));
  });

  it('should refuse a carrier that does not declare return labels, buying nothing', async () => {
    const { service, shipments, adapter } = setup();
    delete (adapter as { issuesReturnLabels?: boolean }).issuesReturnLabels;
    await expect(service.issue(INPUT)).rejects.toThrow('cannot issue return labels');
    expect(adapter.generateLabel).not.toHaveBeenCalled();
    expect(shipments.create).not.toHaveBeenCalled();
  });
});
