/** Order tab "Wysyłka i dokumenty" (mock `#zamowienie`, app `/orders/:id?tab=shipping`). Slice o. */
import { orderFixtures, simFixtures, docFixtures, noticeFixtures, ORDER_ID } from '../fixtures/order.mjs';

// packer is not an app state: a packer session is redirected from the whole admin shell to /bench (authenticated-app-layout.tsx, #3096).
const ROLES = ['operator', 'admin', 'viewer'];
// The mock's explanatory demo note (.b7-order__note) exists only in the mockup; removed so layout, not just pixels, matches.
const dropNote = async (m) => {
  await m.addStyleTag({ content: '.b7-order__note{display:none!important}' });
  // The mock offers "send by email" to an operator; the receipt's send route is admin-only, so the app (correctly) has no such control for one. (An invoice's send control is not admin-gated in the app, so it stays.)
  if (new URL(m.url()).searchParams.get('role') === 'operator' && (await m.evaluate(() => document.querySelector('.b7-order__cols').textContent.includes('Paragon')))) {
    await m.evaluate(() => { for (const b of document.querySelectorAll('.b7-order__cols button')) if (/^Wyślij (ponownie|e-mailem)$/.test(b.textContent.trim())) b.style.display = 'none'; });
  }
};
const CARDS = { mock: '.b7-order__cols', app: '.order-ship-docs' };
const NOTICE = { mock: '.b7-order > section:last-child', app: '.shipping-notice' };
// The app has a 252 px sidebar the mock lacks, so its content column is wider; pin the compared block to the mock's page width.
const pinWidth = async (p) => { await p.addStyleTag({ content: '.order-ship-docs,.shipping-notice{max-width:1056px!important;box-sizing:border-box}' }); };
// With no shipment the app has no carrier data to show in "Szczegóły od <carrier>", so it draws no such section; the mock draws an
// empty-ish one for these states. Mock-only element, hidden (display:none, so the layout does not keep its space).
const hideDetails = async (m) => { await dropNote(m); await m.addStyleTag({ content: '.b7-order__cols section:first-child .b7-pdetails{display:none!important}' }); };
const base = (o) => {
  const { mock, fx, app, ...rest } = o;
  return {
    page: 'order', roles: ROLES, vps: [1440], themes: ['light'], ...rest,
    mock: { hash: '#zamowienie', sc: 'std', steps: dropNote, ...(mock ?? {}) },
    app: { route: `/orders/${ORDER_ID}?tab=shipping`, steps: pinWidth, fixtures: (role) => orderFixtures({ role, ...(fx ?? {}) }), ...(app ?? {}) },
  };
};

const fx = (sim) => ({ ...simFixtures(sim) });
const stages = [['dispatched', 'Label sent'], ['inTransit', 'In transit'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['outside', 'Sent outside OL']];
const carriers = [['reject', 'Carrier rejected'], ['off', 'Carrier off'], ['shop', 'Shop ships'], ['none', 'No carrier']];

const settle = async (m) => { await m.waitForTimeout(8000); await dropNote(m); };

export default [
  // The mock's order page is a sketch (no sidebar, a trimmed header), so the comparison is the tab's own content:
  // the two cards and the shipping-notice section.
  base({ id: 'order-default', title: 'Order tab, cards (label ready, receipt issued)', clip: CARDS, vps: [1440, 768, 390], themes: ['light', 'dark'] }),
  base({ id: 'order-notice', title: 'Order tab, shipping notice section (before close)', clip: NOTICE, vps: [1440, 768, 390], themes: ['light', 'dark'] }),
  ...stages.map(([k, t]) => base({ id: `order-stage-${k}`, title: `Order tab, label stage: ${t}`, clip: CARDS, mock: { sim: { stage: k }, ...(k === 'outside' ? { steps: hideDetails } : {}) }, fx: fx({ stage: k }) })),
  ...carriers.map(([k, t]) => base({ id: `order-carrier-${k}`, title: `Order tab, carrier outcome: ${t}`, clip: CARDS, mock: { sim: { carrier: k }, ...(k === 'off' ? { steps: hideDetails } : {}) }, fx: fx({ carrier: k }) })),
  ...docStates(),
];

// A document state settles a few seconds after the mock re-simulates it; shoot the settled one.
function docStates() {
  const out = [];
  const add = (id, title, sim, fxArgs, extra = {}) => out.push(base({ id, title: `Order tab, ${title}`, clip: CARDS, mock: { sim, steps: settle, ...(extra.mock ?? {}) }, fx: docFixtures(fxArgs), ...(extra.rest ?? {}) }));
  for (const k of ['invoice', 'link', 'notPrintable', 'reject', 'blocked', 'unconfirmed', 'none', 'batch', 'request', 'unknown']) {
    // The mock draws link-only and not-printable as the plain issued invoice (its docStage folds them into "issued"); the app reads
    // the provider's printability from the invoice, and an issued, printable invoice is that same card.
    add(`order-doc-${k}`, `document kind: ${k}`, { doc: k }, { doc: k === 'link' || k === 'notPrintable' ? 'invoice' : k });
  }
  for (const p of ['eparagony', 'infakt', 'ksef', 'subiektGt', 'subiektNexo']) add(`order-prov-${p}`, `document provider: ${p}`, { doc: 'invoice', docProv: p }, { doc: 'invoice', docProv: p });
  for (const k of ['waiting', 'rejected']) add(`order-ksef-${k}`, `KSeF ${k}`, { doc: 'invoice', ksef: k }, { doc: 'invoice', ksef: k });
  for (const w of ['released', 'notReleased']) add(`order-wz-${w}`, `WZ ${w}`, { doc: 'invoice', docProv: 'subiektGt', wz: w }, { doc: 'invoice', docProv: 'subiektGt', wz: w });
  add('order-mailed-no', 'receipt not mailed', { mailed: false }, { doc: 'receipt', mailed: false });
  for (const k of ['print', 'linkWait', 'linkFail', 'noLink']) add(`order-receipt-${k}`, `receipt handover ${k} (bench-only lever, order tab unchanged)`, { receipt: k }, { doc: 'receipt' });
  // Notice outcomes only exist after the box is closed; the mock reports them per connection (sim.channel).
  const closeBox = async (m) => { await m.evaluate(() => window.__sim({ close: true })); await m.waitForTimeout(2500); await dropNote(m); };
  for (const k of ['ok', 'reject', 'reauth', 'unsupported']) out.push(base({ id: `order-channel-${k}`, title: `Order tab, shipping notice after close, channel ${k}`, clip: NOTICE, mock: { sim: { channel: k }, steps: closeBox }, fx: noticeFixtures({ channel: k }) }));
  out.push(base({ id: 'order-mirror-off', title: 'Order tab, shipping notice, no shop copy', clip: NOTICE, mock: { sim: { mirror: false }, steps: settle }, fx: { orderOver: { syncStatus: [] } } }));
  return out;
}
