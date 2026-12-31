import { Connection, type ConnectionPort } from '@openlinker/core/identifier-mapping';
import { SalesSpacesService } from '../application/services/sales-spaces.service';
import { SalesSpace } from '../domain/entities/sales-space.entity';
import {
  ConnectionNotShareableError,
  SalesSpaceInUseError,
  SalesSpaceNotFoundError,
  InstallWideConnectionError,
  InvalidSalesSpaceNameError,
} from '../domain/exceptions/sales-space.exceptions';
import type { SalesSpaceRepositoryPort } from '../domain/ports/sales-space-repository.port';

const at = new Date(0);
const salesSpace = (id: string): SalesSpace =>
  new SalesSpace(id, id, '#3a6fd0', false, [], null, at, at);
const connection = (
  id: string,
  salesSpaceId: string | null,
  capabilities: string[] = [],
  platformType = 'x',
  status: 'active' | 'archived' = 'active'
): Connection =>
  new Connection(
    id,
    platformType,
    id,
    status,
    {},
    '',
    at,
    at,
    undefined,
    capabilities,
    salesSpaceId
  );

describe('SalesSpacesService', () => {
  let salesSpaces: jest.Mocked<SalesSpaceRepositoryPort>;
  let connections: jest.Mocked<ConnectionPort>;
  let service: SalesSpacesService;
  let rows: Connection[];

  beforeEach(() => {
    rows = [];
    salesSpaces = {
      list: jest.fn().mockResolvedValue([]),
      findById: jest.fn((id: string) =>
        Promise.resolve(id.startsWith('f') ? salesSpace(id) : null)
      ),
      insert: jest.fn(),
      getOrCreateDefault: jest.fn().mockResolvedValue(salesSpace('f-default')),
      update: jest.fn(),
      completeSetupItem: jest.fn(),
      delete: jest.fn(),
      listShares: jest.fn().mockResolvedValue([]),
      addShare: jest.fn(),
      removeShare: jest.fn(),
    };
    connections = {
      get: jest.fn((id: string) => Promise.resolve(rows.find((row) => row.id === id)!)),
      list: jest.fn((filters) =>
        Promise.resolve(
          rows.filter((row) => (row.status === 'archived') === (filters?.status === 'archived'))
        )
      ),
      create: jest.fn(),
      update: jest.fn(),
      disable: jest.fn(),
    };
    service = new SalesSpacesService(salesSpaces, connections);
  });

  describe('resolveSalesSpaceForNewConnection', () => {
    it('should use the named sales space', async () => {
      await expect(
        service.resolveSalesSpaceForNewConnection({ platformType: 'x', salesSpaceId: 'f2' })
      ).resolves.toBe('f2');
    });

    it('should refuse a sales space that does not exist', async () => {
      await expect(
        service.resolveSalesSpaceForNewConnection({ platformType: 'x', salesSpaceId: 'nope' })
      ).rejects.toThrow(SalesSpaceNotFoundError);
    });

    it('should create the default sales space when there is none', async () => {
      await expect(service.resolveSalesSpaceForNewConnection({ platformType: 'x' })).resolves.toBe(
        'f-default'
      );
    });

    it('should use the only sales space, and guess nothing when there are several', async () => {
      salesSpaces.list.mockResolvedValueOnce([salesSpace('f1')]);
      await expect(service.resolveSalesSpaceForNewConnection({ platformType: 'x' })).resolves.toBe(
        'f1'
      );
      salesSpaces.list.mockResolvedValueOnce([salesSpace('f1'), salesSpace('f2')]);
      await expect(
        service.resolveSalesSpaceForNewConnection({ platformType: 'x' })
      ).resolves.toBeNull();
      expect(salesSpaces.getOrCreateDefault).not.toHaveBeenCalled();
    });

    it('should leave the OMS connection without a sales space and create none for it', async () => {
      await expect(
        service.resolveSalesSpaceForNewConnection({ platformType: 'openlinker' })
      ).resolves.toBeNull();
      expect(salesSpaces.getOrCreateDefault).not.toHaveBeenCalled();
    });
  });

  it('should not delete a sales space that owns an archived connection or uses a shared one', async () => {
    rows = [connection('c1', 'f1', [], 'x', 'archived')];
    await expect(service.delete('f1')).rejects.toThrow(SalesSpaceInUseError);
    rows = [];
    salesSpaces.listShares.mockResolvedValueOnce([{ connectionId: 'c9', salesSpaceId: 'f1' }]);
    await expect(service.delete('f1')).rejects.toThrow(SalesSpaceInUseError);
    await service.delete('f1');
    expect(salesSpaces.delete).toHaveBeenCalledTimes(1);
  });

  it('should share a carrier and nothing else', async () => {
    rows = [
      connection('carrier', 'f1', ['ShippingProviderManager']),
      connection('shop', 'f1', ['ProductMaster']),
      connection('market', 'f1', ['OrderSource', 'ShippingProviderManager']),
    ];
    await service.shareConnection('carrier', 'f2');
    expect(salesSpaces.addShare).toHaveBeenCalledWith({
      connectionId: 'carrier',
      salesSpaceId: 'f2',
    });
    await expect(service.shareConnection('shop', 'f2')).rejects.toThrow(
      ConnectionNotShareableError
    );
    await expect(service.shareConnection('market', 'f2')).rejects.toThrow(
      ConnectionNotShareableError
    );
  });

  it('should drop the share when the sales space becomes the owner', async () => {
    rows = [connection('carrier', 'f1', ['ShippingProviderManager'])];
    await service.assignConnection('carrier', 'f2');
    expect(connections.update).toHaveBeenCalledWith('carrier', { salesSpaceId: 'f2' });
    expect(salesSpaces.removeShare).toHaveBeenCalledWith({
      connectionId: 'carrier',
      salesSpaceId: 'f2',
    });
  });

  it('should not assign the OMS connection', async () => {
    rows = [connection('oms', null, [], 'openlinker')];
    await expect(service.assignConnection('oms', 'f1')).rejects.toThrow(InstallWideConnectionError);
  });

  it('should tidy a name and refuse an empty one', async () => {
    await service.create({ name: '  Sklep   Ani ' });
    expect(salesSpaces.insert).toHaveBeenCalledWith({ name: 'Sklep Ani' });
    await expect(service.create({ name: '   ' })).rejects.toThrow(InvalidSalesSpaceNameError);
  });
});
