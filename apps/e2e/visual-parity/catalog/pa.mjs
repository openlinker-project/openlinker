/**
 * Slice pa of the parity catalog: Settings -> Packing rules (#pakowanie) and Automations (#automatyzacje*, #dziennik*).
 * Fixtures: fixtures/pa.mjs. 1440 light only (user decision, 2026-12-01).
 */
import { autoFx, connections, TRIGS } from '../fixtures/pa.mjs';

const PAGE = { vps: [1440], themes: ['light'] };
// The mock's panel is hidden by the runner; scene chips are clicked with a DOM click (needs no layout).
export const chip = async (m, name) => { await m.locator('.mp button[role=radio]').filter({ hasText: new RegExp(`^${name}$`) }).first().evaluate((el) => el.click()); await m.waitForTimeout(500); };
export const toggleLabelReady = async (m) => { await m.locator('.mp button[role=switch]').first().evaluate((el) => el.click()); await m.waitForTimeout(400); };
// Staff topbar: the app's environment badge differs from the mock's (shared chrome, see EXCEPTIONS-b1.md), so it is masked on both sides.
const chromeMask = (role) => (role === 'operator' || role === 'admin' || role === 'viewer' ? ['.b7-topbar', '.shell-topbar'] : []);
// clip: the app wraps every page in the staff shell (sidebar, topbar) that the mock does not draw, so only <main> is compared.
// The panel's controls are only in the DOM while it is open (it is then hidden by the runner's .mp{display:none}).
export const entry = (e) => ({ ...PAGE, clip: 'main:not(:has(main))', css: 'main{padding:0!important;margin:0!important}main:not(:has(main)){width:1180px!important;max-width:1180px!important}.dashboard-glow{display:none!important}.b7-page{flex:none!important;height:auto!important;min-height:0!important}', mask: chromeMask, ...e, mock: { pre: { 'mp:pack-v7:open': true }, ...e.mock } });

// ---- 3. Packing rules
const COMPANY = { labelWhen: 'accept', doneCheck: 'printed', afterDone: 'stay', shelf: 'hold' };
const packFx = (co, scene = 'normal') => () => ({ ...autoFx({ scene }), '/connections': connections({ ...COMPANY, ...co }) });
const PACK_ROLES = ['admin', 'operator', 'viewer'];
const packing = [
  entry({ id: 'pa-pack-default', page: 'packing', title: 'Packing rules, defaults', roles: [...PACK_ROLES, 'packer'], mock: { hash: '#pakowanie' }, app: { route: '/settings/packing/rules', fixtures: packFx({}) } }),
  ...Object.entries({ labelWhen: { labelWhen: 'office' }, doneCheck: { doneCheck: 'none' }, 'afterDone-nextMine': { afterDone: 'nextMine' }, 'afterDone-nextFree': { afterDone: 'nextFree' }, shelf: { shelf: 'report' } })
    .map(([k, co]) => entry({ id: 'pa-pack-' + k, page: 'packing', title: `Packing rules, ${JSON.stringify(co)}`, roles: PACK_ROLES, mock: { hash: '#pakowanie', co: { ...COMPANY, ...co } }, app: { route: '/settings/packing/rules', fixtures: packFx(co) } })),
  // The "After packing" block under each automations page state.
  ...[['normal', 'z regułami'], ['empty', 'pierwsze wejście'], ['noRuns', 'reguły bez uruchomień'], ['partial', 'część nieczytelna'], ['noRecord', 'dziennik niedostępny'], ['loading', 'wczytywanie'], ['error', 'błąd']]
    .map(([sc, lab]) => entry({ id: 'pa-pack-summary-' + sc, page: 'packing', title: `Packing rules, automations summary: ${sc}`, roles: ['admin'], mock: { hash: '#pakowanie', steps: (m) => chip(m, lab) }, app: { route: '/settings/packing/rules', fixtures: packFx({}, sc) } })),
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

export default [...packing, ...index, ...triggerPages, ...log];
