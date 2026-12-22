import { toPickupBookingSnapshot } from '../furgonetka-shipping.mapper';

describe('toPickupBookingSnapshot', () => {
  it('should confirm a partly ordered pickup and name only the packages Furgonetka ordered', () => {
    const snapshot = toPickupBookingSnapshot(
      'cmd-1',
      {
        status: 'partial_success',
        successfully_ordered_packages: [101],
        pickup_details: [{ pickup_id: 'NR1', package_ids: [101] }],
        errors: [{ message: 'Package 102: pickup not available' }],
      },
      null,
    );

    expect(snapshot).toMatchObject({ status: 'confirmed', bookedProviderShipmentIds: ['101'] });
    expect(snapshot.refusalReason).toContain('pickup not available');
  });

  it('should leave a fully ordered pickup without a list of left-out packages', () => {
    const snapshot = toPickupBookingSnapshot('cmd-1', { status: 'successful', pickup_details: [{ pickup_id: 'NR1' }] }, null);

    expect(snapshot.status).toBe('confirmed');
    expect(snapshot.bookedProviderShipmentIds).toBeUndefined();
  });
});
