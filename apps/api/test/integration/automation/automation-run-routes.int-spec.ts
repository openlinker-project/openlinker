/**
 * Automation run-read routing (#2385)
 *
 * ## What it covers, and why a unit test cannot
 *
 * `AutomationsController` declares `@Get('runs')` BEFORE `@Get(':id')`. Nest
 * matches in declaration order, so reversing them makes `/v1/automations/runs`
 * resolve as a rule lookup with `id === 'runs'` — a 404 on a working endpoint.
 * The controller spec calls the handler methods directly and never goes through
 * the router, so it would stay green through exactly that break.
 *
 * @module apps/api/test/integration/automation
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';
import type { IntegrationTestHarness } from '../setup';
import { loginAsAdmin } from '../helpers/test-auth.helper';

describe('Automation run reads (routing)', () => {
  let harness: IntegrationTestHarness;
  let token: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    // Once per file — `loginAsAdmin` plain-INSERTs a fixed admin user, so a
    // second call violates the users unique constraint.
    token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('should resolve /automations/runs as the feed with recording available', async () => {
    const response = await harness
      .getHttp()
      .get('/v1/automations/runs')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // A rule lookup would 404. An envelope proves the static route won.
    expect(Array.isArray(response.body.runs)).toBe(true);
    // `recordingAvailable` is the single switch that retires the "not recorded
    // in this build" banner — and asserting the literal `true` subsumes the
    // typeof check a second request was making against the same endpoint.
    expect(response.body.recordingAvailable).toBe(true);
  });

  it('should show the order number on a run and find it by exact number, empty when unknown', async () => {
    const ds = harness.getDataSource();
    await ds.query(
      `INSERT INTO order_records
         ("internalOrderId", "sourceConnectionId", "orderSnapshot", "syncStatus", "recordStatus",
          "searchText")
       VALUES ('ol_order_ref', '11111111-1111-1111-1111-111111111111',
               '{"orderNumber":"123456789"}'::jsonb, '[]'::jsonb, 'ready', '123456789')`,
    );
    await ds.query(
      `INSERT INTO automation_runs
         ("ruleId", "ruleName", "trigger", "subjectKind", "subjectId", "outcome", "steps", "firedAt")
       VALUES ('22222222-2222-2222-2222-222222222222', 'R', 'order.packed', 'order', 'ol_order_ref',
               'done', '[]'::jsonb, now()),
              ('22222222-2222-2222-2222-222222222222', 'R', 'order.packed', 'order', 'ol_order_gone',
               'done', '[]'::jsonb, now())`,
    );
    const http = harness.getHttp();

    const all = await http.get('/v1/automations/runs').set('Authorization', `Bearer ${token}`).expect(200);
    const refs = Object.fromEntries(
      all.body.runs.map((r: { subjectId: string; subjectReference: string | null }) => [r.subjectId, r.subjectReference]),
    );
    expect(refs['ol_order_ref']).toBe('123456789');
    expect(refs['ol_order_gone']).toBeNull();

    const hit = await http
      .get('/v1/automations/runs?reference=123456789')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hit.body.runs).toHaveLength(1);

    const none = await http
      .get('/v1/automations/runs?reference=999')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(none.body.runs).toEqual([]);
  });

  it('should name the colliding rules on a blocked run, frozen names first, live names for old rows (#4418)', async () => {
    const ds = harness.getDataSource();
    const R1 = '33333333-3333-3333-3333-333333333331';
    const R2 = '33333333-3333-3333-3333-333333333332';
    await ds.query(
      `INSERT INTO automation_runs
         ("ruleId", "ruleName", "trigger", "subjectKind", "subjectId", "outcome", "steps",
          "blockedByRuleIds", "blockedByRuleNames", "firedAt")
       VALUES ($1, 'A', 'order.packed', 'order', 'ol_order_b1', 'blocked', '[]'::jsonb,
               $3::jsonb, $4::jsonb, now()),
              ($1, 'A', 'order.packed', 'order', 'ol_order_b2', 'blocked', '[]'::jsonb,
               $3::jsonb, NULL, now())`,
      [R1, R2, JSON.stringify([R1, R2]), JSON.stringify({ [R1]: 'Rule A', [R2]: 'Rule B (deleted)' })],
    );
    const res = await harness
      .getHttp()
      .get('/v1/automations/runs')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const bySubject = Object.fromEntries(
      res.body.runs.map((r: { subjectId: string; blockedBy: unknown }) => [r.subjectId, r.blockedBy]),
    );
    expect(bySubject['ol_order_b1']).toEqual([
      { ruleId: R1, ruleName: 'Rule A' },
      { ruleId: R2, ruleName: 'Rule B (deleted)' },
    ]);
    // An old row: neither rule exists any more, so both names are null.
    expect(bySubject['ol_order_b2']).toEqual([
      { ruleId: R1, ruleName: null },
      { ruleId: R2, ruleName: null },
    ]);
  });

  it('should refuse a subject filter that names no recognised kind', async () => {
    await harness
      .getHttp()
      .get('/v1/automations/runs?subjectId=ol_order_1')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('should still resolve /automations/:id for a real rule id', async () => {
    // The dynamic route must keep working beside the static one.
    await harness
      .getHttp()
      .get('/v1/automations/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  // ── Malformed ids (#2358 review I3) ─────────────────────────────────────
  //
  // The probes above all use a WELL-FORMED uuid, which is the one shape that
  // hides the bug: `internalId` columns are `TEXT`, so a well-formed-but-absent
  // uuid selects nothing and 404s honestly. A MALFORMED id reached the query
  // unvalidated. These assert a 4xx — never a 500 — so the pipes cannot be
  // dropped without the suite noticing.
  describe.each([
    ['GET', '/v1/automations/not-a-uuid'],
    ['GET', '/v1/automations/not-a-uuid/runs'],
    ['GET', '/v1/automations/runs/not-a-uuid'],
    ['GET', '/v1/automations/runs?ruleId=not-a-uuid'],
    ['DELETE', '/v1/automations/not-a-uuid'],
    ['POST', '/v1/automations/runs/not-a-uuid/retry'],
    ['POST', '/v1/automations/runs/not-a-uuid/dismiss'],
  ])('%s %s', (method, url) => {
    it('should refuse a malformed id with a 4xx, never a 500', async () => {
      const http = harness.getHttp();
      const request = method === 'GET' ? http.get(url) : method === 'DELETE' ? http.delete(url) : http.post(url);
      const response = await request.set('Authorization', `Bearer ${token}`).send();
      expect(response.status).toBe(400);
    });
  });

  it('should ignore a non-numeric limit rather than paging on NaN (#2358 I7)', async () => {
    const response = await harness
      .getHttp()
      .get('/v1/automations/runs?limit=abc')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.limit).toBeGreaterThan(0);
    expect(Array.isArray(response.body.runs)).toBe(true);
  });
});
