/**
 * Courier pickup "one live pickup per parcel" against real Postgres (#831)
 *
 * The rule is the partial unique index on `courier_pickup_shipments`; a
 * refused pickup must release its parcels for a rebook in the same
 * transaction that refuses it.
 *
 * @module apps/api/test/integration
 */
import {
  COURIER_PICKUP_REPOSITORY_TOKEN,
  ShipmentAlreadyInPickupException,
  type CourierPickup,
  type CourierPickupStatus,
} from '@openlinker/core/shipping';

import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from './setup';

const CONNECTION_ID = '00000000-0000-0000-0000-000000000832';

/** The slice of the repository this spec drives (the port type is intra-context). */
interface PickupRepo {
  create(input: {
    id: string;
    connectionId: string;
    carrier: string | null;
    shipmentIds: string[];
    window: null;
    createdByUserId: null;
    createdAt: Date;
  }): Promise<CourierPickup>;
  transition(id: string, from: CourierPickupStatus[], patch: { status: CourierPickupStatus }): Promise<boolean>;
  listByConnection(connectionId: string, since: Date): Promise<CourierPickup[]>;
  releaseLeftBehind(handedShipmentIds: readonly string[]): Promise<number>;
}

describe('Courier pickup claim (#831)', () => {
  let harness: IntegrationTestHarness;
  let repo: PickupRepo;

  beforeAll(async () => {
    harness = await getTestHarness();
    repo = harness.getApp().get<PickupRepo>(COURIER_PICKUP_REPOSITORY_TOKEN, { strict: false });
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  const create = (id: string, shipmentIds: string[], createdAt = new Date()): Promise<CourierPickup> =>
    repo.create({ id, connectionId: CONNECTION_ID, carrier: 'dpd', shipmentIds, window: null, createdByUserId: null, createdAt });

  it('should list a pickup booked yesterday while it still holds parcels, and drop it once it lets them go', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const midnight = new Date(Date.now() - 60 * 60 * 1000);
    await create('ol_courierpickup_old', ['s1'], yesterday);
    await create('ol_courierpickup_old_done', ['s2'], yesterday);
    await repo.transition('ol_courierpickup_old_done', ['draft'], { status: 'cancelled' });
    await create('ol_courierpickup_today', ['s3']);

    const listed = await repo.listByConnection(CONNECTION_ID, midnight);

    expect(listed.map((p) => p.id)).toEqual(['ol_courierpickup_today', 'ol_courierpickup_old']);
  });

  it('should refuse a second live pickup for a parcel and name it', async () => {
    await create('ol_courierpickup_a', ['s1', 's2']);

    const second = create('ol_courierpickup_b', ['s2', 's3']);

    await expect(second).rejects.toBeInstanceOf(ShipmentAlreadyInPickupException);
    await expect(second).rejects.toMatchObject({ shipmentIds: ['s2'] });
  });

  it('should free the parcels of a refused pickup for a rebook', async () => {
    await create('ol_courierpickup_a', ['s1']);
    expect(await repo.transition('ol_courierpickup_a', ['draft'], { status: 'refused' })).toBe(true);

    const rebook = await create('ol_courierpickup_b', ['s1']);

    expect(rebook.shipmentIds).toEqual(['s1']);
  });

  it('should free the parcels of a pickup the courier missed for a rebook', async () => {
    await create('ol_courierpickup_a', ['s1']);
    expect(await repo.transition('ol_courierpickup_a', ['draft'], { status: 'confirmed' })).toBe(true);
    expect(await repo.transition('ol_courierpickup_a', ['confirmed'], { status: 'missed' })).toBe(true);

    const rebook = await create('ol_courierpickup_b', ['s1']);

    expect(rebook.shipmentIds).toEqual(['s1']);
  });

  it('should free only the parcels the courier left behind, and leave other bookings alone', async () => {
    await create('ol_courierpickup_a', ['s1', 's2', 's3']);
    await repo.transition('ol_courierpickup_a', ['draft'], { status: 'confirmed' });
    await create('ol_courierpickup_other', ['s9']);

    expect(await repo.releaseLeftBehind(['s1', 's2'])).toBe(1);

    // s3 stayed in the warehouse: it can be booked again; s9's booking is untouched.
    expect((await create('ol_courierpickup_b', ['s3'])).shipmentIds).toEqual(['s3']);
    await expect(create('ol_courierpickup_c', ['s9'])).rejects.toBeInstanceOf(ShipmentAlreadyInPickupException);
    await expect(create('ol_courierpickup_d', ['s1'])).rejects.toBeInstanceOf(ShipmentAlreadyInPickupException);
  });

  it('should not move a pickup from a status it is no longer in', async () => {
    await create('ol_courierpickup_a', ['s1']);
    await repo.transition('ol_courierpickup_a', ['draft'], { status: 'confirmed' });

    expect(await repo.transition('ol_courierpickup_a', ['draft'], { status: 'refused' })).toBe(false);
  });
});
