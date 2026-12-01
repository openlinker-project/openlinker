/** Order tab "Wysyłka i dokumenty" (mock `#zamowienie`, app `/orders/:id?tab=shipping`). Slice o. */
import { orderFixtures, simFixtures, ORDER_ID } from '../fixtures/order.mjs';

// packer is not an app state: a packer session is redirected from the whole admin shell to /bench (authenticated-app-layout.tsx, #3096).
const ROLES = ['operator', 'admin', 'viewer'];
// The mock's explanatory demo note (.b7-order__note) exists only in the mockup; removed so layout, not just pixels, matches.
const dropNote = async (m) => {
  await m.addStyleTag({ content: '.b7-order__note{display:none!important}' });
  // The mock offers "send by email" to an operator; the API route is admin-only, so the app (correctly) has no such control for one.
  if (new URL(m.url()).searchParams.get('role') === 'operator') {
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

export default [
  // The mock's order page is a sketch (no sidebar, a trimmed header), so the comparison is the tab's own content:
  // the two cards and the shipping-notice section.
  base({ id: 'order-default', title: 'Order tab, cards (label ready, receipt issued)', clip: CARDS, vps: [1440, 768, 390], themes: ['light', 'dark'] }),
  base({ id: 'order-notice', title: 'Order tab, shipping notice section (before close)', clip: NOTICE, vps: [1440, 768, 390], themes: ['light', 'dark'] }),
  ...stages.map(([k, t]) => base({ id: `order-stage-${k}`, title: `Order tab, label stage: ${t}`, clip: CARDS, mock: { sim: { stage: k }, ...(k === 'outside' ? { steps: hideDetails } : {}) }, fx: fx({ stage: k }) })),
  ...carriers.map(([k, t]) => base({ id: `order-carrier-${k}`, title: `Order tab, carrier outcome: ${t}`, clip: CARDS, mock: { sim: { carrier: k }, ...(k === 'off' ? { steps: hideDetails } : {}) }, fx: fx({ carrier: k }) })),
];
