/**
 * Slice b3: bench "Shipping sim on a closed box" (78) and "Sales document sim" (68).
 * Every state is the std scenario with one Sim lever pulled BEFORE the box is closed, then closed by the mock's own
 * hook (window.__sim({close})). Roles: packer, operator, admin; the two viewer variants are listed separately.
 * The app side serves the same facts through /v1 bench DTOs (fixtures/b3.mjs); a diff caused by a fixture mismatch
 * is a fixture bug, never an app bug.
 */
import { benchFixtures } from '../fixtures/bench.mjs';
import { b3Documents, b3Parcel } from '../fixtures/b3.mjs';
import { b3Fixtures } from '../fixtures/b3-state.mjs';

const ROLES = ['packer', 'operator', 'admin'];
const openApp = async (p) => {
  await p.locator('text=Słuchawki XYZ').first().click({ force: true, timeout: 5000 });
  await p.waitForTimeout(1500);
};
const closeMock = (after) => async (m) => {
  await m.waitForTimeout(500);
  await m.evaluate(() => window.__sim({ close: true }));
  await m.waitForTimeout(900);
  if (after) await m.evaluate((a) => window.__sim(a), after);
  await m.waitForTimeout(600);
};

/** Opens the change-size dialog and drives it the same way on both sides. */
const sizeFlow = (mode) => async (page) => {
  await page.getByText('Zmień rozmiar', { exact: false }).first().click();
  await page.waitForTimeout(500);
  if (mode === 'weight') {
    await page.getByText('Tylko waga', { exact: true }).first().click();
    await page.locator('input').last().fill('1');
  } else {
    await page.getByRole('radio', { name: /^A/ }).first().click();
  }
  await page.getByRole('button', { name: /Anuluj ją i kup nową etykietę/ }).click();
  await page.waitForTimeout(2600);
};
const sizeDialogOpen = async (page) => {
  await page.getByText('Zmień rozmiar', { exact: false }).first().click();
  await page.waitForTimeout(700);
};

const entry = (id, title, o) => ({
  id, page: 'bench', title, roles: o.roles ?? ROLES, vps: o.vps ?? [1440], themes: o.themes ?? ['light'], clip: o.clip, mask: o.mask,
  mock: { hash: '#bench', sc: 'std', sim: o.sim, steps: async (m) => { if (o.viewer) return; await closeMock(o.after)(m); if (o.mockSteps) await o.mockSteps(m); } },
  app: { route: '/bench', fixtures: (role) => b3Fixtures(role, o.sim ?? {}, o.state), steps: async (p) => { if (o.viewer) return; await openApp(p); if (o.appSteps) await o.appSteps(p); } },
});

const out = [];
out.push(entry('b3-base', 'Closed box, default sim (reference for the slice)', {}));
// ---- Shipping sim ---------------------------------------------------------------------------------------------
for (const c of ['reject', 'off', 'shop', 'none']) out.push(entry(`b3-ship-carrier-${c}`, `Closed box, carrier ${c}`, { sim: { carrier: c } }));
for (const k of ['inpost-courier', 'inpost-pop', 'dpd-courier', 'dpd-pickup', 'furgonetka']) out.push(entry(`b3-ship-key-${k}`, `Closed box, ship key ${k}`, { sim: { ship: k } }));
out.push(entry('b3-ship-replace-ok', 'Size change works (size A)', { sim: { replace: 'ok' }, mockSteps: sizeFlow('template'), appSteps: sizeFlow('template'), state: { replace: 'ok' } }));
out.push(entry('b3-ship-replace-sizeUnknown', 'Size change, weight alone not enough', { sim: { replace: 'sizeUnknown' }, mockSteps: sizeFlow('weight'), appSteps: sizeFlow('weight'), state: { replace: 'sizeUnknown' } }));
for (const r of ['voided', 'doubt']) out.push(entry(`b3-ship-replace-${r}`, `Size change outcome ${r}`, { sim: { replace: r }, mockSteps: sizeFlow('template'), appSteps: sizeFlow('template'), state: { replace: r } }));
for (const r of ['handedOver', 'cannotCancel', 'adapterUnresolved', 'recipientUnavailable', 'replaceInProgress', 'parcelCompleted', 'unknown']) out.push(entry(`b3-ship-replace-${r}`, `Size change refused: ${r}`, { sim: { replace: r }, mockSteps: sizeFlow('template'), appSteps: sizeFlow('template'), state: { replace: r } }));
for (const st of ['dispatched', 'inTransit', 'delivered', 'cancelled', 'outside']) out.push(entry(`b3-ship-stage-${st}`, `Shipment stage ${st} (patched after close)`, { after: { stage: st }, state: { stage: st } }));
out.push(entry('b3-ship-print-fail', 'Printer fails', { sim: { print: 'fail' }, mockSteps: async (m) => { await m.getByText('Drukuj', { exact: true }).first().click(); await m.waitForTimeout(800); }, appSteps: async (p) => { await p.getByText('Drukuj', { exact: true }).first().click(); await p.waitForTimeout(800); }, state: { print: 'fail' } }));
// ---- Sales document sim ---------------------------------------------------------------------------------------
for (const p of ['infakt', 'ksef', 'subiektGt', 'subiektNexo']) out.push(entry(`b3-doc-prov-${p}`, `Invoice through ${p}`, { sim: { docProv: p, doc: 'invoice' } }));
for (const d of ['invoice', 'link', 'notPrintable', 'unknown', 'reject', 'blocked', 'unconfirmed', 'batch', 'request', 'none']) out.push(entry(`b3-doc-${d}`, `Document ${d}`, { sim: { doc: d } }));
for (const r of ['print', 'linkWait', 'linkFail', 'noLink']) out.push(entry(`b3-doc-receipt-${r}`, `Receipt ${r}`, { sim: { receipt: r } }));
for (const k of ['waiting', 'rejected']) out.push(entry(`b3-doc-ksef-${k}`, `KSeF ${k}`, { sim: { docProv: 'infakt', doc: 'invoice' }, after: { ksef: k } }));
out.push(entry('b3-doc-wz-notReleased', 'Subiekt GT did not release the goods (WZ)', { sim: { docProv: 'subiektGt', doc: 'invoice' }, after: { wz: 'notReleased' } }));
out.push(entry('b3-doc-mailed-no', 'Document not sent to the buyer', { after: { mailed: false } }));
out.push(entry('b3-doc-viewer-reject', 'Viewer: document rejected', { sim: { doc: 'reject' }, roles: ['viewer'], viewer: true }));
out.push(entry('b3-doc-viewer-ksefRejected', 'Viewer: KSeF rejected', { sim: { docProv: 'infakt', doc: 'invoice' }, after: { ksef: 'rejected' }, roles: ['viewer'], viewer: true }));
export default out;
