/**
 * Closed-box documents and route for the bench "Shipping sim" and "Sales document sim" groups (slice b3).
 * Each function turns the mock's Sim patch (station7.tsx DEF_SIM / SHIP / DOCP) into the /v1 bench DTOs the real
 * app renders the same screen from. Facts are copied from the mock: ship keys, provider names, document numbers.
 */
import { closedParcel, docs, hr } from './mock-data.mjs';

export const CONN = {
  inpost: { id: 'c-inpost', name: 'InPost ShipX', type: 'inpost' },
  dpd: { id: 'c-dpd', name: 'DPD Polska', type: 'dpd' },
  furgonetka: { id: 'c-furgonetka', name: 'Furgonetka', type: 'furgonetka' },
  eparagony: { id: 'c-eparagony', name: 'Kasa online', type: 'eparagony' },
  infakt: { id: 'c-infakt', name: 'Księgowość', type: 'infakt' },
  ksef: { id: 'c-ksef', name: 'KSeF firma', type: 'ksef' },
  subiektGt: { id: 'c-subiekt', name: 'Subiekt w biurze', type: 'subiekt' },
  subiektNexo: { id: 'c-nexo', name: 'Subiekt nexo', type: 'subiekt-nexo' },
};
export const SHIP = {
  'inpost-locker': { conn: CONN.inpost, pl: 'Paczkomat', place: 'KRA01M', sizes: true },
  'inpost-courier': { conn: CONN.inpost, pl: 'Kurier InPost', sizes: false },
  'inpost-pop': { conn: CONN.inpost, pl: 'Punkt odbioru InPost', place: 'POP-KRA112', sizes: true },
  'dpd-courier': { conn: CONN.dpd, pl: 'Kurier DPD', sizes: false },
  'dpd-pickup': { conn: CONN.dpd, pl: 'DPD Pickup', place: 'PL12345', sizes: false },
  furgonetka: { conn: CONN.furgonetka, pl: 'Kurier przez Furgonetkę', sizes: false },
};
export const DOCP = {
  eparagony: { conn: CONN.eparagony, inv: 'FV/eP/2026/11/118' },
  infakt: { conn: CONN.infakt, inv: 'FV 42/11/2026' },
  ksef: { conn: CONN.ksef, inv: 'FV/2026/11/0042' },
  subiektGt: { conn: CONN.subiektGt, inv: 'FS 128/11/2026' },
  subiektNexo: { conn: CONN.subiektNexo, inv: 'FS 77/MAG/11/2026' },
};
export const KSEF_NO = '5252556107-20261127-3F1A9C2B7E-4D';
export const DEF = { carrier: 'buy', doc: 'receipt', receipt: 'link', ship: 'inpost-locker', docProv: 'eparagony', channel: 'ok', mirror: true, replace: 'ok', print: 'ok', stage: 'auto', ksef: 'accepted', wz: 'released', mailed: true };

/** Documents read for the closed box. */
export function b3Documents(simPatch, role) {
  const sim = { ...DEF, ...simPatch };
  const sh = SHIP[sim.ship];
  const base = docs(true);
  const staff = role !== 'packer';
  const label = { ...base.label, parcelTemplates: sh.sizes ? ['small', 'medium', 'large'] : [] };
  label.carrierConnectionId = sh.conn.id; label.carrierPlatformType = sh.conn.type; label.carrier = sh.conn.name;
  label.parcel = sh.sizes ? { template: 'medium', lengthMm: null, widthMm: null, heightMm: null, weightGrams: null } : null;
  if (sim.carrier === 'reject') {
    Object.assign(label, { state: 'unavailable', shipmentId: null, trackingNumber: null, providerCode: 'receiver.phone', failedAt: hr(14, 2),
      carrierMessage: staff ? 'Numer telefonu odbiorcy jest nieprawidłowy' : null, carrierMessageRedacted: !staff });
  } else if (sim.carrier !== 'buy') {
    Object.assign(label, { state: 'none', shipmentId: null, trackingNumber: null });
  }
  const prov = DOCP[sim.docProv];
  const kind = sim.doc === 'receipt' ? 'fiscal-receipt' : 'invoice';
  let document = null; let blockReason = null; let unresolvedReason = null;
  const common = { recordId: 'r1', connectionId: prov.conn.id, platformType: prov.conn.type, connectionName: prov.conn.name, completedAt: hr(14, 3) };
  const invNo = prov.inv;
  switch (sim.doc) {
    case 'receipt': {
      const art = { link: [{ medium: 'link', disposition: 'display', label: null, contentType: null }], print: [{ medium: 'document', disposition: 'print', label: null, contentType: null }], linkWait: [{ medium: 'link', disposition: 'display', label: null, contentType: null }], linkFail: [{ medium: 'link', disposition: 'display', label: null, contentType: null }], noLink: [] }[sim.receipt];
      document = { ...common, kind: 'fiscal-receipt', status: 'registered', failureMode: null, documentNumber: 'PAR/16243', printable: false, verificationUrl: null, artefacts: art };
      break;
    }
    case 'invoice': document = { ...common, kind: 'invoice', status: 'issued', failureMode: null, documentNumber: invNo, printable: true, verificationUrl: null, artefacts: null, clearanceReference: KSEF_NO, regulatoryStatus: sim.ksef === 'waiting' ? 'submitted' : sim.ksef === 'rejected' ? 'rejected' : 'accepted' }; break;
    case 'link': document = { ...common, kind: 'invoice', status: 'issued', failureMode: null, documentNumber: invNo, printable: false, verificationUrl: 'https://ksef.example/verify/' + invNo, artefacts: null }; break;
    case 'notPrintable': document = { ...common, kind: 'invoice', status: 'issued', failureMode: null, documentNumber: invNo, printable: false, verificationUrl: null, artefacts: null }; break;
    case 'unknown': document = { ...common, kind: 'credit-note', status: 'issued', failureMode: null, documentNumber: null, printable: false, verificationUrl: null, artefacts: null }; break;
    case 'reject': document = { ...common, kind: kind === 'fiscal-receipt' ? 'fiscal-receipt' : 'invoice', status: 'failed', failureMode: 'rejected', documentNumber: null, printable: false, verificationUrl: null, artefacts: null }; break;
    case 'unconfirmed': document = { ...common, kind, status: 'failed', failureMode: 'in-doubt', documentNumber: null, printable: false, verificationUrl: null, artefacts: null }; break;
    case 'blocked': blockReason = 'missing-tax-rate'; break;
    case 'batch': blockReason = 'trigger-model-batched'; break;
    case 'request': blockReason = 'trigger-model-manual'; break;
    case 'none': unresolvedReason = 'no-configuration-for-country'; break;
  }
  return { ...base, label, document, documentKind: kind, blockReason, unresolvedReason };
}

/** Parcel read for the closed box: the route says who buys the label. */
export function b3Parcel(simPatch) {
  const sim = { ...DEF, ...simPatch };
  const sh = SHIP[sim.ship];
  const route = sim.carrier === 'shop'
    ? { processorKind: 'omp_fulfilled', processorName: 'Sklep główny', fromRule: true, processorAvailable: true, methodLabel: sh.pl }
    : sim.carrier === 'none'
      ? { processorKind: 'omp_fulfilled', processorName: null, fromRule: false, processorAvailable: true, methodLabel: sh.pl }
      : { processorKind: 'ol_managed_carrier', processorName: sh.conn.name, fromRule: true, processorAvailable: sim.carrier !== 'off', methodLabel: sh.place ? `${sh.pl} ${sh.place}` : sh.pl };
  return { ...closedParcel, carrierName: sh.conn.name, route };
}
