/**
 * Date columns read back the right instant in any Node time zone (#4630)
 *
 * A `timestamp without time zone` column filled by `DEFAULT now()` holds UTC
 * wall time, and node-postgres read it as local time of the Node process, so a
 * process outside UTC got every database-filled time shifted by its offset.
 * Date columns are `timestamptz` now; this spec runs the Node side in
 * Europe/Warsaw (UTC+1 in winter, UTC+2 in summer) and expects the instant the
 * database wrote.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';

import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Date columns and the Node time zone (#4630)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  const originalTz = process.env.TZ;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
  });

  beforeEach(async () => {
    await resetTestHarness();
  });

  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('should read a row created by DB default as the UTC instant when Node runs in Europe/Warsaw', async () => {
    process.env.TZ = 'Europe/Warsaw';
    const connectionId = randomUUID();
    const before = Date.now();

    await dataSource.query(
      `INSERT INTO "connection_cursors" ("connectionId", "cursorKey", "value") VALUES ($1, 'tz-check', 'x')`,
      [connectionId]
    );
    const selected: unknown = await dataSource.query(
      `SELECT "createdAt" FROM "connection_cursors" WHERE "connectionId" = $1`,
      [connectionId]
    );
    const [row] = selected as { createdAt: Date }[];

    // Non-vacuity: the zone really is ahead of UTC, so a wall-time read would be off by an hour or more.
    expect(new Date(before).getTimezoneOffset()).toBeLessThan(0);
    expect(Math.abs(row.createdAt.getTime() - before)).toBeLessThan(60_000);
  });

  it('should leave no timestamp-without-time-zone column in the schema', async () => {
    const rows: unknown = await dataSource.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND data_type = 'timestamp without time zone'`
    );
    expect(rows).toEqual([]);
  });
});
