import type { ISalesSpacesService } from '@openlinker/core/sales-spaces';

import type { IConnectionService } from '../../../integrations/application/interfaces/connection.service.interface';
import { BenchChannelResolver } from '../services/bench-channel.resolver';

const spaces = (...names: (string | null)[]): ISalesSpacesService =>
  ({
    list: jest.fn().mockResolvedValue(names.map((name, i) => ({ id: `s${i + 1}`, name, color: `#00000${i}` }))),
  }) as unknown as ISalesSpacesService;
const NO_SPACES = spaces(null);

function conn(id: string, name: string, platformType: string): unknown {
  return { id, name, platformType };
}

describe('BenchChannelResolver (#4367)', () => {
  it('should resolve every wanted id with ONE connection read', async () => {
    const list = jest
      .fn()
      .mockResolvedValue([conn('c1', 'Sklep główny', 'prestashop'), conn('c2', 'erli-outlet', 'erli'), conn('c3', 'x', 'y')]);
    const resolver = new BenchChannelResolver({ list } as unknown as IConnectionService, NO_SPACES);

    const found = await resolver.resolveMany(['c1', 'c2', 'c1']);

    expect(list).toHaveBeenCalledTimes(1);
    expect(found.get('c1')).toEqual({ connectionId: 'c1', name: 'Sklep główny', platformType: 'prestashop', salesSpace: null });
    expect(found.get('c2')?.name).toBe('erli-outlet');
    expect(found.has('c3')).toBe(false);
  });

  it('should not read connections when no id is wanted', async () => {
    const list = jest.fn();
    const resolver = new BenchChannelResolver({ list } as unknown as IConnectionService, NO_SPACES);

    expect((await resolver.resolveMany([])).size).toBe(0);
    expect(list).not.toHaveBeenCalled();
  });

  it('should leave a deleted connection out so the row shows no chip', async () => {
    const resolver = new BenchChannelResolver({
      list: jest.fn().mockResolvedValue([]),
    } as unknown as IConnectionService, NO_SPACES);

    expect(await resolver.resolveOne('gone')).toBeNull();
  });

  it('should degrade to no channels when the read throws', async () => {
    const resolver = new BenchChannelResolver({
      list: jest.fn().mockRejectedValue(new Error('db down')),
    } as unknown as IConnectionService, NO_SPACES);

    expect((await resolver.resolveMany(['c1'])).size).toBe(0);
    expect(await resolver.resolveOne(null)).toBeNull();
  });

  it('should name the sales space only when there are several (#4667)', async () => {
    const connections = {
      list: jest.fn().mockResolvedValue([{ id: 'c1', name: 'Sklep', platformType: 'shoper', salesSpaceId: 's2' }]),
    } as unknown as IConnectionService;

    const one = new BenchChannelResolver(connections, NO_SPACES);
    const two = new BenchChannelResolver(connections, spaces(null, 'Kwiaciarnia'));

    expect((await one.resolveOne('c1'))?.salesSpace).toBeNull();
    expect((await two.resolveOne('c1'))?.salesSpace).toEqual({ id: 's2', name: 'Kwiaciarnia', color: '#000001' });
  });
});
