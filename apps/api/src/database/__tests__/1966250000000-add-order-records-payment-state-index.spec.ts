/**
 * Payment-State Index Migration Unit Tests
 *
 * Guards `1966250000000-add-order-records-payment-state-index.ts` (#4440):
 * Postgres uses an expression index only for a query expression of the same
 * shape, so `OrderRecordRepository.PAYMENT_STATE_EXPR` and the index expression
 * must stay identical. Nothing else in CI can see a drift - the Testcontainers
 * schema is `synchronize`-built without the index - and in production it would
 * only show up as the list count falling back to a seq scan.
 *
 * The repository constant is private, so it is read from the source text; the
 * migration side runs the real `up()` against a recording query runner.
 *
 * LIVES HERE, NOT UNDER `migrations/__tests__/`: `data-source.ts`'s glob feeds
 * every matched file to the TypeORM CLI, which would `require()` a colocated
 * spec and crash on its first bare `describe()`. See the sibling specs' header.
 *
 * @module apps/api/src/database/__tests__
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { QueryRunner } from 'typeorm';
import { AddOrderRecordsPaymentStateIndex1966250000000 } from '../../migrations/1966250000000-add-order-records-payment-state-index';

const REPOSITORY_SOURCE = resolve(
  __dirname,
  '../../../../../libs/core/src/orders/infrastructure/persistence/repositories/order-record.repository.ts',
);

/** The concatenated template literals assigned to `PAYMENT_STATE_EXPR`. */
function repositoryExpression(): string {
  const source = readFileSync(REPOSITORY_SOURCE, 'utf8');
  const start = source.indexOf('PAYMENT_STATE_EXPR =');
  expect(start).toBeGreaterThan(-1);
  const declaration = source.slice(start, source.indexOf(';', start));
  return [...declaration.matchAll(/`([^`]*)`/g)].map((match) => match[1]).join('');
}

async function migrationExpression(): Promise<string> {
  const statements: string[] = [];
  const queryRunner = {
    query: jest.fn((sql: string) => {
      statements.push(sql);
      return Promise.resolve();
    }),
  } as unknown as QueryRunner;
  await new AddOrderRecordsPaymentStateIndex1966250000000().up(queryRunner);
  expect(statements).toHaveLength(1);
  const match = /ON "order_records" \(\((.*)\)\)$/.exec(statements[0] ?? '');
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

const normalise = (sql: string): string => sql.replace(/\s+/g, ' ').trim();

describe('AddOrderRecordsPaymentStateIndex1966250000000', () => {
  it('should index the same expression the repository filters on when the alias is dropped', async () => {
    const fromRepository = normalise(repositoryExpression().replace(/rec\./g, ''));
    expect(fromRepository).toContain('CASE WHEN');
    expect(normalise(await migrationExpression())).toBe(fromRepository);
  });
});
