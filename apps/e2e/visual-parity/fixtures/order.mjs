/**
 * /v1 reads for the order-detail tab "Wysyłka i dokumenty" (slice o). Data copied from the mock's order view
 * (station7.tsx OrderView: #123456789, Jan Kowalski, 349,00 zł, 27 Nov 2026 13:32, Allegro source + shop mirror).
 */
const AT = '2026-12-01T13:30:00.000Z';
const OID = 'ol_order_demo1';
const conn = (id, platformType, name, caps, adapterKey) => ({
  id, name, platformType, status: 'active', config: {}, credentialsBacked: true, credentialsStored: true, adapterKey,
  enabledCapabilities: caps, supportedCapabilities: caps, createdAt: AT, updatedAt: AT,
});
export const C = {
  allegro: conn('c-allegro', 'allegro', 'Sklep główny', ['OrderSource', 'OfferManager'], 'allegro.publicapi.v1'),
  shop: conn('c-shop', 'prestashop', 'sklep.pl', ['OrderProcessorManager'], 'prestashop.webservice.v1'),
  inpost: conn('c-inpost', 'inpost', 'InPost ShipX', ['ShippingProviderManager'], 'inpost.shipx.v1'),
  epa: conn('c-epa', 'eparagony', 'Kasa online', ['Fiscalization', 'Invoicing'], 'eparagony.documents.v3'),
};
export const ORDER_ID = OID;

export const order = (role, over = {}) => ({
  internalOrderId: OID, customerId: null, sourceConnectionId: 'c-allegro', sourceEventId: 'evt1',
  orderSnapshot: {
    orderNumber: '123456789', placedAt: '2026-11-27T12:32:00.000Z', paymentStatus: 'paid',
    buyer: { firstName: 'Jan', lastName: 'Kowalski', email: 'jan@example.com' },
    shippingAddress: { firstName: 'Jan', lastName: 'Kowalski', address1: 'Długa 1', city: 'Gdańsk', postalCode: '80-001', country: 'PL' },
    shipping: { methodName: 'InPost Paczkomat' }, pickupPoint: { id: 'KRA01M', name: 'KRA01M' },
    items: [{ id: 'l1', sku: 'SLUCH-XYZ-BLK', name: 'Słuchawki XYZ', quantity: 2, unitPrice: 100 }], totals: { total: 349, currency: 'PLN' },
  },
  syncStatus: [{ destinationConnectionId: 'c-shop', status: 'synced', externalOrderId: '123' }], syncAttempts: [], recordStatus: 'ready',
  salesDocument: { orderId: OID, documentKind: 'fiscal-receipt', document: null, blockReason: null, unresolvedReason: null, blockDetail: null, otherRecords: [], matchedRule: { id: 'rule1', country: 'PL', conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: false }], documentKind: 'fiscal-receipt', connectionId: 'c-epa' } },
  sourceDeliveryMethodName: 'Paczkomat', sourceDeliveryMethodId: 'alg-paczkomat',
  deliveryResolution: { source: 'rule', processorKind: 'ol_managed_carrier', processorConnectionId: 'c-inpost', processorAvailable: true, parcelProfile: { parcelTemplate: 'B', lengthMm: 190, widthMm: 380, heightMm: 640, defaultWeightGrams: 1000 } },
  createdAt: AT, updatedAt: AT, paymentWriteback: [], omsAttention: [], holdHistory: [], activeHold: null, fulfillmentState: 'not-shipped',
  shippingNotice: [],
  ...over,
});

export const shipment = (over = {}) => ({
  id: 'ol_shipment_1', orderId: OID, customerId: null, connectionId: 'c-inpost', shippingMethod: 'paczkomat', status: 'generated',
  providerShipmentId: '777', paczkomatId: 'KRA01M', sourceDeliveryMethodId: null, deliveryIntent: null, trackingNumber: '602222096600153029618129',
  providerCode: null, carrier: 'inpost', labelPdfRef: 'ref', dispatchedAt: null, deliveredAt: null, cancelledAt: null, failedAt: null,
  serviceCode: 'inpost_locker_standard', cashOnDelivery: null, parcel: { template: 'B', lengthMm: 190, widthMm: 380, heightMm: 640, weightGrams: 1200 },
  errorMessage: null, createdAt: AT, updatedAt: AT, orderSummary: null, waybillRelay: null, ...over,
});

export const receipt = (over = {}) => ({
  id: 'ol_fiscal_1', connectionId: 'c-epa', orderId: OID, providerType: 'eparagony', idempotencyKey: 'k', attempt: 1, previousAttemptId: null,
  status: 'registered', providerReference: 'EP-1', documentReference: 'PAR/16243', signingIdentity: null, registeredAt: '2026-11-27T13:41:00.000Z', regimeExtras: null,
  artefacts: [{ medium: 'link', disposition: 'display', content: 'https://example.com/receipt', contentType: null, label: null }],
  failureMode: null, failureReason: null, providerFailureDetails: null, createdAt: AT, updatedAt: AT, ...over,
});

/**
 * Mock `Sim.stage` / `Sim.carrier` -> the reads the app derives the same card state from.
 * stage: auto|dispatched|inTransit|delivered|cancelled|outside; carrier: buy|reject|off|shop|none.
 */
export function simFixtures({ stage = 'auto', carrier = 'buy' } = {}) {
  const at = (h, m) => `2026-12-01T${h}:${m}:00.000Z`;
  const sent = '2026-11-27T15:05:00.000Z'; // the mock prints "27 lis, 16:05" and "29 lis, 11:20"
  let shipments = [shipment()];
  let orderOver = {};
  const stageMap = {
    dispatched: { status: 'dispatched', dispatchedAt: sent },
    inTransit: { status: 'in-transit', dispatchedAt: sent },
    delivered: { status: 'delivered', dispatchedAt: sent, deliveredAt: '2026-11-29T10:20:00.000Z' },
    cancelled: { status: 'cancelled', cancelledAt: '2026-11-27T13:50:00.000Z' },
  };
  if (stageMap[stage]) shipments = [shipment(stageMap[stage])];
  // A destination-fulfilled shipment is the channel's own number, which the card reads as sent outside OL.
  if (stage === 'outside') { shipments = [shipment({ shippingMethod: 'omp', status: 'dispatched', dispatchedAt: sent, labelPdfRef: null })]; orderOver = { fulfillmentState: 'dispatched' }; }
  if (stage === 'dispatched' || stage === 'inTransit') orderOver = { fulfillmentState: 'dispatched' };
  if (stage === 'delivered') orderOver = { fulfillmentState: 'delivered' };
  const res = (o) => ({ deliveryResolution: { source: 'rule', processorKind: 'ol_managed_carrier', processorConnectionId: 'c-inpost', processorAvailable: true, parcelProfile: { parcelTemplate: 'B', lengthMm: 190, widthMm: 380, heightMm: 640, defaultWeightGrams: 1000 }, ...o } });
  if (carrier === 'reject') shipments = [shipment({ status: 'failed', failedAt: '2026-11-27T13:42:00.000Z', errorMessage: 'receiver.phone Numer telefonu odbiorcy jest nieprawidłowy', providerShipmentId: null, trackingNumber: null, labelPdfRef: null })];
  if (carrier === 'off') { shipments = []; orderOver = res({ processorAvailable: false }); }
  if (carrier === 'shop') { shipments = []; orderOver = res({ processorKind: 'omp_fulfilled', processorConnectionId: 'c-allegro' }); }
  if (carrier === 'none') { shipments = []; orderOver = { deliveryRider: { rider: 'unmapped' }, deliveryResolution: { source: 'default', processorKind: 'omp_fulfilled', processorConnectionId: null } }; }
  // The mock re-simulates the box on a carrier change, so its receipt is still being registered there.
  const receiptOver = carrier === 'buy' && stage === 'auto' ? {} : { status: 'pending', attempt: 0, registeredAt: null, documentReference: null, artefacts: [] };
  return { shipments, orderOver, receipts: [receipt(receiptOver)] };
}

export const mailed = [{ id: 'em1', documentKind: 'fiscal-receipt', documentId: 'ol_fiscal_1', sentVia: 'openlinker', outcome: 'sent', failureReason: null, failureMessage: null, createdAt: '2026-11-27T13:42:00.000Z' }];

export function orderFixtures({ role, shipments = [shipment()], receipts = [receipt()], orderOver = {}, emails = mailed }) {
  const connections = Object.values(C);
  const f = {
    [`/orders/${OID}`]: order(role, orderOver),
    '/connections': connections,
    '/shipments': { items: shipments, total: shipments.length, limit: 50, offset: 0 },
    '/fiscal-registrations': receipts,
    '/sales-documents/settings': {},
    [`/orders/${OID}/document-emails`]: emails,
    '/system/config': { demoMode: false, storesPersonalData: true },
  };
  for (const c of connections) f[`/connections/${c.id}`] = c;
  return f;
}
