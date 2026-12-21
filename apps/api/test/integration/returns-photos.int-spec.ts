/**
 * Return photos (#4624 E3, ADR-092) against real Postgres: the bytes round-trip
 * through `bytea`, a list read carries no bytes, and five uploads racing for
 * the last slots leave exactly five photos.
 *
 * @module apps/api/test/integration
 */
import {
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURN_PHOTO_MAX_PER_LINE,
  RETURN_PHOTO_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  type IReturnCustodyService,
  type IReturnPhotoService,
  type IReturnsService,
} from '@openlinker/core/returns';
import { createTestConnection } from './helpers/test-connection.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

describe('Return photos integration (#4624)', () => {
  let harness: IntegrationTestHarness;
  let connectionId: string;

  const photos = (): IReturnPhotoService =>
    harness.getApp().get<IReturnPhotoService>(RETURN_PHOTO_SERVICE_TOKEN, { strict: false });
  const returns = (): IReturnsService =>
    harness.getApp().get<IReturnsService>(RETURNS_SERVICE_TOKEN, { strict: false });

  const custody = (): IReturnCustodyService =>
    harness.getApp().get<IReturnCustodyService>(RETURN_CUSTODY_SERVICE_TOKEN, { strict: false });

  beforeAll(async () => {
    harness = await getTestHarness();
  });
  beforeEach(async () => {
    connectionId = (await createTestConnection(harness.getDataSource(), { name: 'Photo source' })).id;
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  async function returnWithLine(): Promise<{ returnId: string; lineId: string }> {
    const { record } = await returns().upsertFromObservation(connectionId, {
      externalReturnId: `RET-PHOTO-${Date.now()}`,
      externalOrderId: 'ORD-1',
      rawStatus: 'DELIVERED',
      createdAt: '2026-12-21T10:00:00.000Z',
      lines: [{ quantity: 1, sku: 'SKU-1', name: 'Kubek' }],
    });
    const lineId = record.lines[0]?.id ?? '';
    return { returnId: record.id, lineId };
  }

  it('should round-trip the bytes and keep them out of the list read', async () => {
    const { returnId, lineId } = await returnWithLine();
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    const saved = await photos().addPhoto({ returnId, lineId, contentType: 'image/jpeg', content: bytes });
    const listed = await photos().listPhotos(returnId);
    const read = await photos().getPhoto(returnId, saved.id);

    expect(listed).toEqual([expect.objectContaining({ id: saved.id, byteSize: bytes.length })]);
    expect(listed[0]).not.toHaveProperty('content');
    expect(read?.content.equals(bytes)).toBe(true);
  });

  it('should keep exactly five photos when uploads race for the last slots', async () => {
    const { returnId, lineId } = await returnWithLine();
    const attempts = Array.from({ length: RETURN_PHOTO_MAX_PER_LINE + 3 }, (_, i) =>
      photos()
        .addPhoto({ returnId, lineId, contentType: 'image/png', content: Buffer.from([i + 1]) })
        .then(
          () => 'ok' as const,
          (error: { reason?: string }) => error.reason ?? 'error'
        )
    );

    const outcomes = await Promise.all(attempts);

    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(RETURN_PHOTO_MAX_PER_LINE);
    expect(outcomes.filter((o) => o === 'too-many')).toHaveLength(3);
    expect(await photos().listPhotos(returnId)).toHaveLength(RETURN_PHOTO_MAX_PER_LINE);
  });

  it('should find a parcel by return id, reference number, waybill and SKU, never by a fragment', async () => {
    const { record } = await returns().upsertFromObservation(connectionId, {
      externalReturnId: 'RET-SCAN-1',
      externalOrderId: 'ORD-2',
      referenceNumber: 'REF-77',
      rawStatus: 'IN_TRANSIT',
      createdAt: '2026-12-21T10:00:00.000Z',
      raw: { parcels: [{ waybill: 'INPOST123456789' }] },
      lines: [{ quantity: 1, sku: 'SKU-SCAN', name: 'Kubek' }],
    });

    const lookup = (code: string): Promise<string[]> =>
      custody()
        .lookupParcel(code)
        .then((matches) => matches.map((m) => `${m.returnId}:${m.matchedBy}`));

    expect(await lookup('RET-SCAN-1')).toEqual([`${record.id}:return-id`]);
    expect(await lookup('REF-77')).toEqual([`${record.id}:reference`]);
    expect(await lookup('INPOST123456789')).toEqual([`${record.id}:waybill`]);
    expect(await lookup('SKU-SCAN')).toEqual([`${record.id}:sku`]);
    expect(await lookup(record.id)).toEqual([`${record.id}:id`]);
    expect(await lookup('INPOST1234')).toEqual([]);
  });

  it('should grow a line with extra units and keep an operator line through a source re-sync', async () => {
    const observation = {
      externalReturnId: 'RET-EXTRA-1',
      externalOrderId: 'ORD-3',
      rawStatus: 'DELIVERED',
      createdAt: '2026-12-21T10:00:00.000Z',
      lines: [{ quantity: 2, sku: 'MUG', name: 'Kubek' }],
    };
    const { record } = await returns().upsertFromObservation(connectionId, observation);
    const lineId = record.lines[0]?.id ?? '';

    await custody().adviseExtra(lineId, { quantity: 1 });
    await custody().receiveLine(lineId, { quantity: 3, condition: 'new' });
    await custody().setAsideLine(lineId, { quantity: 1, reason: 'send_back' });
    const added = await custody().addLine(record.id, { quantity: 1, sku: 'SOAP', name: 'Mydło' });

    // The channel re-sends the return as it knows it: two mugs, nothing else.
    await returns().upsertFromObservation(connectionId, observation);
    const after = await returns().getReturn(record.id);

    const mug = after?.lines.find((l) => l.id === lineId);
    // The extra mug the operator found survives: 2 announced + 1 found.
    expect(mug).toMatchObject({
      quantityAdvised: 3,
      quantityReceived: 3,
      condition: 'new',
      setAsideReason: 'send_back',
      quantitySetAside: 1,
    });
    expect(after?.lines.find((l) => l.id === added.id)).toMatchObject({ sku: 'SOAP', quantityAdvised: 1 });
  });
});
