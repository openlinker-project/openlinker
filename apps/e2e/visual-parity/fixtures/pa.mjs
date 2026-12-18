/**
 * Slice pa fixtures: Settings -> Packing rules and Automations (index, trigger page, composer, dry run, run log).
 * Data is copied from the mock (station7.tsx: TRIGS, ACTS, SAMPLE_RULES, SAMPLE_RUNS, DRY_ORDERS) and projected onto
 * the real /v1 DTOs (apps/web/src/features/automation/api/automation.schema.ts). Times derive from NOW (14:02 on 1 Dec 2026).
 */
import { hr, NOW } from './mock-data.mjs';
const ago = (min) => new Date(NOW.getTime() - min * 60000).toISOString(); // the mock prints relative times ("3 min temu"), so firedAt is derived from them

export const HANG = { __hang: true };
export const FAIL = (status = 500) => ({ __status: status });

// Mock TRIGS (k, slug, clock, legal, hold, soon). `emitted` false is the mock's "soon" flag.
export const TRIGS = [
  ['order.received', 'nowe-zamowienie', false, ['send-email', 'place-hold'], false, false],
  ['order.hold.placed', 'wstrzymanie', false, ['send-email'], true, false],
  ['order.hold.released', 'zdjecie-wstrzymania', false, ['issue-sales-document', 'dispatch-shipment', 'relay-status-to-source', 'send-email'], true, false],
  ['order.on_hold_for', 'utknelo', true, ['send-email', 'release-hold'], true, false],
  ['order.dispatch_deadline_near', 'termin-nadania', true, ['dispatch-shipment', 'send-email'], false, false],
  ['order.packed', 'spakowane', false, ['issue-sales-document', 'dispatch-shipment', 'relay-status-to-source', 'send-email'], false, false],
  ['order.shipped', 'wyslane', false, ['send-email'], false, false],
  ['order.document_issued', 'dokument', false, ['send-email'], false, false],
  ['return.received', 'zwrot', false, ['send-email'], false, false],
  ['return.disposed', 'zwrot-obsluzony', false, ['relay-status-to-source', 'send-email'], false, true],
  ['inventory.reservation_shortfall', 'brak-na-stanie', false, ['send-email', 'place-hold'], true, true],
];
export const SLUGS = Object.fromEntries(TRIGS.map((t) => [t[0], t[1]]));
export const TRIG_BY_SLUG = Object.fromEntries(TRIGS.map((t) => [t[1], t[0]]));

const WHY = {
  'issue-sales-document': 'Ten krok jeszcze nie działa. Dokument wystawia się dziś sam, według ustawień dokumentów sprzedaży.',
  'dispatch-shipment': 'Ten krok jeszcze nie działa. Etykietę kupuje dziś ustawienie „Kupuj od razu po przyjęciu zamówienia” albo ręcznie.',
  'place-hold': 'Ten krok jeszcze nie działa. Wstrzymać zamówienie może dziś administrator, ręcznie w szczegółach zamówienia.',
  'release-hold': 'Ten krok jeszcze nie działa. Wstrzymanie zdejmuje się dziś ręcznie w zamówieniu.',
};
const ACTIONS = ['issue-sales-document', 'dispatch-shipment', 'relay-status-to-source', 'send-email', 'place-hold', 'release-hold'];
export const HOLD_REASONS = ['payment-review', 'fraud-review', 'operator', 'stock-shortfall', 'address-invalid', 'awaiting-amendment', 'awaiting-customer-confirmation', 'external'];

const availability = (labelReady) => ACTIONS.map((action) => {
  const ready = action === 'relay-status-to-source' || action === 'send-email' || (action === 'dispatch-shipment' && labelReady);
  return { action, availability: ready ? 'available' : 'unavailable', reason: ready ? null : WHY[action] };
});

export const vocabulary = (labelReady = false) => ({
  triggers: TRIGS.map(([value, , clock, legalActions, hold, soon]) => ({ value, firingMode: clock ? 'deadline-sweep' : 'edge', configKey: clock ? 'hours' : null, legalActions, legalConditionFields: ['sourceConnection', 'orderCountry', 'orderTotalGross', ...(hold ? ['holdReason'] : [])], emitted: !soon })),
  actions: availability(labelReady).map((a) => ({ ...a, irreversible: a.action === 'issue-sales-document' || a.action === 'dispatch-shipment' })),
  conditionFields: ['sourceConnection', 'orderCountry', 'orderTotalGross', 'holdReason'],
  amountOps: ['gte', 'lt'],
  holdReasons: HOLD_REASONS,
  stepBounds: { min: 1, max: 3 },
  runOutcomes: ['done', 'failed', 'nothing-to-do', 'blocked'],
  stepStatuses: ['done', 'nothing-to-do', 'failed', 'skipped'],
  nonFiringReasons: ['trigger-mismatch', 'unknown-trigger', 'rule-inactive', 'not-yet-effective', 'no-longer-effective', 'fact-precedes-rule', 'fact-time-unknown', 'illegal-trigger-action-pair', 'no-actions', 'trigger-config-invalid', 'condition-not-met', 'condition-fact-unknown', 'condition-currency-mismatch'],
  conditionOutcomes: ['true', 'false', 'unknown', 'currency-mismatch'],
  stepReasonCodes: [],
});

export const CONN_IDS = { 'Sklep główny': 'c-allegro', 'erli-outlet': 'c-erli', 'sklep.pl': 'c-ps', 'woo-outlet': 'c-woo', 'InPost ShipX': 'c-inpost' };
const conn = (id, name, platformType, extra = {}) => ({ id, name, platformType, status: 'active', config: {}, credentialsBacked: true, enabledCapabilities: [], createdAt: hr(9, 0), updatedAt: hr(9, 0), ...extra });

/** Company packing rules (mock `Company`) as the OMS connection's config. */
export const omsConfig = (co = {}) => {
  const c = { labelWhen: 'accept', doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', ...co };
  return {
    packPolicy: { doneCheck: c.doneCheck, afterDone: c.afterDone, shelf: c.shelf },
    autoDispatch: { enabled: c.labelWhen === 'accept', parcelTemplate: 'medium', defaultWeightGrams: 1000, lengthMm: 300, widthMm: 200, heightMm: 100 },
  };
};
export const connections = (co = {}) => [
  conn('c-oms', 'OpenLinker OMS · Magazyn główny', 'openlinker', { config: omsConfig(co), createdAt: hr(8, 0) }),
  conn('c-oms2', 'OpenLinker OMS · Kraków', 'openlinker', { config: omsConfig(co), createdAt: hr(8, 30) }),
  conn('c-allegro', 'Sklep główny', 'allegro'), conn('c-erli', 'erli-outlet', 'erli'), conn('c-ps', 'sklep.pl', 'prestashop'), conn('c-woo', 'woo-outlet', 'woocommerce'),
  conn('c-inpost', 'InPost ShipX', 'inpost', { enabledCapabilities: ['ShippingProviderManager'] }),
];

// ---- rules (mock SAMPLE_RULES)
const E = (a, extra = {}) => ({ action: a, ...extra });
const cond = (c) => (c.f === 'sourceConnection' ? { field: 'sourceConnection', value: CONN_IDS[c.v] ?? c.v } : c.f === 'orderTotalGross' ? { field: 'orderTotalGross', op: c.op, amount: c.v, currency: c.cur } : { field: c.f, value: c.v });
const act = (s) => {
  if (s.a === 'dispatch-shipment') return E(s.a, { carrierId: CONN_IDS[s.carrier] ?? s.carrier, cashOnDelivery: false });
  if (s.a === 'send-email') return E(s.a, { recipient: s.to === 'buyer' ? { kind: 'buyer' } : { kind: 'address', address: s.email }, subject: s.subject, body: s.body, ...(s.tpl ? { buyerEmailTemplate: s.tpl } : {}) });
  if (s.a === 'place-hold') return E(s.a, { reason: s.reason, note: s.note });
  return E(s.a);
};
const iso = (d, h = 9, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`).toISOString();
export const RULES = [
  { id: 'r1', name: 'Spakowane: etykieta i marketplace', trig: 'order.packed', conds: [{ f: 'sourceConnection', v: 'Sklep główny' }], steps: [{ a: 'dispatch-shipment', carrier: 'InPost ShipX' }, { a: 'relay-status-to-source' }], on: true, from: '2026-11-03', ack: '2026-11-03T09:12', last: ['failed', hr(14, 41)] },
  { id: 'r2', name: 'Wysłane: e-mail z numerem przesyłki', trig: 'order.shipped', conds: [], steps: [{ a: 'send-email', to: 'buyer', subject: 'Twoja paczka jest w drodze', body: 'Dzień dobry {buyer.name}, zamówienie {order.reference} jest w drodze. Numer przesyłki: {shipment.tracking}.' }], on: true, from: '2026-10-12', last: ['failed', hr(13, 58)] },
  { id: 'r3', name: 'Utknęło 48 h: e-mail do zespołu', trig: 'order.on_hold_for', hours: 48, conds: [{ f: 'holdReason', v: 'payment-review' }], steps: [{ a: 'send-email', to: 'fixed', email: 'kontakt@sklep.pl', subject: 'Zamówienie {order.reference} czeka od 2 dni', body: 'Powód: {hold.reason}.' }], on: true, from: '2026-10-20' },
  { id: 'r4', name: 'Termin nadania za 4 h', trig: 'order.dispatch_deadline_near', hours: 4, conds: [{ f: 'sourceConnection', v: 'Sklep główny' }], steps: [{ a: 'send-email', to: 'fixed', email: 'magazyn@sklep.pl', subject: 'Zostały 4 godziny', body: 'Zamówienie {order.reference} musi wyjść do {order.dispatchBy}.' }], on: false, from: '2026-11-10' },
  { id: 'r6', name: 'Buyer email: order confirmed', trig: 'order.received', conds: [], steps: [{ a: 'send-email', to: 'buyer', subject: 'Dziękujemy za zamówienie {order.reference}', body: 'Szablon z ustawień e-maili do kupujących.', tpl: 'order.received' }], on: false, from: '2026-09-01' },
  { id: 'r7', name: 'Zwrot dotarł: e-mail do kupującego', trig: 'return.received', conds: [], steps: [{ a: 'send-email', to: 'buyer', subject: 'Twój zwrot dotarł', body: 'Dzień dobry {buyer.name}, zwrot do zamówienia {order.reference} dotarł do magazynu.' }], on: true, from: '2026-11-01', last: ['failed', iso('2026-11-30', 15, 0)] },
  { id: 'r5', name: 'Duże zamówienie: wstrzymaj do sprawdzenia', trig: 'order.received', conds: [{ f: 'orderTotalGross', op: 'gte', v: '2000', cur: 'PLN' }], steps: [{ a: 'place-hold', reason: 'operator', note: 'Sprawdź płatność przed wysyłką' }], on: false, from: '2026-11-15' },
];
export const OUT = { ok: 'done', failed: 'failed', noop: 'nothing-to-do', blocked: 'blocked' };
export const toRule = (r, labelReady = false) => {
  const av = availability(labelReady);
  const money = r.steps.some((s) => s.a === 'issue-sales-document' || s.a === 'dispatch-shipment');
  return {
    id: r.id, name: r.name, trigger: r.trig, triggerConfig: r.hours ? { hours: r.hours } : {}, conditions: r.conds.map(cond), actions: r.steps.map(act), definitionHash: 'h-' + r.id,
    isActive: r.on, effectiveFrom: iso(r.from), effectiveTo: r.to ? iso(r.to) : null, hasIrreversibleAction: money,
    actionAvailability: r.steps.map((s) => av.find((a) => a.action === s.a)), moneyAckByUserId: r.ack ? 'u1' : null, moneyAckAt: r.ack ? iso(r.ack.slice(0, 10), 9, 12) : null,
    createdAt: iso(r.from), updatedAt: iso(r.from), lastRun: r.last ? { outcome: OUT[r.last[0]], firedAt: r.last[1] } : null,
  };
};

// ---- runs (mock SAMPLE_RUNS)
const STEP = { ok: 'done', failed: 'failed', noop: 'nothing-to-do', skipped: 'skipped' };
export const RUNS = [
  { id: 'u1', at: ago(3), rule: 'r1', trig: 'order.packed', subject: '123456789', o: 'failed', attention: true, steps: [['dispatch-shipment', 'failed', 'Ten krok jeszcze nie działa.'], ['relay-status-to-source', 'skipped', 'Nie uruchomiono, bo poprzedni krok się nie udał.']] },
  { id: 'u2', at: ago(46), rule: 'r2', trig: 'order.shipped', subject: '123456770', o: 'failed', attention: true, steps: [['send-email', 'failed', 'Kupujący nie ma adresu e-mail w tym zamówieniu.']] },
  { id: 'u4', at: ago(120), rule: 'r1', trig: 'order.packed', subject: '123456768', o: 'blocked', blockedBy: [['r1', 'Spakowane: etykieta i marketplace'], ['rx', 'Allegro: etykieta przy spakowaniu (usunięta)']], steps: [] },
  { id: 'u5', at: ago(180), rule: 'r2', trig: 'order.shipped', subject: '123456741', o: 'ok', isRetry: true, steps: [['send-email', 'ok']] },
  { id: 'u6', at: ago(1440), rule: 'r2', trig: 'order.shipped', subject: '123456722', o: 'failed', attention: true, isRetry: true, noRetry: 'retry-exhausted', steps: [['send-email', 'failed', 'Serwer poczty odrzucił wiadomość (550).']] },
  { id: 'u9', at: ago(1500), rule: 'r7', trig: 'return.received', subject: 'ZW/2026/11/042', kind: 'return', o: 'failed', attention: true, noRetry: 'subject-unsupported', steps: [['send-email', 'failed', 'Zwrot nie ma adresu e-mail kupującego.']] },
  { id: 'u7', at: ago(1550), rule: 'r1', trig: 'order.packed', subject: '123456719', o: 'failed', handled: true, steps: [['dispatch-shipment', 'failed', 'Ten krok jeszcze nie działa.'], ['relay-status-to-source', 'skipped', 'Nie uruchomiono, bo poprzedni krok się nie udał.']] },
];
export const toRun = (x, rules = RULES) => ({
  id: x.id, ruleId: x.rule, ruleName: x.rule && rules.find((r) => r.id === x.rule)?.name === 'Buyer email: order confirmed' ? x.rule : (rules.find((r) => r.id === x.rule)?.name ?? x.rule), trigger: x.trig,
  subjectKind: x.kind ?? 'order', subjectId: 'o-' + x.subject, subjectReference: x.subject, outcome: OUT[x.o], firedAt: x.at,
  steps: x.steps.map(([action, st, detail], i) => ({ stepIndex: i, action, status: STEP[st], detail: detail ?? null, syncJobId: null, unavailableReason: null })),
  blockedByRuleIds: x.blockedBy ? x.blockedBy.map((b) => b[0]) : null, blockedBy: x.blockedBy ? x.blockedBy.map(([ruleId, ruleName]) => ({ ruleId, ruleName })) : null,
  needsAttention: !!x.attention && !x.handled, retryable: !!x.attention && !x.handled && !x.noRetry, retryRefusalReason: x.noRetry ?? null,
  dismissedAt: x.handled ? x.at : null, dismissedByUserId: x.handled ? 'u1' : null, retryOfRunId: x.isRetry ? 'u0' : null, supersededByRetry: false,
});

/**
 * All automation reads for one page scene (mock `AutoEnv.scene`).
 * normal | empty | noRuns | partial | noRecord | loading | error
 */
export function autoFx({ scene = 'normal', labelReady = false, rules = RULES, runs = RUNS, extra = {} } = {}) {
  const rs = scene === 'empty' ? [] : rules;
  const rn = scene === 'empty' || scene === 'noRuns' || scene === 'noRecord' ? [] : runs;
  const toRules = () => [...rs.map((r) => toRule(r, labelReady)), ...(scene === 'partial' ? [{ junk: 1 }, { junk: 2 }] : [])];
  const feed = (filter) => ({ runs: rn.filter(filter).map((x) => toRun(x, rs)), limit: 50, hasMore: false, recordingAvailable: scene !== 'noRecord', note: scene === 'noRecord' ? 'Dziennik nie zapisuje teraz uruchomień.' : null });
  const stuck = rn.filter((x) => x.attention && !x.handled).length;
  const gate = (v) => (scene === 'loading' ? HANG : scene === 'error' ? FAIL(500) : v);
  return {
    '/automations/vocabulary': vocabulary(labelReady),
    '/automations/summary': gate(TRIGS.map((t) => ({ trigger: t[0], ruleCount: rs.filter((r) => r.trig === t[0]).length })).filter((s) => s.ruleCount > 0)),
    'GET /automations': (_b, u) => { const t = u.searchParams.get('trigger'); const list = toRules().filter((r) => !t || r.trigger === t); return gate(list); },
    '/automations/attention-count': { count: scene === 'noRuns' ? 0 : RUNS.filter((x) => x.attention && !x.handled).length /* the mock derives it from its own run list in every scene but noRuns */ },
    'GET /automations/runs': (_b, u) => { const ruleId = u.searchParams.get('ruleId'); const trig = u.searchParams.get('trigger'); const out = u.searchParams.get('outcome'); const att = u.searchParams.get('attentionOnly') === 'true';
      return gate(feed((x) => (!ruleId || x.rule === ruleId) && (!trig || x.trig === trig) && (!out || OUT[x.o] === out) && (!att || (x.attention && !x.handled)))); },
    ...Object.fromEntries(rs.map((r) => [`/automations/${r.id}/runs`, feed((x) => x.rule === r.id)])),
    ...Object.fromEntries(rs.map((r) => [`/automations/${r.id}`, toRule(r, labelReady)])),
    '/connections': connections(),
    '/system/config': { demoMode: false },
    // The shell's own nav-count reads also hit /orders; only the dry run's order picker (it filters on createdFrom) is answered.
    'GET /orders': (_b, u) => (u.searchParams.has('createdFrom') ? ordersPage() : FAIL(404)),
    'POST /automations/evaluate': (b) => evaluateFx(labelReady, rs)(b),
    ...extra,
  };
}

// ---- dry run (mock DRY_ORDERS, judge, VERD)
export const DRY_ORDERS = [
  { id: '123456789', when: '2026-11-27T13:32:00+01:00', src: 'c-allegro', country: 'PL', total: 349, cur: 'PLN', hold: null, old: false },
  { id: '123456776', when: '2026-11-26T09:05:00+01:00', src: 'c-allegro', country: 'DE', total: 2450, cur: 'EUR', hold: 'payment-review', old: false },
  { id: '123456775', when: '2026-11-25T18:40:00+01:00', src: 'c-ps', country: 'PL', total: 2310, cur: 'PLN', hold: null, old: false },
  { id: '123456702', when: '2026-11-02T11:20:00+01:00', src: 'c-woo', country: null, total: 120, cur: 'PLN', hold: null, old: true },
];
const ordersPage = () => ({ items: DRY_ORDERS.map((o) => ({ internalOrderId: 'o-' + o.id, sourceConnectionId: o.src, createdAt: o.when, orderSnapshot: { orderNumber: o.id }, recordStatus: 'ready' })), total: DRY_ORDERS.length, limit: 50, offset: 0 });
const judge = (c, o) => {
  if (c.field === 'sourceConnection') return o.src === c.value ? 'true' : 'false';
  if (c.field === 'orderCountry') return o.country === null ? 'unknown' : o.country === String(c.value).toUpperCase() ? 'true' : 'false';
  if (c.field === 'holdReason') return o.hold === null ? 'false' : o.hold === c.value ? 'true' : 'false';
  if (c.currency !== o.cur) return 'currency-mismatch';
  return (c.op === 'lt' ? o.total < Number(c.amount) : o.total >= Number(c.amount)) ? 'true' : 'false';
};
const MONEY = ['issue-sales-document', 'dispatch-shipment'];
export const evaluateFx = (labelReady = false, rules = RULES) => (body) => {
  const o = DRY_ORDERS.find((x) => 'o-' + x.id === body.orderId) ?? DRY_ORDERS[0];
  const saved = body.ruleId ? toRule(rules.find((r) => r.id === body.ruleId), labelReady) : null;
  const rule = saved ?? { id: 'draft', name: body.rule.name, trigger: body.rule.trigger, conditions: body.rule.conditions, actions: body.rule.actions, isActive: body.rule.isActive };
  const av = availability(labelReady);
  const verdictOf = (r, isSubject, extra = {}) => {
    const traces = (r.conditions ?? []).map((c) => ({ field: c.field, condition: c, outcome: judge(c, o) }));
    const matches = traces.every((t) => t.outcome === 'true');
    const older = !saved || o.old;
    return { ruleId: r.id, ruleName: r.name, isSubject, isActive: r.isActive, matches, wouldFire: matches && r.isActive, nonFiringReason: !matches ? 'condition-not-met' : !r.isActive ? 'rule-inactive' : null,
      conditionTraces: traces, retroactivityFloorWaived: isSubject && matches && r.isActive && older, blockedBy: null, stepAvailability: (r.actions ?? []).map((a) => av.find((x) => x.action === a.action)), ...extra };
  };
  const subject = verdictOf(rule, true);
  const sibs = rules.filter((r) => r.trig === rule.trigger && r.on && r.id !== rule.id).map((r) => verdictOf(toRule(r, labelReady), false));
  const clash = sibs.find((s) => s.matches && subject.matches && rule.isActive && (rule.actions ?? []).some((a) => MONEY.includes(a.action) && toRule(rules.find((r) => r.id === s.ruleId)).actions.some((b) => b.action === a.action)));
  if (clash) { subject.wouldFire = false; subject.blockedBy = { collidingRuleIds: [clash.ruleId], actions: (rule.actions ?? []).map((a) => a.action).filter((a) => MONEY.includes(a)) }; }
  return { trigger: rule.trigger, facts: { subjectKind: 'order', subjectId: body.orderId, occurredAt: o.when, sourceConnectionId: o.src, country: o.country, totalGross: o.total, currency: o.cur }, evaluatedAt: NOW.toISOString(), verdicts: [subject, ...sibs] };
};

/** The mock's localStorage rule list (ol.mock7.auto.v2) for a fixture rule list, so both sides show the same rules. */
export const mockRules = (rules = RULES) => rules.map((r) => ({
  id: r.id, name: r.id === 'r6' ? 'Potwierdzenie zamówienia dla kupującego' : r.name, trig: r.trig, ...(r.hours ? { hours: r.hours } : {}), conds: r.conds, steps: r.steps, on: r.on, from: r.from,
  ...(r.ack ? { ack: 'Tomasz N. · 3 lis, 09:12' } : {}), ...(r.last ? { last: { o: r.last[0], at: r.id === 'r7' ? 'wczoraj' : r.last[1] === hr(14, 41) ? '14:41' : '13:58' } } : {}),
  ...(r.id === 'r1' ? { created: '3 lis 2026' } : {}), ...(r.id === 'r6' ? { seeded: true } : {}),
}));
