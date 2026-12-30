import { Connection } from '@openlinker/core/identifier-mapping';
import { FirmScope } from '../domain/types/firm-scope';

const connection = (id: string, firmId: string | null, platformType = 'x'): Connection =>
  new Connection(id, platformType, id, 'active', {}, '', new Date(0), new Date(0), undefined, [], firmId);
const scope = (source: Connection | null, several = true, shared: string[] = []): FirmScope =>
  new FirmScope(source, several, new Set(shared));

describe('FirmScope', () => {
  const mine = connection('mine', 'f1');

  it('should separate nothing with one firm, whoever owns the connections', () => {
    const one = scope(connection('mine', null), false);
    expect(one.unassigned).toBe(false);
    expect(one.allows(connection('other', null))).toBe(true);
    expect(one.allows(connection('other', 'f1'))).toBe(true);
  });

  it('should allow its own firm and refuse the other and the unassigned', () => {
    expect(scope(mine).allows(connection('a', 'f1'))).toBe(true);
    expect(scope(mine).allows(connection('b', 'f2'))).toBe(false);
    expect(scope(mine).allows(connection('c', null))).toBe(false);
  });

  it('should allow a carrier shared with its firm', () => {
    expect(scope(mine, true, ['carrier']).allows(connection('carrier', 'f2'))).toBe(true);
  });

  it.each([['an account without a firm', connection('mine', null)], ['an unknown account', null]])(
    'should give %s nothing but itself',
    (_name, source) => {
      const lost = scope(source);
      expect(lost.unassigned).toBe(true);
      expect(lost.allows(connection('a', 'f1'))).toBe(false);
      expect(lost.allows(connection('b', null))).toBe(false);
    }
  );

  it('should let the OMS connection work with every firm, both ways', () => {
    const oms = connection('oms', null, 'openlinker');
    expect(scope(mine).allows(oms)).toBe(true);
    expect(scope(oms).allows(mine)).toBe(true);
    expect(scope(oms).unassigned).toBe(false);
  });
});
