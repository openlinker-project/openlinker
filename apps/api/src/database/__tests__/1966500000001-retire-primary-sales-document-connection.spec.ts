/**
 * Retire the primary sales-document connection (#4488) - the selection that
 * decides which `'*'` default the migration writes, and the no-op guards.
 */
import { RetirePrimarySalesDocumentConnection1966500000001 } from '../../migrations/1966500000001-retire-primary-sales-document-connection';
import {
  pickRestOfWorldDefaultFromPrimary,
  type PrimaryRetirementConnectionRow,
} from '../retire-primary-sales-document-connection.selection';
import type { QueryRunner } from 'typeorm';

function row(overrides: Partial<PrimaryRetirementConnectionRow> = {}): PrimaryRetirementConnectionRow {
  return {
    id: 'conn-1',
    status: 'active',
    config: { salesDocument: { documentKind: 'invoice' } },
    enabledCapabilities: ['Invoicing'],
    ...overrides,
  };
}

function primary(id: string, documentKind = 'invoice'): PrimaryRetirementConnectionRow {
  return row({
    id,
    config: { invoicing: { isPrimary: true }, salesDocument: { documentKind } },
    enabledCapabilities: ['Invoicing', 'Fiscalization'],
  });
}

describe('pickRestOfWorldDefaultFromPrimary', () => {
  it('should pick the primary among several connections with the kind it issues', () => {
    expect(
      pickRestOfWorldDefaultFromPrimary([row({ id: 'a' }), primary('b', 'fiscal-receipt')]),
    ).toEqual({ connectionId: 'b', documentKind: 'fiscal-receipt' });
  });

  it('should pick the lone connection even when it is not marked primary', () => {
    expect(pickRestOfWorldDefaultFromPrimary([row()])).toEqual({
      connectionId: 'conn-1',
      documentKind: 'invoice',
    });
  });

  it('should pick nothing when several connections have no single primary', () => {
    expect(pickRestOfWorldDefaultFromPrimary([row({ id: 'a' }), row({ id: 'b' })])).toBeNull();
    expect(pickRestOfWorldDefaultFromPrimary([primary('a'), primary('b')])).toBeNull();
  });

  it('should pick nothing on an install without a sales-document connection', () => {
    expect(pickRestOfWorldDefaultFromPrimary([])).toBeNull();
    expect(
      pickRestOfWorldDefaultFromPrimary([row({ config: { invoicing: { isPrimary: true } } })]),
    ).toBeNull();
  });

  it('should ignore inactive and non-capable connections', () => {
    expect(pickRestOfWorldDefaultFromPrimary([row({ status: 'disabled' })])).toBeNull();
    expect(
      pickRestOfWorldDefaultFromPrimary([row({ id: 'x', enabledCapabilities: [] }), row({ id: 'y' })]),
    ).toEqual({ connectionId: 'y', documentKind: 'invoice' });
  });

  it('should pick nothing for a dual-role connection the old router could not resolve', () => {
    expect(pickRestOfWorldDefaultFromPrimary([primary('both-conn', 'both')])).toBeNull();
  });

  it('should pick nothing when the connection lacks the capability its kind needs', () => {
    expect(
      pickRestOfWorldDefaultFromPrimary([
        row({ config: { salesDocument: { documentKind: 'fiscal-receipt' } } }),
      ]),
    ).toBeNull();
  });
});

describe('RetirePrimarySalesDocumentConnection1966500000001', () => {
  function runner(existingRestOfWorld: boolean, connections: PrimaryRetirementConnectionRow[]): {
    query: jest.Mock<Promise<unknown[]>, [string, unknown[]?]>;
  } {
    const query = jest.fn((sql: string, _params?: unknown[]): Promise<unknown[]> => {
      if (sql.includes('FROM "sales_document_country_defaults"')) {
        return Promise.resolve(existingRestOfWorld ? [{}] : []);
      }
      if (sql.includes('FROM "connections"')) return Promise.resolve(connections);
      return Promise.resolve([]);
    });
    return { query };
  }

  it('should insert the picked connection as the Rest of world default', async () => {
    const qr = runner(false, [primary('b'), row({ id: 'a' })]);
    await new RetirePrimarySalesDocumentConnection1966500000001().up(qr as unknown as QueryRunner);
    const insert = qr.query.mock.calls.find(([sql]) => String(sql).startsWith('INSERT'));
    expect(insert?.[1]).toEqual(['invoice', 'b']);
  });

  it('should be a no-op when a Rest of world default already exists', async () => {
    const qr = runner(true, [primary('b')]);
    await new RetirePrimarySalesDocumentConnection1966500000001().up(qr as unknown as QueryRunner);
    expect(qr.query).toHaveBeenCalledTimes(1);
  });

  it('should be a no-op when an active Rest of world rule exists without a default', async () => {
    // On main a '*' rule with no '*' default made an unconfigured country answer
    // `no-matching-rule` (held), so the primary was never reached.
    const query = jest.fn((sql: string, _params?: unknown[]): Promise<unknown[]> => {
      if (sql.includes('FROM "sales_document_rules"')) return Promise.resolve([{}]);
      if (sql.includes('FROM "connections"')) return Promise.resolve([primary('b')]);
      return Promise.resolve([]);
    });
    await new RetirePrimarySalesDocumentConnection1966500000001().up({ query } as unknown as QueryRunner);
    expect(query.mock.calls[0][0]).toContain(`"country" = '*' AND "status" = 'active'`);
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith('INSERT'))).toBe(false);
  });

  it('should be a no-op on an install without a primary to carry over', async () => {
    const qr = runner(false, [row({ id: 'a' }), row({ id: 'b' })]);
    await new RetirePrimarySalesDocumentConnection1966500000001().up(qr as unknown as QueryRunner);
    expect(qr.query.mock.calls.some(([sql]) => String(sql).startsWith('INSERT'))).toBe(false);
  });
});
