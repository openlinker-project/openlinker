/**
 * Slice b1 of the bench catalog: scenario initial screens, viewer deny card, std flow, scan answers,
 * empty queue kinds, company packing rules effect, release v2. Fixtures: fixtures/bench-b1.mjs.
 */
import { scene, std, toLine, LINES, PHONE_STEPS, receipt, parcelBase, CHN, routeFor } from '../fixtures/bench-b1.mjs';
import { hr } from '../fixtures/mock-data.mjs';

export const ROLES3 = ['packer', 'operator', 'admin'];
const openRow = (text = 'Słuchawki XYZ') => async (p) => {
  await p.locator(`text=${text}`).first().click({ force: true, timeout: 5000 });
  await p.evaluate(() => document.activeElement?.blur()); // the clicked row keeps a focus ring the mock never has
  await p.mouse.move(700, 800); // a leftover hover would show the row menu, which the mock never shows
  await p.waitForTimeout(1500);
};
// .b6-demo-link: the mock's demo-only variant switch under the hold and change cards, not part of the product.
export const entry = (e) => ({ page: 'bench', roles: ROLES3, vps: [1440, 768, 390], themes: ['light', 'dark'], mockCss: '.b6-demo-link{display:none!important}',
  // Staff only: the app's environment badge is a ringed pill and the mock's is plain text, which shifts every staff topbar
  // item by the pill's width. That is shared app chrome, not the bench, so the staff topbar is masked on both sides.
  mask: (role) => (role === 'operator' || role === 'admin' ? ['.b7-topbar', '.shell-topbar'] : []), ...e });

const full = (except = ['e']) => Object.fromEntries(['a', 'b', 'c', 'd', 'e'].filter((k) => !except.includes(k)).map((k) => [k, { v: { a: 2, b: 1, c: 1, d: 1, e: 1 }[k] }]));
const invoice = (o = {}) => receipt({ kind: 'invoice', platformType: 'eparagony', status: 'issued', documentNumber: 'FV/eP/2026/11/118', printable: true, clearanceReference: null, regulatoryStatus: 'accepted', artefacts: null, ...o });
const SC = {
  std: { sc: 'std', fx: (r) => scene(r) },
  ship: { sc: 'ship', fx: (r) => scene(r, { p: { lines: std(full()).map((l) => toLine(l)) }, d: { document: invoice(), documentKind: 'invoice' } }) },
  noint: { sc: 'noint', fx: (r) => scene(r, { p: { lines: std({ c: { v: 1 } }).map((l) => toLine(l)), route: routeFor('none'), channels: [{ connectionId: 'c-allegro', role: 'source', state: 'unsupported', at: '' }] }, d: { document: null, documentKind: null, label: { state: 'none', shipmentId: null, trackingNumber: null } } }) },
  steps: { sc: 'steps', row: 'Słuchawki TWS', fx: (r) => scene(r, { id: '4', p: { orderReference: '123456787', buyerName: 'Marcin Zieliński', dispatchByAt: hr(14, 40), lines: [toLine({ ...LINES.PH, v: 0 }, { packingSteps: PHONE_STEPS }), toLine({ ...LINES.TW, v: 0 }), toLine({ ...LINES.CS, v: 0 })] } }) },
  kit: { sc: 'kit', fx: (r) => scene(r, { wk: { w1: { buyerName: 'Anna Wiśniewska', isGiftOrder: true } }, p: { buyerName: 'Anna Wiśniewska', isGiftOrder: true, buyerNote: 'To prezent dla mamy, proszę nie wkładać paragonu do środka. Dziękuję! Ania', hasBuyerNote: true, packerNotes: [{ id: 'n1', body: 'Stała klientka. Próbka kawy jest już dodana jako gratis.', authorUsername: 'Marta K.', createdAt: hr(13, 58) }],
    lines: [toLine({ ...LINES.HP, qty: 1, v: 1 }, { bundle: { lineId: 'k1', name: 'Zestaw podróżny' } }), toLine({ ...LINES.CS, v: 0 }, { bundle: { lineId: 'k1', name: 'Zestaw podróżny' } }), toLine({ ...LINES.CH, v: 0 }, { bundle: { lineId: 'k1', name: 'Zestaw podróżny' } }), toLine({ ...LINES.TW, v: 0 }), toLine({ id: 'f', name: 'Próbka kawy 50 g', attrs: '', sku: 'KAWA-PROBKA', bin: 'D-01 · P1', qty: 1, v: 0 }, { gift: true })] } }) },
  change: { sc: 'change', fx: (r) => scene(r, { p: { lines: std(full()).map((l) => toLine(l, { binCode: null })), refusal: 'held', holdReason: 'awaiting-amendment', sourceChange: { takeOut: [{ workLineId: 'c', units: 1 }] } } }) },
  hold: { sc: 'hold', fx: (r) => scene(r, { p: { refusal: 'held', holdReason: 'payment-review' } }) },
  docs: { sc: 'docs', fx: (r) => scene(r, { p: { lines: std({ c: { v: 1 } }).map((l) => toLine(l)) }, d: { document: invoice({ status: 'failed', failureMode: 'rejected', documentNumber: null, printable: false }), documentKind: 'invoice', label: { state: 'unavailable', shipmentId: null, trackingNumber: null, failedAt: hr(14, 1), carrierMessage: r === 'packer' ? null : 'Brak miejsca w paczkomacie', carrierMessageRedacted: r === 'packer', parcel: null } } }) },
  offline: { sc: 'offline', fx: (r) => scene(r), steps: async (p) => { await p.context().setOffline(true); await p.waitForTimeout(1500); } },
  lock: { sc: 'lock', fx: (r) => scene(r), clock: true, steps: async (p) => { await p.clock.fastForward(272000); await p.clock.setSystemTime(new Date('2026-12-01T14:02:00+01:00')); await p.waitForTimeout(800); } },
};

// ---- closed box (std, the last scan came in): every line verified, closed, connections answered.
const closedP = (extra = {}) => ({ lines: std(full(['none'])).map((l) => toLine(l)), closedAt: hr(14, 2), packedByUserId: 'u1', packedByName: 'Tomasz N.', channels: [{ connectionId: 'c-allegro', role: 'source', state: 'ok', at: hr(14, 2) }, { connectionId: 'c-shop', role: 'mirror', state: 'ok', at: hr(14, 2) }], ...extra });
const closeMock = async (m) => { await m.waitForTimeout(500); await m.evaluate(() => window.__sim({ close: true })); await m.waitForTimeout(2600); };
const policy = (o = {}) => ({ doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: true, ...o });
const CO = (o) => ({ labelWhen: 'accept', doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', ...o });
// The mock's panel is hidden by the runner; steps that need it show it, click, and hide it again.
const panel = async (m, name) => {
  await m.locator('.mp button[role=radio]').filter({ hasText: name }).first().evaluate((el) => el.click()); // the panel stays hidden: a DOM click needs no layout
  await m.waitForTimeout(400);
};

// ---- scan answers: the scan is typed fast on both sides; the app's writes answer from a small state machine.
const liveScene = (r) => {
  const f = scene(r);
  const lines = f['/bench/work/1/parcel'].lines.map((l) => ({ ...l }));
  const parcel = () => ({ ...f['/bench/work/1/parcel'], lines: lines.map((l) => ({ ...l })) });
  f['GET /bench/work/1/parcel'] = () => parcel();
  f['POST /bench/work/1/verifications'] = (b) => {
    const l = lines.find((x) => x.workLineId === b.workLineId);
    if (l.verifiedQuantity >= l.requiredQuantity) return { outcome: 'refused', reason: 'over-packed', parcel: parcel() };
    l.verifiedQuantity += 1;
    return { outcome: 'verified', reason: null, parcel: parcel() };
  };
  f['GET /bench/scan/classify'] = (_b, u) => ({ kind: u.searchParams.get('code') === '602200000000027' ? 'waybill' : 'unknown' });
  return f;
};
const scanBoth = (codes, gap = 0) => ({
  mock: async (m) => { for (const c of codes) { await m.keyboard.type(c, { delay: 0 }); await m.keyboard.press('Enter'); if (gap) await m.waitForTimeout(gap); } await m.waitForTimeout(900); },
  app: async (p) => { await openRow()(p); for (const c of codes) { await p.keyboard.type(c, { delay: 0 }); await p.keyboard.press('Enter'); if (gap) await p.waitForTimeout(gap); } await p.waitForTimeout(900); },
});
const SCANS = { good: ['5901234567890'], twoFast: ['5901234567890', '5901234567890'], wrong: ['5907700112233'], over: ['5909876543210'], orderNo: ['123456788'], waybill: ['602200000000027'] };

export default [
  ...Object.entries(SC).map(([k, v]) => entry({ id: 'b1-sc-' + k, title: `Scenario ${k}, initial`, mock: { sc: v.sc }, app: { route: '/bench', fakeClock: v.clock, fixtures: v.fx, steps: async (p) => { if (v.row) { await p.getByRole('tab', { name: /Wolne/ }).click(); await p.waitForTimeout(500); } await openRow(v.row)(p); if (v.row) { await p.getByRole('tab', { name: /Moje|Przypisane/ }).click(); await p.waitForTimeout(500); } if (v.steps) await v.steps(p); } } })),
  entry({ id: 'b1-sc-open', title: 'Scenario open, initial', mock: { sc: 'open' }, app: { route: '/bench', fixtures: (r) => scene(r) } }),
  entry({ id: 'b1-sc-empty', title: 'Scenario empty, initial', mock: { sc: 'empty' }, app: { route: '/bench', fixtures: (r) => scene(r, { wk: { empty: true } }) } }),

  // ---- viewer: the mock's "No access" card (the app gives a viewer the read-only preview: a known conflict, see EXCEPTIONS)
  entry({ id: 'b1-viewer', title: 'Viewer sees the deny card', roles: ['viewer'], mock: { sc: 'std' }, app: { route: '/bench', fixtures: (r) => scene(r) } }),
  // ---- empty queue kinds
  ...[['notRouted', 'Nie kierowane tu', 'no-packing-connection'], ['omsOff', 'OMS wyłączony', 'no-oms-connection']].map(([k, lab, reason]) => entry({ id: 'b1-empty-' + k, title: `Empty queue, ${k}`,
    mock: { sc: 'empty', pre: { 'mp:pack-v7:open': true, 'mp:pack-v7:secs': { ext: true } }, steps: async (m) => { await panel(m, new RegExp(lab, 'i')); await m.waitForTimeout(600); } },
    app: { route: '/bench', fixtures: (r) => { const f = scene(r, { wk: { empty: true } }); f['/bench/work'].routing = { ready: false, reason }; return f; } } })),
  // ---- company packing rules: their effect on the bench
  entry({ id: 'b1-co-labelWhen', title: 'Company rule: label is bought at dispatch, not on acceptance', mock: { sc: 'std', co: CO({ labelWhen: 'office' }) },
    app: { route: '/bench', fixtures: (r) => scene(r, { p: { packingPolicy: policy({ labelAtAcceptance: false }) }, d: { label: { state: 'none', shipmentId: null, trackingNumber: null } } }), steps: openRow() } }),
  entry({ id: 'b1-co-shelf', title: 'Company rule: a missing product is reported, not held', mock: { sc: 'std', co: CO({ shelf: 'report' }) },
    app: { route: '/bench', fixtures: (r) => scene(r, { p: { packingPolicy: policy({ shelf: 'report' }) } }), steps: openRow() } }),
  entry({ id: 'b1-co-doneCheck', title: 'Company rule: closed box, done without the print check', mock: { sc: 'std', co: CO({ doneCheck: 'none' }), steps: closeMock },
    app: { route: '/bench', fixtures: (r) => scene(r, { p: closedP({ packingPolicy: policy({ doneCheck: 'none' }) }) }), steps: openRow() } }),
  ...['nextMine', 'nextFree'].map((k) => entry({ id: 'b1-co-afterDone-' + k, title: `Company rule: after done go to ${k}`, mock: { sc: 'std', co: CO({ afterDone: k }), steps: closeMock },
    app: { route: '/bench', fixtures: (r) => scene(r, { p: closedP({ packingPolicy: policy({ afterDone: k }) }) }), steps: openRow() } })),
  // ---- std flow: the closed box
  entry({ id: 'b1-std-closed', title: 'Std: box closed by the last scan', mock: { sc: 'std', steps: closeMock }, app: { route: '/bench', fixtures: (r) => scene(r, { p: closedP() }), steps: openRow() } }),
  // ---- release v2 and the "needs backend" outlines
  entry({ id: 'b1-v2-steps', title: 'Release v2: the phone card has the third (IMEI) step', mock: { sc: 'steps', q: '&rel=v2' },
    app: { route: '/bench', fixtures: (r) => scene(r, { id: '4', p: { orderReference: '123456787', buyerName: 'Marcin Zieliński', dispatchByAt: hr(14, 40), lines: [toLine({ ...LINES.PH, v: 0 }, { packingSteps: [...PHONE_STEPS, { index: 2, text: 'Zeskanuj IMEI z pudełka', tickedAt: null }] }), toLine({ ...LINES.TW, v: 0 }), toLine({ ...LINES.CS, v: 0 })] } }), steps: async (p) => { await p.getByRole('tab', { name: /Wolne/ }).click(); await openRow('Słuchawki TWS')(p); await p.getByRole('tab', { name: /Moje|Przypisane/ }).click(); } } }),
  entry({ id: 'b1-need-std', title: 'Needs-backend outlines on (mock outlines removed: they mark what main cannot serve, they are not product UI)', mock: { sc: 'std', pre: { 'ol.mock7.need': true } }, mockCss: '.b6-demo-link{display:none!important}.b7-root--need :has(> .b7-need){outline:none!important}',
    app: { route: '/bench', fixtures: (r) => scene(r), steps: openRow() } }),
  ...Object.entries(SCANS).map(([k, codes]) => { const sc = scanBoth(codes, k === 'twoFast' ? 120 : 0); return entry({ id: 'b1-scan-' + k, title: `Scan answer: ${k}`, mock: { sc: 'std', steps: sc.mock }, app: { route: '/bench', fixtures: liveScene, steps: sc.app } }); }),
];
