/**
 * POST /shipments/:shipmentId/label/replace - the order page's "Change size"
 *
 * The route is reached through the real guard stack against a real Postgres. What is asserted here is the surface:
 * who may call it (admin and operator, never a packer or a viewer), that the body is parcel data only, and that an
 * unknown shipment is a 404 rather than a 500. The replacement itself (void, re-buy, the refusal and outcome unions,
 * the lock) is the same code the bench route runs and is covered by `bench-label.service.spec.ts`.
 *
 * @module apps/api/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';
import { loginAsAdmin, loginAsOperator, loginAsPacker, loginAsViewer } from './helpers/test-auth.helper';

describe('Shipment label replace (order page door)', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  const replace = (token: string, id: string, body: Record<string, unknown>) =>
    harness.getHttp().post(`/v1/shipments/${id}/label/replace`).set('Authorization', `Bearer ${token}`).send(body);

  it('should refuse a packer and a viewer with 403', async () => {
    const http = harness.getHttp();
    const ds = harness.getDataSource();
    await replace(await loginAsPacker(http, ds), 'ol_shipment_x', { template: 'small' }).expect(403);
    await replace(await loginAsViewer(http, ds), 'ol_shipment_x', { template: 'small' }).expect(403);
  });

  it('should answer 404 for an unknown shipment, for admin and for operator', async () => {
    const http = harness.getHttp();
    const ds = harness.getDataSource();
    await replace(await loginAsAdmin(http, ds), 'ol_shipment_missing', { template: 'small' }).expect(404);
    await replace(await loginAsOperator(http, ds), 'ol_shipment_missing', { template: 'small' }).expect(404);
  });

  it('should refuse a body that carries anything but parcel data with 400', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    await replace(token, 'ol_shipment_x', { recipient: { email: 'x@y.pl' }, weightGrams: 100 }).expect(400);
    await replace(token, 'ol_shipment_x', {}).expect(400);
    await replace(token, 'ol_shipment_x', { template: 'small', weightGrams: 100 }).expect(400);
  });
});
