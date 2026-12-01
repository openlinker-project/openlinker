/**
 * Slice b1 fixtures: the mock's queue, parcel and document data for each scenario, copied from
 * station7.tsx (ROWS, HP/CH/TW/CS/PH, SCN initial sessions). Kept apart from the shared fixtures so
 * other slices are unaffected. Every value here is the mock's; a diff from it is a fixture bug.
 */
import { hr, tomorrow, CH } from './mock-data.mjs';

export const CHN = { ...CH, woo: { connectionId: 'c-woo', name: 'woo-outlet', platformType: 'woocommerce' } };
const IMG = (sku) => `/__img/${sku}.jpg`;
const SK = { 'Słuchawki XYZ': 'SLUCH-XYZ-BLK', 'Ładowarka': 'LAD-USB-C-20', TWS: 'TWS-WHT', Etui: 'ETUI-XYZ-BLK', Smartfon: 'PHONE-XYZ', 'Słuchawki TWS': 'TWS-WHT', 'Etui XYZ': 'ETUI-XYZ-BLK', 'Ładowarka USB-C': 'LAD-USB-C-20', 'Smartfon XYZ 128 GB': 'PHONE-XYZ', 'Kawa 250 g': 'KAWA-PROBKA' };
// The mock's row names carry the quantity ("Kawa 250 g ×3"): it is part of the name string, so it is part of the fixture name.
const item = (n, q = 1, shown = n) => ({ name: shown, quantity: q, imageUrl: SK[n] ? IMG(SK[n]) : null });
export const PACKERS = [{ id: 'u1', username: 'Tomasz N.', online: true, stationLabel: null }, { id: 'u2', username: 'Kasia M.', online: true, stationLabel: null }, { id: 'u3', username: 'Piotr W.', online: false, stationLabel: null }];

/** The mock's line catalogue (id, names, sku, ean, bin, qty, verified). */
export const LINES = {
  HP: { id: 'a', name: 'Słuchawki bezprzewodowe XYZ', attrs: 'Czarny', sku: 'SLUCH-XYZ-BLK', ean: '5901234567890', bin: 'D-03 · P2', qty: 2, v: 1 },
  CH: { id: 'b', name: 'Ładowarka sieciowa USB-C 20W', attrs: 'Biały', sku: 'LAD-USB-C-20', ean: '5909876543210', bin: 'D-03 · P2', qty: 1, v: 1 },
  TW: { id: 'c', name: 'Słuchawki douszne TWS', attrs: 'Biały', sku: 'TWS-WHT', ean: '5901122334455', bin: 'D-04 · P1', qty: 1, v: 0 },
  CS: { id: 'd', name: 'Etui silikonowe XYZ', attrs: 'Czarny', sku: 'ETUI-XYZ-BLK', ean: '5905566778899', bin: 'G-04 · P1', qty: 1, v: 1 },
  PH: { id: 'e', name: 'Smartfon XYZ 128 GB', attrs: 'Grafitowy', sku: 'PHONE-XYZ', ean: '5906677889900', bin: 'G-04 · P1', qty: 1, v: 0 },
};
export const PHONE_STEPS = [
  { index: 0, text: 'Owiń telefon folią bąbelkową', tickedAt: null },
  { index: 1, text: 'Naklej na karton: bateria litowa (UN3481)', tickedAt: null },
];
export const toLine = (l, extra = {}) => ({
  workLineId: l.id, productVariantId: 'v' + l.id, name: l.name, sku: l.sku, ean: l.ean, gtin: null, requiredQuantity: l.qty, verifiedQuantity: l.v,
  imageUrl: IMG(l.sku), attributes: l.attrs ? { Kolor: l.attrs } : null, binCode: l.bin ?? null, weightGrams: null, lengthMm: null, widthMm: null, heightMm: null, ...extra,
});
export const std = (over = {}) => [LINES.HP, LINES.CH, LINES.TW, LINES.CS, LINES.PH].map((l) => ({ ...l, ...(over[l.id] ?? {}) }));

const w = (id, ref, buyer, assign, due, items, extra = {}) => ({
  channel: CHN.allegro, assignedToUserId: assign === 'mine' ? 'u1' : assign === 'assigned-other' ? 'u2' : null, workId: id, version: 1, orderId: 'o' + id,
  orderReference: ref, buyerName: buyer, dispatchByAt: due, parcelIndex: 1, parcelTotal: 1, lineCount: items.length, items, giftUnits: 0, unitsToVerify: items.reduce((a, i) => a + i.quantity, 0),
  state: 'packable', holdReason: null, holdPlacedAt: null, expeditedAt: null, supportedActions: ['expedite'], assignmentState: assign, claimable: assign !== 'assigned-other',
  completedAt: null, hasBuyerNote: false, buyerNoteAcknowledgedAt: null, ...extra,
});
/** ROWS of the mock plus the two held ones its "Wstrzymane" tab hardcodes. */
export const works = (role, o = {}) => {
  const staff = role === 'operator' || role === 'admin';
  const all = [
    w('1', '123456789', 'Jan Kowalski', 'mine', hr(14, 40), [item('Słuchawki XYZ', 2, 'Słuchawki XYZ ×2'), item('Ładowarka'), item('TWS'), item('Etui'), item('Smartfon')], { unitsToVerify: 6, ...(o.w1 ?? {}) }),
    w('2', '123456788', 'Anna Nowak', 'mine', tomorrow(), [item('Etui XYZ'), item('Ładowarka USB-C')], { channel: CHN.erli }),
    w('3', '123456781', 'Firma ABC sp. z o.o.', 'unassigned', hr(11, 0), [item('Smartfon XYZ 128 GB')], { parcelIndex: 2, parcelTotal: 3, channel: CHN.ps }),
    w('4', '123456787', 'Marcin Zieliński', 'unassigned', hr(15, 30), [item('Słuchawki TWS'), item('Etui')], { hasBuyerNote: true, expeditedAt: hr(9, 0), supportedActions: ['release_expedite'], ...(o.w4 ?? {}) }),
    w('5', '123456783', 'Ola Kruk', 'unassigned', null, [item('Ładowarka USB-C')], { channel: CHN.erli }),
    w('8', '123456785', 'Piotr Malinowski', 'unassigned', hr(18, 0), [{ name: 'Produkt', quantity: 4, imageUrl: null }], { channel: CHN.woo, lineCount: 1 }),
    w('7', '123456779', 'Karolina Wiśniewska', 'unassigned', null, [item('Słuchawki TWS')], { state: 'held', holdReason: 'payment-review', supportedActions: [] }),
    w('9', '123456772', 'Tomasz Bąk', 'mine', null, [item('Kawa 250 g', 2, 'Kawa 250 g ×2')], { state: 'cancelled', supportedActions: [] }),
    ...(staff ? [
      w('6', '123456776', 'Bartek Sowa', 'assigned-other', hr(13, 30), [item('Kawa 250 g', 3, 'Kawa 250 g ×3')], { assignedToUserId: 'u2', claimable: true }),
      w('10', '123456775', 'Firma XYZ', 'assigned-other', hr(16, 0), [item('Etui XYZ', 8, 'Etui XYZ ×8')], { channel: CHN.ps, assignedToUserId: 'u3' }),
    ] : []),
  ];
  return o.empty ? [] : all;
};

export const parcelBase = (o = {}) => ({
  workId: '1', version: 1, orderReference: '123456789', buyerName: 'Jan Kowalski', totalAmount: 349, currency: 'PLN', carrierName: 'InPost',
  route: { processorKind: 'ol_managed_carrier', processorName: 'InPost ShipX', fromRule: true, processorAvailable: true, methodLabel: 'Paczkomat KRA01M' },
  dispatchByAt: hr(14, 40), parcelIndex: 1, parcelTotal: 1, refusal: null, holdReason: null, sourceChange: null, closedAt: null, packedByUserId: null, assignedToUserId: 'u1',
  invoicePrintedAt: null, labelPrintedAt: null, completedAt: null, packerNotes: [], buyerNote: null, hasBuyerNote: false, buyerNoteAcknowledgedAt: null, buyerNoteAcknowledgedByUserId: null, otherParcelBuyerNoteAcknowledgements: [],
  packingPolicy: { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: true },
  channel: CHN.allegro, isGiftOrder: false, channels: [{ connectionId: 'c-allegro', role: 'source', state: '', at: '' }, { connectionId: 'c-shop', role: 'mirror', state: '', at: '' }],
  lines: std().map((l) => toLine(l)), ...o,
});

export const receipt = (o = {}) => ({ kind: 'fiscal-receipt', recordId: 'r1', connectionId: 'c1', platformType: 'eparagony', status: 'registered', failureMode: null, documentNumber: 'PAR/16243', completedAt: hr(14, 33), printable: false, verificationUrl: null, artefacts: [{ medium: 'link', disposition: 'display', label: null, contentType: null }], ...o });
export const docsBase = (o = {}) => ({
  workId: '1', invoice: null, document: receipt(), documentKind: 'fiscal-receipt', blockReason: null, unresolvedReason: null,
  label: { state: 'ready', shipmentId: 's1', carrier: 'InPost ShipX', carrierConnectionId: 'c-inpost', carrierPlatformType: 'inpost', trackingNumber: '602222096600153029618129', providerCode: null, carrierMessage: null, carrierMessageRedacted: false, failedAt: null, parcel: { template: 'medium', lengthMm: 380, widthMm: 640, heightMm: 190, weightGrams: null }, phase: null, voidState: null, parcelTemplates: ['small', 'medium', 'large'], ...(o.label ?? {}) },
  ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'label')),
});

const PACKED = [['14:21', '123456770', 'Ola Kruk'], ['14:12', '123456771', 'Tomasz Bąk'], ['13:58', '123456769', 'Firma XYZ'], ['13:40', '123456768', 'Anna Nowak'], ['13:22', '123456767', 'Piotr Wiśniewski'], ['13:05', '123456766', 'Ewa Kozłowska'], ['12:48', '123456765', 'Marek Jankowski'], ['12:30', '123456764', 'Joanna Woźniak'], ['12:10', '123456763', 'Paweł Szymański']]
  .map(([t, ref, buyer], i) => { const [h, m] = t.split(':').map(Number); return { workId: 'p' + i, orderReference: ref, buyerName: buyer, parcelIndex: 1, parcelTotal: 1, closedAt: hr(h, m), packedByUserId: 'u1' }; });
const conn = (id, name, platformType) => ({ id, name, platformType, status: 'active', config: {}, credentialsBacked: true, enabledCapabilities: [], createdAt: hr(9, 0), updatedAt: hr(9, 0) });
const CONNECTIONS = [conn('c-allegro', 'Sklep główny', 'allegro'), conn('c-erli', 'erli-outlet', 'erli'), conn('c-ps', 'sklep.pl', 'prestashop'), conn('c-woo', 'woo-outlet', 'woocommerce'), conn('c-inpost', 'InPost ShipX', 'inpost'), conn('c1', 'Kasa online', 'eparagony'), conn('c-shop', 'sklep.pl', 'prestashop')];

/** All /v1/bench reads for one scene. `p` overrides the open parcel, `d` the documents, `wk` the work list. */
export function scene(role, { p = {}, d = {}, wk = {}, id = '1', packed } = {}) {
  const staff = role === 'operator' || role === 'admin';
  const list = wk.list ?? works(role, wk);
  return {
    [`/bench/work/${id}/parcel`]: parcelBase({ workId: id, ...p }),
    [`/bench/work/${id}/documents`]: docsBase({ workId: id, ...d }),
    [`/bench/work/${id}/presence`]: { others: [] },
    [`/bench/work/${id}/activity`]: { entries: [] },
    '/users/packers': PACKERS,
    '/bench/work': { works: list, executorName: 'Warehouse packing', routing: { ready: true, reason: null }, total: list.length },
    '/bench/metrics': { packedToday: 23, packedTodayByViewer: staff ? 0 : 9, packedYesterday: 20, toPackAllBenches: 37 },
    [`/bench/work/${id}/documents/receipt`]: { url: 'https://verify.example.test/receipt/PAR-16243' },
    '/connections': CONNECTIONS,
    '/bench/work/packed-today': { works: PACKED.slice(0, staff ? 3 : 9).map((x) => ({ ...x, mine: !staff })), total: staff ? 23 : 9 },
    '/bench/unlabelled-parcels': { parcels: staff ? [{ workId: 'u1', orderReference: '123456760', parcelIndex: 1, parcelTotal: 1, closedAt: hr(13, 0), carrier: 'InPost', providerCode: null }] : [], total: staff ? 1 : 0, truncated: false },
  };
}

/** Label route for a mock `sim.carrier` value. */
export const routeFor = (carrier) => ({
  buy: { processorKind: 'ol_managed_carrier', processorName: 'InPost ShipX', fromRule: true, processorAvailable: true, methodLabel: 'Paczkomat KRA01M' },
  reject: { processorKind: 'ol_managed_carrier', processorName: 'InPost ShipX', fromRule: true, processorAvailable: true, methodLabel: 'Paczkomat KRA01M' },
  off: { processorKind: 'ol_managed_carrier', processorName: 'InPost ShipX', fromRule: true, processorAvailable: false, methodLabel: 'Paczkomat KRA01M' },
  shop: { processorKind: 'omp_fulfilled', processorName: 'Sklep główny', fromRule: true, processorAvailable: true, methodLabel: 'Paczkomat KRA01M' },
  none: { processorKind: 'omp_fulfilled', processorName: null, fromRule: false, processorAvailable: true, methodLabel: 'Paczkomat KRA01M' },
})[carrier];
