/**
 * Data for the app's mocked /v1 routes, copied from the mock's own constants (station7.tsx:
 * orders, buyers, products, numbers, times) so text and numbers are identical on both sides.
 * Times derive from NOW, the instant both pages are frozen to (the mock's 14:02 notion of "now").
 */
export const NOW = new Date('2026-12-01T14:02:00+01:00');
export const TZ = 'Europe/Warsaw';

const at = (h, m, dayOffset = 0) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + dayOffset);
  d.setUTCHours(h - 1, m, 0, 0); // Warsaw is UTC+1 on the frozen date
  return d.toISOString();
};
export const hr = (h, m) => at(h, m);
export const tomorrow = () => at(12, 0, 1);

const IMG = { 'Słuchawki XYZ': 'SLUCH-XYZ-BLK', 'Ładowarka': 'LAD-USB-C-20', TWS: 'TWS-WHT', Etui: 'ETUI-XYZ-BLK', Smartfon: 'PHONE-XYZ', 'Słuchawki TWS': 'TWS-WHT', 'Etui XYZ': 'ETUI-XYZ-BLK', 'Ładowarka USB-C': 'LAD-USB-C-20', 'Smartfon XYZ 128 GB': 'PHONE-XYZ', 'Kawa 250 g': 'KAWA-PROBKA' };
export const item = (n, q = 1) => ({ name: n, quantity: q, imageUrl: IMG[n] ? `/__img/${IMG[n]}.jpg` : null });
export const CH = { allegro: { connectionId: 'c-allegro', name: 'Sklep główny', platformType: 'allegro' }, erli: { connectionId: 'c-erli', name: 'erli-outlet', platformType: 'erli' }, ps: { connectionId: 'c-ps', name: 'sklep.pl', platformType: 'prestashop' } };

const w = (id, ref, buyer, assign, due, items, extra = {}) => ({
  channel: CH.allegro, assignedToUserId: assign === 'mine' ? 'u1' : assign === 'assigned-other' ? (extra.ownerId ?? 'u2') : null, workId: id, version: 1, orderId: 'o' + id,
  orderReference: ref, buyerName: buyer, dispatchByAt: due, parcelIndex: 1, parcelTotal: 1, lineCount: items.length, items, giftUnits: 0, unitsToVerify: items.length,
  state: 'packable', holdReason: null, holdPlacedAt: null, expeditedAt: null, supportedActions: ['expedite'], assignmentState: assign, claimable: assign !== 'assigned-other',
  completedAt: null, hasBuyerNote: false, buyerNoteAcknowledgedAt: null, ...extra,
});

export const works = [
  w('1', '123456789', 'Jan Kowalski', 'mine', hr(14, 40), [item('Słuchawki XYZ', 2), item('Ładowarka'), item('TWS'), item('Etui'), item('Smartfon')]),
  w('2', '123456788', 'Anna Nowak', 'mine', tomorrow(), [item('Etui XYZ'), item('Ładowarka USB-C')], { channel: CH.erli }),
  w('3', '123456781', 'Firma ABC sp. z o.o.', 'unassigned', hr(11, 0), [item('Smartfon XYZ 128 GB')], { parcelIndex: 2, parcelTotal: 3, channel: CH.ps }),
  w('4', '123456787', 'Marcin Zieliński', 'unassigned', hr(15, 30), [item('Słuchawki TWS'), item('Etui')], { hasBuyerNote: true, expeditedAt: hr(9, 0), supportedActions: ['release_expedite'] }),
  w('5', '123456783', 'Ola Kruk', 'unassigned', null, [item('Ładowarka USB-C')], { giftUnits: 1, channel: CH.erli }),
  w('6', '123456776', 'Bartek Sowa', 'assigned-other', hr(13, 30), [item('Kawa 250 g', 3)]),
  w('8', '123456785', 'Piotr Malinowski', 'unassigned', hr(18, 0), [item('Ładowarka USB-C', 4)], { channel: { connectionId: 'c-woo', name: 'woo-outlet', platformType: 'woocommerce' } }),
  w('9', '123456772', 'Tomasz Bąk', 'mine', null, [item('Kawa 250 g', 2)], { state: 'cancelled', supportedActions: [] }),
  w('10', '123456775', 'Firma XYZ', 'assigned-other', hr(16, 0), [item('Etui XYZ', 8)], { ownerId: 'u3', channel: CH.ps, claimable: false }),
  w('7', '123456779', 'Karolina Wiśniewska', 'unassigned', hr(16, 0), [item('Słuchawki TWS')], { state: 'held', holdReason: 'payment-review', supportedActions: [] }),
];

const L = (id, name, ean, sku, req, ver, attrs) => ({ workLineId: id, productVariantId: 'v' + id, name, sku, ean, gtin: null, requiredQuantity: req, verifiedQuantity: ver, imageUrl: `/__img/${sku}.jpg`, attributes: attrs, binCode: null, weightGrams: null, lengthMm: null, widthMm: null, heightMm: null });

export const parcel = {
  workId: '1', version: 1, orderReference: '123456789', buyerName: 'Jan Kowalski', totalAmount: 349, currency: 'PLN', carrierName: 'InPost',
  route: { processorKind: 'ol_managed_carrier', processorName: 'InPost ShipX', fromRule: true, processorAvailable: true, methodLabel: 'InPost Paczkomat' },
  dispatchByAt: hr(14, 40), parcelIndex: 1, parcelTotal: 1, refusal: null, holdReason: null, sourceChange: null, closedAt: null, packedByUserId: null, assignedToUserId: null,
  invoicePrintedAt: null, labelPrintedAt: null, completedAt: null, packerNotes: [], packingPolicy: { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: false },
  channel: CH.allegro, isGiftOrder: false, channels: [{ connectionId: 'c-allegro', role: 'source', state: '', at: '' }, { connectionId: 'c-ps', role: 'mirror', state: '', at: '' }],
  lines: [
    L('a', 'Słuchawki bezprzewodowe XYZ', '5901234567890', 'SLUCH-XYZ-BLK', 2, 1, { Kolor: 'Czarny' }),
    L('b', 'Ładowarka sieciowa USB-C 20 W', '5901234567891', 'LAD-USB-C-20', 1, 1, { Kolor: 'Biały' }),
    L('c', 'Słuchawki douszne TWS', '5901234567892', 'TWS-WHT', 1, 0, { Kolor: 'Biały' }),
    L('d', 'Etui silikonowe XYZ', '5901234567893', 'ETUI-XYZ-BLK', 1, 0, { Kolor: 'Czarny' }),
    L('e', 'Smartfon XYZ 128 GB', '5901234567894', 'PHONE-XYZ', 1, 0, { Kolor: 'Grafitowy' }),
  ],
};

export const closedParcel = {
  ...parcel, packedByName: 'Tomasz N.', closedAt: hr(14, 2),
  channels: [{ connectionId: 'c-allegro', role: 'source', state: 'ok', at: hr(14, 2) }, { connectionId: 'c-ps', role: 'mirror', state: 'ok', at: hr(14, 2) }],
  lines: parcel.lines.map((l) => ({ ...l, verifiedQuantity: l.requiredQuantity })),
};

/** Documents of the parcel: `ready` = label bought and receipt issued (the mock's closed std box). */
export const docs = (ready) => ({
  workId: '1', invoice: null,
  document: ready ? { kind: 'fiscal-receipt', recordId: 'r1', connectionId: 'c1', platformType: 'eparagony', status: 'registered', failureMode: null, documentNumber: 'PAR/16243', completedAt: hr(14, 33), printable: false, verificationUrl: null, artefacts: [{ medium: 'link', disposition: 'display', label: null, contentType: null }] } : null,
  documentKind: 'fiscal-receipt', blockReason: null, unresolvedReason: null,
  label: { state: ready ? 'ready' : 'none', shipmentId: ready ? 's1' : null, carrier: 'InPost ShipX', trackingNumber: ready ? '602222096600153029618129' : null, providerCode: null, carrierMessage: null, carrierMessageRedacted: false, failedAt: null, parcel: null, phase: null, voidState: null, parcelTemplates: ['small', 'medium', 'large'] },
});

export const packers = [{ id: 'u1', username: 'Tomasz N.', online: true, stationLabel: null }, { id: 'u2', username: 'Kasia M.', online: true, stationLabel: null }, { id: 'u3', username: 'Piotr W.', online: false, stationLabel: null }];
