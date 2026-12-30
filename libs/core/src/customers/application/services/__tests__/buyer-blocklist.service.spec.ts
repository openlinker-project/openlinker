import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import { EmailNormalizerRegistryService } from '@openlinker/core/integrations';
import { hashEmail } from '@openlinker/shared/config';
import { BuyerBlocklistEntry } from '../../../domain/entities/buyer-blocklist-entry.entity';
import {
  BuyerAccountUnknownError,
  BuyerBlocklistEntryNotFoundError,
  InvalidBuyerBlocklistValueError,
} from '../../../domain/exceptions/buyer-blocklist.exception';
import type {
  BuyerBlocklistRepositoryPort,
  NewBuyerBlocklistEntry,
} from '../../../domain/ports/buyer-blocklist-repository.port';
import { BuyerBlocklistService } from '../buyer-blocklist.service';

const ACTOR = { userId: 'u-1', username: 'anna' };

describe('BuyerBlocklistService', () => {
  const env = { ...process.env };
  let entries: BuyerBlocklistEntry[];
  let repository: jest.Mocked<BuyerBlocklistRepositoryPort>;
  let getExternalIds: jest.Mock;
  let service: BuyerBlocklistService;

  beforeEach(() => {
    process.env.OL_PII_HASH_SALT = 'salt';
    process.env.OL_STORE_PII = 'true';
    entries = [];
    repository = {
      findAll: jest.fn(() => Promise.resolve(entries)),
      findByIds: jest.fn((ids: readonly string[]) =>
        Promise.resolve(entries.filter((e) => ids.includes(e.id)))
      ),
      findByHashes: jest.fn((hashes: readonly string[]) =>
        Promise.resolve(entries.filter((e) => hashes.includes(e.valueHash)))
      ),
      findUsedTypes: jest.fn(() => Promise.resolve([...new Set(entries.map((e) => e.type))])),
      insert: jest.fn((e: NewBuyerBlocklistEntry) => {
        const saved = new BuyerBlocklistEntry(
          `e${entries.length + 1}`, e.type, e.valueHash, e.value, e.connectionId, e.reason,
          e.addedByUserId, e.addedByUsername, new Date('2026-06-01T00:00:00Z')
        );
        entries.push(saved);
        return Promise.resolve(saved);
      }),
      clearReadableBefore: jest.fn().mockResolvedValue(0),
      delete: jest.fn().mockResolvedValue(false),
    };
    const normalizers = new EmailNormalizerRegistryService();
    normalizers.register('masked', {
      normalize: (email) => (email.includes('@masked.') ? email.replace(/\+[^@]*/, '') : email),
    });
    getExternalIds = jest.fn().mockResolvedValue([]);
    service = new BuyerBlocklistService(repository, normalizers, {
      getExternalIds,
    } as unknown as IIdentifierMappingService);
  });

  afterEach(() => {
    process.env = { ...env };
  });

  it('should match each entry type and report which one hit', async () => {
    getExternalIds.mockResolvedValue([{ connectionId: 'c1', externalId: '104482913' }]);
    await service.add({ type: 'email', value: 'A1+first@masked.pl' }, ' Unpaid parcels ', ACTOR);
    await service.add({ type: 'phone', value: '600 100 222' }, null, ACTOR);
    await service.add({ type: 'tax-id', value: 'PL1112223344' }, null, ACTOR);
    await service.add(
      { type: 'address', address: { address1: 'Polna 4', postcode: '00-625', countryIso2: 'PL' } },
      null,
      ACTOR
    );
    await service.add(
      { type: 'buyer-account', connectionId: 'c1', internalCustomerId: 'ol_customer_1' },
      null,
      ACTOR
    );

    const hits = await service.match({
      connectionId: 'c1',
      email: 'a1+second@masked.pl',
      phones: [undefined, '+48600100222'],
      taxIds: ['111-222-33-44'],
      deliveryAddress: { address1: 'ul. Polna 4', postcode: '00625', countryIso2: 'pl' },
      internalCustomerId: 'ol_customer_1',
    });

    expect(hits.map((hit) => hit.type).sort()).toEqual(['address', 'buyer-account', 'email', 'phone', 'tax-id']);
    expect(hits[0]).toMatchObject({ addedByUsername: 'anna' });
    expect(hits[0]).not.toHaveProperty('reason');
    expect(entries[0].reason).toBe('Unpaid parcels');
    expect(entries.map((entry) => entry.value)).toEqual([
      'a1@masked.pl', '600 100 222', '1112223344', 'Polna 4, 00-625, PL', '104482913',
    ]);
  });

  it('should hash an email exactly like the customer projections do', async () => {
    const entry = await service.add({ type: 'email', value: 'Jan@Example.com' }, null, ACTOR);
    expect(entry.valueHash).toBe(hashEmail('jan@example.com'));
  });

  it('should match a buyer account only in its own channel', async () => {
    getExternalIds.mockResolvedValue([{ connectionId: 'c1', externalId: '1' }]);
    await service.add(
      { type: 'buyer-account', connectionId: 'c1', internalCustomerId: 'ol_customer_1' },
      null,
      ACTOR
    );
    expect(await service.match({ connectionId: 'c2', internalCustomerId: 'ol_customer_1' })).toEqual([]);
  });

  it('should match without storing or showing a value when buyer data is not stored', async () => {
    await service.add({ type: 'phone', value: '600100222' }, null, ACTOR);
    process.env.OL_STORE_PII = 'false';
    const stored = await service.add({ type: 'email', value: 'jan@example.com' }, null, ACTOR);

    expect(stored.value).toBeNull();
    // The first entry was saved with its value, before the switch.
    expect((await service.list()).map((entry) => entry.value)).toEqual([null, null]);
    expect(await service.match({ connectionId: 'c1', email: 'JAN@example.com' })).toHaveLength(1);
  });

  it('should not need the hash salt while the list is empty', async () => {
    delete process.env.OL_PII_HASH_SALT;
    expect(await service.match({ connectionId: 'c1', email: 'jan@example.com' })).toEqual([]);
  });

  it('should ignore an entry added after the order was first seen', async () => {
    await service.add({ type: 'email', value: 'jan@example.com' }, null, ACTOR);
    const candidate = { connectionId: 'c1', email: 'jan@example.com' };
    const before = new Date('2026-05-01T00:00:00Z');
    expect(await service.match({ ...candidate, entriesAddedBefore: before })).toEqual([]);
  });

  it('should refuse a buyer account when the channel keys customers by email', async () => {
    getExternalIds.mockResolvedValue([{ connectionId: 'c1', externalId: 'jan@example.com' }]);
    await expect(
      service.findBuyerAccount({ connectionId: 'c1', internalCustomerId: 'ol_customer_1' })
    ).rejects.toBeInstanceOf(BuyerAccountUnknownError);
  });

  it('should refuse a value it cannot compare by and an unknown entry', async () => {
    await expect(service.add({ type: 'phone', value: '12' }, null, ACTOR)).rejects.toBeInstanceOf(
      InvalidBuyerBlocklistValueError
    );
    await expect(service.remove('missing')).rejects.toBeInstanceOf(BuyerBlocklistEntryNotFoundError);
  });
});
