/**
 * Slice b2 of the bench catalog: events from outside, the eight hold reasons, channel and shop answers.
 * Fixtures: fixtures/bench-b1.mjs (the shared bench scene). Mock levers: the panel's "Zdarzenia z zewnątrz" and
 * "Kanał i sklep" sections, driven by DOM clicks (the panel itself is hidden by the runner).
 */
import { scene, std, toLine, receipt, CHN } from '../fixtures/bench-b1.mjs';
import { hr } from '../fixtures/mock-data.mjs';
import { entry } from './bench-b1.mjs';

const HOLDS = ['payment-review', 'fraud-review', 'operator', 'stock-shortfall', 'address-invalid', 'awaiting-amendment', 'awaiting-customer-confirmation', 'external'];
const PRE = { 'mp:pack-v7:open': true, 'mp:pack-v7:secs': { ext: true, conn: true } };
const openRow = (text = 'Słuchawki XYZ') => async (p) => {
  await p.locator(`text=${text}`).first().click({ force: true, timeout: 5000 });
  await p.evaluate(() => document.activeElement?.blur());
  await p.mouse.move(700, 800);
  await p.waitForTimeout(1500);
};
// Panel buttons are clicked in the DOM: the panel is display:none, which needs no layout for a click.
const act = (label) => async (m) => { await m.locator('.mp button.mp-act').filter({ hasText: label }).first().evaluate((el) => el.click()); await m.waitForTimeout(900); };
const radio = (label, ctl = '') => async (m) => { await m.locator('.mp .mp-ctl', { hasText: ctl }).locator('button[role=radio]').filter({ hasText: label }).first().evaluate((el) => el.click()); await m.waitForTimeout(500); };
const toggle = (label) => async (m) => { await m.locator('.mp-ctl', { hasText: label }).locator('button[role=switch]').evaluate((el) => el.click()); await m.waitForTimeout(500); };
const holdSelect = (key) => async (m) => { await m.locator('.mp select[aria-label="Powód wstrzymania"]').evaluate((el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }, key); await m.waitForTimeout(400); };
const closeMock = async (m) => { await m.waitForTimeout(500); await m.evaluate(() => window.__sim({ close: true })); await m.waitForTimeout(2600); };
const sim = (patch) => async (m) => { await m.evaluate((s) => window.__sim(s), patch); await m.waitForTimeout(500); };
// st: per-entry state the fixtures read and the app steps flip (a parcel that changes under an open box).
// The open box is re-read every 10 s (its data stays fresh for 30 s, so a focus event alone re-reads nothing): fast-forward the app's clock.
const refetch = async (p) => { await p.clock.fastForward(11000); await p.waitForTimeout(3500); };
const ev = (id, title, { mock, app, clock, tail = 800, fx = (r) => scene(r) }) => { const st = {}; return entry({ id: 'b2-' + id, title, mock: { sc: 'std', pre: PRE, steps: async (m) => { for (const s of [].concat(mock)) await s(m); await m.waitForTimeout(tail); } },
  app: { route: '/bench', fakeClock: clock, fixtures: (r) => { for (const k of Object.keys(st)) delete st[k]; return fx(r, st); }, steps: async (p) => { await openRow()(p); if (app) await app(p, st); } } }); };
const closedP = (extra = {}) => ({ lines: std({ c: { v: 1 }, e: { v: 1 }, d: { v: 1 }, a: { v: 2 } }).map((l) => toLine(l)), closedAt: hr(14, 2), packedByUserId: 'u1', packedByName: 'Tomasz N.', channels: [{ connectionId: 'c-allegro', role: 'source', state: 'ok', at: hr(14, 2) }, { connectionId: 'c-shop', role: 'mirror', state: 'ok', at: hr(14, 2) }], ...extra });

export default [
  // ---- external events
  ev('ev-heldNow', 'Event: the parcel is held now', { mock: act('wstrzymana teraz'), fx: (r) => scene(r, { p: { refusal: 'held', holdReason: 'payment-review' } }) }),
  ev('ev-cancelledNow', 'Event: the parcel is cancelled now', { mock: act('anulowana teraz'), fx: (r) => scene(r, { p: { refusal: 'cancelled' } }) }),
  ev('ev-notYours', 'Event: reassigned to someone else', { mock: act('przejęta przez innego'), fx: (r, st) => { const f = scene(r); f['GET /bench/work/1/parcel'] = () => ({ ...f['/bench/work/1/parcel'], assignedToUserId: st.flip ? 'u2' : (r === 'packer' ? 'u1' : 'u9'), version: st.flip ? 2 : 1 }); return f; }, clock: true, app: async (p, st) => { st.flip = true; await refetch(p); } }),
  ev('ev-elsewhere', 'Event: done on another station', { mock: act('gotowa na innym stanowisku'), fx: (r, st) => { const f = scene(r); const base = f['/bench/work/1/parcel']; f['GET /bench/work/1/parcel'] = () => (st.flip ? { ...base, closedAt: hr(14, 2), packedByUserId: 'u2', packedByName: 'Kasia M.', version: 2 } : base); return f; }, clock: true, app: async (p, st) => { st.flip = true; await refetch(p); } }),
  ev('ev-gone', 'Event: the parcel is gone', { mock: act('zniknęła'), fx: (r) => { const f = scene(r); f['GET /bench/work/1/parcel'] = () => ({ __http: 404 }); return f; } }),
  ev('ev-collision', 'Event: a second person opens the parcel', { mock: act('druga osoba otwiera'), fx: (r) => { const f = scene(r); f['POST /bench/work/1/presence'] = { collision: true, others: [{ displayName: 'Kasia M.' }] }; return f; } }),
  ev('ev-shipped', 'Event: the courier collected, reopen is refused', { mock: [closeMock, act('kurier zabrał'), async (m) => { await m.getByRole('button', { name: /Otwórz ponownie/ }).first().click({ force: true }); await m.waitForTimeout(700); await m.getByRole('button', { name: /Otwórz ponownie/ }).last().click({ force: true }); await m.waitForTimeout(900); }],
    fx: (r) => { const f = scene(r, { p: closedP() }); f['POST /bench/work/1/reopen'] = { outcome: 'refused', reason: 'shipped', parcel: null }; return f; }, app: async (p) => { await p.getByRole('button', { name: /Otwórz ponownie/ }).first().click({ force: true }); await p.waitForTimeout(700); await p.getByRole('button', { name: /Otwórz ponownie/ }).last().click({ force: true }); await p.waitForTimeout(1200); } }),
  ev('ev-kitShort', 'Event: a kit part is missing', { mock: act('brak składnika zestawu'), fx: (r) => scene(r) }),
  ev('ev-link', 'Event: no network', { mock: act('brak sieci'), fx: (r) => scene(r), app: async (p) => { await p.context().setOffline(true); await p.waitForTimeout(1500); } }),
  ev('ev-server', 'Event: the system is not answering', { mock: act('system nie odpowiada'), fx: (r) => { const f = scene(r); f['/bench/work/1/activity'] = { entries: [{ workLineId: 'b', name: 'Ładowarka sieciowa USB-C 20W', kind: 'verified', at: hr(14, 34), byUserId: 'u1' }] }; f['POST /bench/work/1/verifications'] = { __abort: true }; return f; }, app: async (p) => { await p.keyboard.type('5901234567890', { delay: 0 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1800); } }),
  ev('ev-unanswered', 'Event: a scan without an answer', { mock: act('skan bez odpowiedzi'), fx: (r) => { const f = scene(r); f['POST /bench/work/1/verifications'] = { __http: 500 }; return f; }, app: async (p) => { await p.keyboard.type('5901234567890', { delay: 0 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1800); } }),
  ev('ev-loading', 'Event: loading', { mock: act('wczytywanie'), fx: (r) => scene(r) }),
  ev('ev-error', 'Event: load error', { mock: act('błąd wczytywania'), fx: (r) => { const f = scene(r); f['GET /bench/work/1/parcel'] = { __http: 400 }; return f; } }),
  ...[['taken', 'ktoś był szybszy', { outcome: 'refused', reason: 'taken', parcel: null }], ['locked', 'już przypisana', { outcome: 'refused', reason: 'not-claimable', parcel: null }], ['noneFree', 'nic wolnego', { outcome: 'nothing-to-claim', reason: null, parcel: null }], ['claimFail', 'błąd przejęcia', { __http: 500 }]].map(([k, lab, ans]) => ev('ev-' + k, 'Queue message: ' + k, { mock: act(lab),
    fx: (r) => { const f = scene(r); f['POST /bench/work/claim-next'] = () => ans; return f; }, app: async (p) => { await p.getByRole('button', { name: /Weź następną paczkę/ }).click({ force: true }); await p.mouse.move(700, 880); await p.waitForTimeout(1200); } })),

  // ---- hold reasons
  ...HOLDS.map((k) => ev('hold-' + k, 'Hold reason: ' + k, { mock: [holdSelect(k), act('wstrzymana teraz')], fx: (r) => scene(r, { p: { refusal: 'held', holdReason: k } }) })),

  // ---- channel and shop
  ...[['reject', 'odrzuci'], ['reauth', 'wymaga logowania'], ['unsupported', 'nie obsługuje']].map(([k, lab]) => ev('ch-' + k, 'Channel answer: ' + k, { mock: [radio(lab, 'Kanał sprzedaży'), closeMock],
    fx: (r) => scene(r, { p: closedP({ channels: [{ connectionId: 'c-allegro', role: 'source', state: { reject: 'rejected', reauth: 'retry', unsupported: 'unsupported' }[k], at: hr(14, 2) }, { connectionId: 'c-shop', role: 'mirror', state: k === 'reject' ? 'rejected' : 'ok', at: hr(14, 2) }] }) }) })),
  ev('ch-mirrorOff', 'Order copy in the shop off', { mock: [toggle('Kopia zamówienia w sklepie'), closeMock], fx: (r) => scene(r, { p: closedP({ channels: [{ connectionId: 'c-allegro', role: 'source', state: 'ok', at: hr(14, 2) }] }) }) }),
  // The load setting applies to the NEXT parcel that opens: both sides go back to the list and open the second parcel (Anna Nowak's),
  // which the app has not read yet (an already-read parcel is shown from its cache while it is re-read, so it cannot show a load).
  ...['normal', 'slow', 'error'].map((k) => ev('load-' + k, 'Parcel load: ' + k, { tail: k === 'slow' ? 0 : 800, mock: [radio({ normal: '0,7 s', slow: '2 s', error: 'błąd' }[k], 'Wczytywanie paczki'), async (m) => { await m.getByRole('button', { name: /Wróć do listy/ }).first().click({ force: true }); await m.waitForTimeout(600); await m.locator('text=Etui XYZ').first().click({ force: true }); }],
    fx: (r, st) => { const f = scene(r); const two = scene(r, { id: '2', p: { orderReference: '123456788', buyerName: 'Anna Nowak', dispatchByAt: hr(14, 40), channel: CHN.erli, channels: [{ connectionId: 'c-erli', role: 'source', state: '', at: '' }, { connectionId: 'c-shop', role: 'mirror', state: '', at: '' }], lines: [toLine({ id: 'k', name: 'Etui silikonowe XYZ', attrs: 'Czarny', sku: 'ETUI-XYZ-BLK', ean: '5905566778899', bin: 'G-04 · P1', qty: 1, v: 0 }), toLine({ id: 'l', name: 'Ładowarka sieciowa USB-C 20W', attrs: 'Biały', sku: 'LAD-USB-C-20', ean: '5909876543210', bin: 'D-03 · P2', qty: 1, v: 0 })] }, d: { document: receipt({ kind: 'invoice', platformType: 'eparagony', status: 'issued', documentNumber: 'FV/eP/2026/11/118', printable: true, clearanceReference: null, regulatoryStatus: 'accepted', artefacts: null }), documentKind: 'invoice' } });
      for (const [key, v] of Object.entries(two)) if (key.startsWith('/bench/work/2/')) f[key] = v;
      const base2 = two['/bench/work/2/parcel']; f['GET /bench/work/2/parcel'] = async () => { if (st.mode === 'error') return { __http: 400 }; if (st.mode === 'slow') await new Promise((res) => setTimeout(res, 2000)); return base2; }; return f; },
    app: async (p, st) => { await p.getByRole('button', { name: /Wróć do kolejki/ }).first().click({ force: true }); await p.waitForTimeout(600); st.mode = k; await p.locator('text=Etui XYZ').first().click({ force: true }); } })),];
