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
  infakt: conn('c-infakt', 'infakt', 'Księgowość', ['Invoicing'], 'infakt.accounting.v1'),
  ksef: conn('c-ksef', 'ksef', 'KSeF firma', ['Invoicing'], 'ksef.publicapi.v2'),
  subiektGt: conn('c-subgt', 'subiekt-gt', 'Subiekt GT lokalny', ['Invoicing'], 'subiekt.gt.v1'),
  subiektNexo: conn('c-subnexo', 'subiekt-nexo', 'Subiekt nexo', ['Invoicing'], 'subiekt.nexo.v1'),
};
export const ORDER_ID = OID;

const snapshot = {
    orderNumber: '123456789', placedAt: '2026-11-27T12:32:00.000Z', paymentStatus: 'paid',
    buyer: { firstName: 'Jan', lastName: 'Kowalski', email: 'jan@example.com' },
    shippingAddress: { firstName: 'Jan', lastName: 'Kowalski', address1: 'Długa 1', city: 'Gdańsk', postalCode: '80-001', country: 'PL' },
    shipping: { methodName: 'InPost Paczkomat' }, pickupPoint: { id: 'KRA01M', name: 'KRA01M' },
    items: [{ id: 'l1', sku: 'SLUCH-XYZ-BLK', name: 'Słuchawki XYZ', quantity: 2, unitPrice: 100 }], totals: { total: 349, currency: 'PLN' },
};

export const order = (role, over = {}) => ({
  internalOrderId: OID, customerId: null, sourceConnectionId: 'c-allegro', sourceEventId: 'evt1',
  orderSnapshot: snapshot,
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

export function orderFixtures({ role, shipments = [shipment()], receipts = [receipt()], orderOver = {}, emails = mailed, invoiceRecord = null, notices = null }) {
  const connections = Object.values(C);
  const f = {
    [`/orders/${OID}`]: order(role, notices ? { ...orderOver, shippingNotice: role === 'admin' ? notices : notices.map(({ errorDetail, ...n }) => n) } : orderOver),
    '/connections': connections,
    '/shipments': { items: shipments, total: shipments.length, limit: 50, offset: 0 },
    '/fiscal-registrations': receipts,
    '/sales-documents/settings': {},
    [`/orders/${OID}/document-emails`]: emails,
    ...(invoiceRecord ? { [`/orders/${OID}/invoice`]: invoiceRecord, [`/invoices/${invoiceRecord.id}/marketplace-upload`]: { invoiceId: invoiceRecord.id, uploads: [] } } : {}),
    '/system/config': { demoMode: false, storesPersonalData: true },
  };
  for (const c of connections) f[`/connections/${c.id}`] = c;
  return f;
}

/** Provider rows of the mock's DOCP table: connection, invoice number, whether KSeF tracks it. */
export const PROVIDERS = {
  eparagony: { conn: 'c-epa', type: 'eparagony', number: 'FV/eP/2026/11/118' },
  infakt: { conn: 'c-infakt', type: 'infakt', number: 'FV 42/11/2026' },
  ksef: { conn: 'c-ksef', type: 'ksef', number: 'FV/2026/11/0042' },
  subiektGt: { conn: 'c-subgt', type: 'subiekt-gt', number: 'FS 128/11/2026' },
  subiektNexo: { conn: 'c-subnexo', type: 'subiekt-nexo', number: 'FS 77/MAG/11/2026' },
};
export const KSEF_NO = '5252556107-20261127-3F1A9C2B7E-4D';

export const invoice = (prov = 'eparagony', over = {}) => ({
  id: 'ol_inv_1', connectionId: PROVIDERS[prov].conn, orderId: OID, providerType: PROVIDERS[prov].type, documentType: 'vat', status: 'issued',
  providerInvoiceId: 'F1', providerInvoiceNumber: PROVIDERS[prov].number, regulatoryStatus: 'accepted', clearanceReference: KSEF_NO, clearanceDetail: null,
  pdfUrl: null, failureMode: null, failureCode: null, failureReason: null, issuedAt: '2026-11-27T13:41:00.000Z', createdAt: AT, updatedAt: AT, orderSummary: null, ...over,
});

const ruleFor = (kind) => ({ id: 'rule1', country: 'PL', conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: kind === 'invoice' }], documentKind: kind, connectionId: 'c-epa' });
const salesDocument = (kind, over = {}) => ({ orderId: OID, documentKind: kind, document: null, blockReason: null, unresolvedReason: null, blockDetail: null, otherRecords: [], matchedRule: kind ? ruleFor(kind) : null, ...over });

/**
 * Mock `Sim.doc` / `docProv` / `ksef` / `wz` / `mailed` -> app reads. The mock re-simulates the box on any of these but
 * `ksef`/`wz`/`mailed`, then settles; these are the SETTLED states (the catalog waits for them).
 */
export function docFixtures({ doc = 'receipt', docProv = 'eparagony', ksef = 'accepted', wz = 'released', mailed: sentMail = true } = {}) {
  const email = (kind, id) => (sentMail ? [{ id: 'em1', documentKind: kind, documentId: id, sentVia: 'openlinker', outcome: 'sent', failureReason: null, failureMessage: null, createdAt: '2026-11-27T13:43:00.000Z' }] : []);
  const ksefReg = ksef === 'accepted' ? { regulatoryStatus: 'accepted', clearanceReference: KSEF_NO } : ksef === 'waiting' ? { regulatoryStatus: 'submitted', clearanceReference: null } : { regulatoryStatus: 'rejected', clearanceReference: null, clearanceDetail: 'Nieprawidłowy NIP nabywcy (440)' };
  const wzFields = docProv === 'subiektGt' ? (wz === 'released' ? { warehouseReleaseOutcome: 'released', warehouseReleaseNumber: 'WZ 211/11/2026' } : { warehouseReleaseOutcome: 'not-released', warehouseReleaseNumber: null }) : {};
  const base = { receipts: [], invoiceRecord: null, orderOver: {}, emails: [] };
  switch (doc) {
    case 'receipt':
      return { ...base, receipts: [receipt()], emails: email('fiscal-receipt', 'ol_fiscal_1'), orderOver: { salesDocument: salesDocument('fiscal-receipt') } };
    case 'invoice': {
      const rec = invoice(docProv, { ...ksefReg, ...wzFields, });
      return { ...base, invoiceRecord: rec, emails: email('invoice', rec.id), orderOver: { salesDocument: salesDocument('invoice') } };
    }
    // The mock keeps the document kind at "receipt" for these, so the failed record is the receipt's.
    case 'reject':
      return { ...base, receipts: [receipt({ status: 'failed', failureMode: 'rejected', failureReason: 'Seria numeracji FV/eP nie istnieje', registeredAt: null, documentReference: null, artefacts: [] })], orderOver: { salesDocument: salesDocument('fiscal-receipt') } };
    case 'unconfirmed':
      return { ...base, receipts: [receipt({ status: 'failed', failureMode: 'in-doubt', failureReason: 'Brak odpowiedzi na czas', registeredAt: null, documentReference: null, artefacts: [] })], orderOver: { salesDocument: salesDocument('fiscal-receipt') } };
    case 'blocked':
      return { ...base, orderOver: { salesDocumentBlockReason: 'missing-tax-rate', salesDocument: salesDocument('fiscal-receipt', { blockReason: 'missing-tax-rate' }), orderSnapshot: { ...snapshot, items: [{ id: 'l1', sku: 'ETUI-XYZ-BLK', name: 'Etui silikonowe XYZ', quantity: 1, price: 29 }] } } };
    case 'none':
      return { ...base, orderOver: { salesDocument: salesDocument(null, { unresolvedReason: 'no-configuration-for-country', blockReason: 'unresolved-routing' }) } };
    // A record whose status this build does not recognise reads as "unknown document".
    case 'unknown':
      return { ...base, invoiceRecord: invoice(docProv, { status: 'unrecognised-status', regulatoryStatus: 'not-applicable', clearanceReference: null }), orderOver: { salesDocument: salesDocument('invoice') } };
    case 'batch':
      return { ...base, orderOver: { salesDocumentBlockReason: 'trigger-model-batched', salesDocument: salesDocument('fiscal-receipt', { blockReason: 'trigger-model-batched' }) } };
    case 'request':
      return { ...base, orderOver: { salesDocumentBlockReason: 'trigger-model-manual', salesDocument: salesDocument('invoice', { blockReason: 'trigger-model-manual' }) } };
    default:
      return { ...base, orderOver: { salesDocument: salesDocument('invoice') } };
  }
}

/** After the box closes the mock reports each connection's shipping notice; `channel` is the mock's lever for the source's answer. */
export function noticeFixtures({ channel = 'ok', mirror = true } = {}) {
  const at = '2026-12-01T13:03:00.000Z';
  const state = { ok: 'ok', reject: 'rejected', reauth: 'retry', unsupported: 'unsupported' }[channel];
  // The mock's channel lever rejects both connections at once (Allegro 422 / PrestaShop 500); only an admin is sent the detail.
  const rejected = state === 'rejected';
  const notices = [{ connectionId: 'c-allegro', role: 'source', state, at, ...(rejected ? { errorDetail: 'Allegro 422: lineItems' } : {}) }];
  if (mirror) notices.push({ connectionId: 'c-shop', role: 'mirror', state: rejected ? 'rejected' : 'ok', at, ...(rejected ? { errorDetail: 'PrestaShop 500: order state 4' } : {}) });
  const base = simFixtures({ carrier: 'buy', stage: 'auto' });
  return { ...base, notices, orderOver: { ...base.orderOver, fulfillmentState: 'not-shipped', packedAt: at } };
}
