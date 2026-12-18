/**
 * Mirakl Offer Write Repository: unit tests
 *
 * Pins the scoping of the raw statements; their behaviour against Postgres is
 * covered by the Empik integration tests.
 *
 * @module libs/integrations/mirakl/src/infrastructure/persistence/repositories
 */
import type { Repository } from 'typeorm';
import { MiraklOfferWrite } from '../../../../domain/entities/mirakl-offer-write.entity';
import type { MiraklOfferWriteOrmEntity } from '../../entities/mirakl-offer-write.orm-entity';
import { MiraklOfferWriteRepository } from '../mirakl-offer-write.repository';

function setup(): { repository: MiraklOfferWriteRepository; query: jest.Mock } {
  const query = jest.fn().mockResolvedValue([[], 1]);
  const repository = new MiraklOfferWriteRepository({
    query,
  } as unknown as Repository<MiraklOfferWriteOrmEntity>);
  return { repository, query };
}

describe('MiraklOfferWriteRepository import scoping', () => {
  it('should settle only the rows of the import kind, since import ids of different kinds can collide', async () => {
    const { repository, query } = setup();

    await repository.settleImport('conn-1', 'stock', '30532', new Map([['SKU-1', 'Not found']]));

    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql, params] of query.mock.calls as Array<[string, unknown[]]>) {
      expect(sql).toContain('"kind" = $');
      expect(params).toContain('stock');
    }
  });

  it('should fail only the rows of the import kind', async () => {
    const { repository, query } = setup();

    await repository.failImport('conn-1', 'price', '30532', 'Import 30532 ended as FAILED');

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('"kind" = $');
    expect(params).toContain('price');
  });
});

describe('MiraklOfferWriteRepository card throttle', () => {
  it('should keep the time a card was sent when it settles, which the P41 throttle reads', async () => {
    const { repository, query } = setup();
    const write = new MiraklOfferWrite(
      'id-1',
      'conn-1',
      'card',
      'OL-1',
      '{}',
      null,
      'submitted',
      '30532',
      1,
      null,
      new Date(),
      new Date()
    );

    await repository.settleWrites([write], 'applied');

    const [sql] = query.mock.calls[0] as [string];
    expect(sql).not.toContain('"updatedAt"');
  });

  it('should return the ids of the rows this statement settled, not the rows it was given', async () => {
    const { repository, query } = setup();
    query.mockResolvedValue([[{ id: 'id-2' }], 1]);
    const row = (id: string): MiraklOfferWrite =>
      new MiraklOfferWrite(id, 'conn-1', 'card', id, '{}', null, 'submitted', '1', 1, null, new Date(), new Date());

    const settled = await repository.settleWrites([row('id-1'), row('id-2')], 'failed', 'x');

    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toContain('RETURNING "id"');
    expect(settled).toEqual(['id-2']);
  });
});
