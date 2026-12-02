/**
 * Slice pa of the parity catalog: Settings -> Packing rules (#pakowanie) and Automations (#automatyzacje*, #dziennik*).
 * Fixtures: fixtures/pa.mjs. 1440 light only (user decision, 2026-12-01).
 */
import { autoFx, connections, TRIGS, RULES, mockRules } from '../fixtures/pa.mjs';

const PAGE = { vps: [1440], themes: ['light'] };
// The mock's panel is hidden by the runner; scene chips are clicked with a DOM click (needs no layout).
export const chip = async (m, name) => { await m.locator('.mp button[role=radio]').filter({ hasText: new RegExp(`^${name}$`) }).first().evaluate((el) => el.click()); await m.waitForTimeout(500); };
export const toggleLabelReady = async (m) => { await m.locator('.mp').getByText('Krok „Kup etykietę” już działa', { exact: false }).first().evaluate((el) => { (el.closest('label, button') ?? el.parentElement.querySelector('input,button') ?? el).click(); }); await m.waitForTimeout(400); };
// Staff topbar: the app's environment badge differs from the mock's (shared chrome, see EXCEPTIONS-b1.md), so it is masked on both sides.
// .b7-sk / .auto-skel *: skeleton blocks shimmer, so a still frame depends on animation phase (mock-only timing, not layout).
const chromeMask = (role) => [...(role === 'operator' || role === 'admin' || role === 'viewer' ? ['.b7-topbar', '.shell-topbar'] : []), '.b7-sk', '.auto-skel > *'];
// clip: the app wraps every page in the staff shell (sidebar, topbar) that the mock does not draw, so only <main> is compared.
// The panel's controls are only in the DOM while it is open (it is then hidden by the runner's .mp{display:none}).
export const entry = (e) => ({ ...PAGE, clip: 'main:not(:has(main))', css: 'main{padding:0!important;margin:0!important}main:not(:has(main)){width:1180px!important;max-width:1180px!important}.dashboard-glow{display:none!important}.b7-page{flex:none!important;height:auto!important;min-height:0!important}', mask: chromeMask, ...e, mock: { pre: { 'mp:pack-v7:open': true }, ...e.mock } });

// ---- 3. Packing rules
const COMPANY = { labelWhen: 'accept', doneCheck: 'printed', afterDone: 'stay', shelf: 'hold' };
const packFx = (co, scene = 'normal') => () => ({ ...autoFx({ scene }), '/connections': connections({ ...COMPANY, ...co }) });
const PACK_ROLES = ['admin', 'operator', 'viewer'];
const packing = [
  entry({ id: 'pa-pack-default', page: 'packing', title: 'Packing rules, defaults', roles: PACK_ROLES, mock: { hash: '#pakowanie' }, app: { route: '/settings/packing/rules', fixtures: packFx({}) } }),
  entry({ id: 'pa-pack-denied', page: 'packing', title: 'Packing rules, packer: no access', roles: ['packer'], clip: undefined, css: undefined, mock: { hash: '#pakowanie' }, app: { route: '/settings/packing/rules', fixtures: packFx({}) } }),
  ...Object.entries({ labelWhen: { labelWhen: 'office' }, doneCheck: { doneCheck: 'none' }, 'afterDone-nextMine': { afterDone: 'nextMine' }, 'afterDone-nextFree': { afterDone: 'nextFree' }, shelf: { shelf: 'report' } })
    .map(([k, co]) => entry({ id: 'pa-pack-' + k, page: 'packing', title: `Packing rules, ${JSON.stringify(co)}`, roles: PACK_ROLES, mock: { hash: '#pakowanie', co: { ...COMPANY, ...co } }, app: { route: '/settings/packing/rules', fixtures: packFx(co) } })),
  // The "After packing" block under each automations page state.
  ...[['normal', 'z regułami'], ['empty', 'pierwsze wejście'], ['noRuns', 'reguły bez uruchomień'], ['partial', 'część nieczytelna'], ['noRecord', 'dziennik niedostępny'], ['loading', 'wczytywanie'], ['error', 'błąd']]
    .map(([sc, lab]) => entry({ id: 'pa-pack-summary-' + sc, page: 'packing', title: `Packing rules, automations summary: ${sc}`, roles: ['admin'], mock: { hash: '#pakowanie', ...(sc === 'empty' ? { pre: { 'ol.mock7.auto.v2': [] } } : { steps: (m) => chip(m, lab) }) }, app: { route: '/settings/packing/rules', fixtures: packFx({}, sc) } })),
];


// ---- 4. Automations
const SCENES = [['normal', 'z regułami'], ['empty', 'pierwsze wejście'], ['noRuns', 'reguły bez uruchomień'], ['partial', 'część nieczytelna'], ['noRecord', 'dziennik niedostępny'], ['loading', 'wczytywanie'], ['error', 'błąd']];
const STAFF = ['admin', 'operator'];
const autoFxFor = (sc, o = {}) => () => autoFx({ scene: sc, ...o });
const index = [
  ...SCENES.map(([sc, lab]) => entry({ id: 'pa-auto-index-' + sc, page: 'automations', title: `Automations index: ${sc}`, roles: STAFF,
    mock: { hash: '#automatyzacje', steps: sc === 'normal' ? undefined : (m) => chip(m, lab) }, app: { route: '/automations', fixtures: autoFxFor(sc) } })),
  entry({ id: 'pa-auto-index-denied', page: 'automations', title: 'Automations index: no access (packer, viewer)', roles: ['packer', 'viewer'], clip: undefined, css: undefined,
    mock: { hash: '#automatyzacje' }, app: { route: '/automations', fixtures: autoFxFor('normal') } }),
];
const triggerPages = TRIGS.map(([k, slug]) => entry({ id: 'pa-auto-trigger-' + slug, page: 'automations', title: `Trigger page: ${k}`, roles: STAFF,
  mock: { hash: '#automatyzacje-' + slug }, app: { route: '/automations/' + k, fixtures: autoFxFor('normal') } }));
const log = [
  entry({ id: 'pa-log-all', page: 'automations', title: 'Run log: all', roles: STAFF, mock: { hash: '#dziennik' }, app: { route: '/automations/activity', fixtures: autoFxFor('normal') } }),
  ...['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'].map((id) => entry({ id: 'pa-log-rule-' + id, page: 'automations', title: 'Run log of one rule ' + id, roles: ['admin'], mock: { hash: '#dziennik-' + id }, app: { route: '/automations/activity?ruleId=' + id, fixtures: autoFxFor('normal') } })),
  entry({ id: 'pa-log-attention', page: 'automations', title: 'Run log: needs attention', roles: STAFF, mock: { hash: '#dziennik-uwaga' }, app: { route: '/automations/activity?attentionOnly=true', fixtures: autoFxFor('normal') } }),
  ...[['empty', 'pierwsze wejście'], ['loading', 'wczytywanie'], ['error', 'błąd'], ['noRecord', 'dziennik niedostępny'], ['partial', 'część nieczytelna']].map(([sc, lab]) =>
    entry({ id: 'pa-log-scene-' + sc, page: 'automations', title: 'Run log scene ' + sc, roles: STAFF, mock: { hash: '#dziennik', steps: (m) => chip(m, lab) }, app: { route: '/automations/activity', fixtures: autoFxFor(sc) } })),
];


// ---- composer and dry run. The app composer is the shared SidePanel by the user's decision (the mock draws a centred modal),
// so these pairs compare the dialog's CONTENT (clip [role=dialog]); the frame itself is listed in EXCEPTIONS-pa.md.
// The mock's default 'applies from' date is a constant (27 Nov); the app's is today, so date inputs are masked.
const DLG = { clip: '[role=dialog]', css: '.b7-page{flex:none!important}', mask: (role) => ['input[type=date]', ...chromeMask(role)] };
const settle = (p) => p.waitForTimeout(900);
const clickBtn = (name) => async (p) => { await p.getByRole('button', { name, exact: true }).first().click({ force: true }); await settle(p); };
const newRule = clickBtn('Nowa reguła');
const editRule = (name) => async (p) => { await p.getByText(name, { exact: true }).first().click({ force: true }); await settle(p); };
const chain = (...fs) => async (p, r) => { for (const f of fs) await f(p, r); };
// A select inside the dialog whose options contain `text`: pick that option (both sides use native selects).
const pickOpt = (text, nth = 0) => async (p) => { await p.locator('[role=dialog] select').filter({ has: p.locator(`option:has-text("${text}")`) }).nth(nth).selectOption({ label: await p.locator(`[role=dialog] option:has-text("${text}")`).first().innerText() }); await settle(p); };
const scrollDialog = async (p) => { await p.evaluate(() => { for (const e of document.querySelectorAll('[role=dialog] *')) if (e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; }); await p.waitForTimeout(500); };
const runTest = chain(async (p) => { await p.getByRole('button', { name: 'Uruchom test' }).first().click({ force: true }); await p.waitForTimeout(2200); }, scrollDialog);
const compose = (id, title, o) => entry({ id, page: 'automations', title, roles: ['admin'], ...DLG, ...o });
const composerNew = TRIGS.map(([k, slug]) => compose('pa-cmp-new-' + slug, 'Composer, new rule on ' + k,
  { mock: { hash: '#automatyzacje-' + slug, steps: newRule }, app: { route: '/automations/' + k, fixtures: autoFxFor('normal'), steps: newRule } }));
const EDITABLE = RULES.filter((r) => r.id !== 'r6');
const composerEdit = EDITABLE.map((r) => compose('pa-cmp-edit-' + r.id, 'Composer, edit ' + r.id, { mock: { hash: '#automatyzacje', steps: editRule(r.name) }, app: { route: '/automations', fixtures: autoFxFor('normal'), steps: editRule(r.name) } }));
const dryRuns = EDITABLE.filter((r) => r.conds.length > 0 || r.steps.some((x) => ['dispatch-shipment', 'issue-sales-document'].includes(x.a))).map((r) => compose('pa-dry-' + r.id, 'Dry run of ' + r.id, { mock: { hash: '#automatyzacje', steps: chain(editRule(r.name), runTest) }, app: { route: '/automations', fixtures: autoFxFor('normal'), steps: chain(editRule(r.name), runTest) } }));
const STEPS = [['issue-sales-document', 'Wystaw fakturę lub paragon', 'zdjecie-wstrzymania', 'order.hold.released'], ['dispatch-shipment', 'Kup etykietę nadawczą', 'zdjecie-wstrzymania', 'order.hold.released', 'Wygeneruj etykietę nadawczą'], ['relay-status-to-source', 'Powiadom marketplace', 'zdjecie-wstrzymania', 'order.hold.released', 'Powiadom kanał sprzedaży'], ['place-hold', 'Wstrzymaj zamówienie', 'nowe-zamowienie', 'order.received'], ['release-hold', 'Zdejmij wstrzymanie', 'utknelo', 'order.on_hold_for']];
const stepKinds = STEPS.map(([a, label, slug, trig, appLabel = label]) => compose('pa-cmp-step-' + a, 'Composer, step kind ' + a, { mock: { hash: '#automatyzacje-' + slug, steps: chain(newRule, pickOpt(label)) }, app: { route: '/automations/' + trig, fixtures: autoFxFor('normal'), steps: chain(newRule, pickOpt(appLabel)) } }));
const FIELDS = [['sourceConnection', 'Zamówienie pochodzi z'], ['orderCountry', 'Kraj dostawy to'], ['orderTotalGross', 'Wartość zamówienia (brutto)'], ['holdReason', 'Powód wstrzymania to']];
const addCond = clickBtn('Dodaj warunek');
const condFields = FIELDS.map(([f, label]) => compose('pa-cmp-cond-' + f, 'Composer, condition field ' + f, { mock: { hash: '#automatyzacje-wstrzymanie', steps: chain(newRule, addCond, pickOpt(label)) }, app: { route: '/automations/order.hold.placed', fixtures: autoFxFor('normal'), steps: chain(newRule, addCond, pickOpt(label)) } }));
const ack = async (p) => { await p.getByLabel('Włącz po zapisaniu').check({ force: true }); await settle(p); };
const moneyAck = [compose('pa-cmp-money-ack', 'Composer, money step switched on shows the acknowledgement', { mock: { hash: '#automatyzacje-zdjecie-wstrzymania', steps: chain(newRule, pickOpt('Kup etykietę nadawczą'), ack) }, app: { route: '/automations/order.hold.released', fixtures: autoFxFor('normal'), steps: chain(newRule, pickOpt('Wygeneruj etykietę nadawczą'), ack) } }),
  compose('pa-cmp-label-ready', 'Composer, label step works (future build)', { mock: { hash: '#automatyzacje-zdjecie-wstrzymania', steps: async (m) => { await toggleLabelReady(m); await newRule(m); await pickOpt('Kup etykietę nadawczą')(m); }, pre: { 'mp:pack-v7:open': true } }, app: { route: '/automations/order.hold.released', fixtures: autoFxFor('normal', { labelReady: true }), steps: chain(newRule, pickOpt('Wygeneruj etykietę nadawczą')) } })];
const DRY_PICK = [['123456776', 1], ['123456775', 2], ['123456702', 3]].map(([id, i]) => compose('pa-dry-r5-order-' + id, 'Dry run of r5 on order ' + id, { mock: { hash: '#automatyzacje', steps: chain(editRule(RULES.find((r) => r.id === 'r5').name), async (p) => { await p.locator('[role=dialog] select').filter({ has: p.locator('option:has-text("123456")') }).first().selectOption({ index: i }); }, runTest) }, app: { route: '/automations', fixtures: autoFxFor('normal'), steps: chain(editRule(RULES.find((r) => r.id === 'r5').name), async (p) => { await p.locator('[role=dialog] select').filter({ has: p.locator('option:has-text("123456")') }).first().selectOption({ index: i }); }, runTest) } }));
// Outcome filters of the run log.
const outFilter = (label) => async (p) => { await p.getByRole(p.url().includes('127.0.0.1:5505') ? 'button' : 'radio', { name: label, exact: true }).first().click({ force: true }); await p.waitForTimeout(900); };
const mockOut = (label) => async (m) => { await m.getByRole('button', { name: label, exact: true }).first().click({ force: true }); await m.waitForTimeout(700); };
const appOut = (label) => async (p) => { await p.getByText(label, { exact: true }).first().click({ force: true }); await p.waitForTimeout(900); };
const outcomes = [['Gotowe', 'done'], ['Nieudane', 'failed'], ['Nic do zrobienia', 'nothing-to-do'], ['Zablokowane', 'blocked']].map(([label, o]) => entry({ id: 'pa-log-outcome-' + o, page: 'automations', title: 'Run log filtered to ' + o, roles: STAFF, mock: { hash: '#dziennik', steps: mockOut(label) }, app: { route: '/automations/activity?outcome=' + o, fixtures: autoFxFor('normal') } }));

// ---- rule history, confirms, and the pages the lower roles cannot reach
const menuItem = (label) => async (p) => { await p.getByRole('button', { name: 'Więcej akcji' }).first().click({ force: true }); await p.waitForTimeout(400); await p.getByRole('menuitem', { name: label, exact: true }).first().click({ force: true }); await p.waitForTimeout(900); };
const CNF = { clip: '[role=alertdialog], [role=dialog]', css: '', mask: chromeMask };
const R1 = RULES[0];
const r1Off = RULES.map((r) => (r.id === 'r1' ? { ...r, on: false } : r));
const switchOn = async (p) => { await p.getByRole('switch', { name: 'Włącz: ' + R1.name, exact: true }).first().click({ force: true }); await p.waitForTimeout(900); };
const handledWith = (name) => async (p) => { await p.getByRole('button', { name, exact: true }).first().click({ force: true }); await p.waitForTimeout(900); };
const extra = [
  entry({ id: 'pa-history-open', page: 'automations', title: 'Rule history expanded in its group', roles: STAFF, mock: { hash: '#automatyzacje-spakowane', steps: menuItem('Pokaż historię') }, app: { route: '/automations/order.packed', fixtures: autoFxFor('normal'), steps: menuItem('Pokaż historię') } }),
  entry({ id: 'pa-confirm-delete', page: 'automations', title: 'Delete rule confirmation', roles: ['admin'], ...CNF, mock: { hash: '#automatyzacje-spakowane', steps: menuItem('Usuń') }, app: { route: '/automations/order.packed', fixtures: autoFxFor('normal'), steps: menuItem('Usuń') } }),
  entry({ id: 'pa-confirm-money', page: 'automations', title: 'Switching on a money rule asks first', roles: ['admin'], ...CNF, mock: { hash: '#automatyzacje-spakowane', pre: { 'ol.mock7.auto.v2': mockRules(r1Off) }, steps: switchOn }, app: { route: '/automations/order.packed', fixtures: autoFxFor('normal', { rules: r1Off }), steps: switchOn } }),
  entry({ id: 'pa-confirm-handled', page: 'automations', title: 'Mark a stuck run as handled confirmation', roles: ['admin'], ...CNF, mock: { hash: '#dziennik', steps: handledWith('Obsłużono samodzielnie') }, app: { route: '/automations/activity', fixtures: autoFxFor('normal'), steps: handledWith('Oznacz jako obsłużone') } }),
  ...['viewer'].flatMap((role) => [['pa-auto-trigger-denied', 'spakowane', '/automations/order.packed'], ['pa-log-denied', null, '/automations/activity']].map(([id, slug, route]) => entry({ id, page: 'automations', title: `${role}: ${route} has no access`, roles: [role], clip: undefined, css: undefined, mock: { hash: slug ? '#automatyzacje-' + slug : '#dziennik' }, app: { route, fixtures: autoFxFor('normal') } }))),
];

export default [...extra, ...packing, ...index, ...triggerPages, ...log, ...outcomes, ...composerNew, ...composerEdit, ...stepKinds, ...condFields, ...moneyAck, ...dryRuns, ...DRY_PICK];
