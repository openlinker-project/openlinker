import { Connection, type ConnectionPort } from '@openlinker/core/identifier-mapping';
import { FirmsService } from '../application/services/firms.service';
import { Firm } from '../domain/entities/firm.entity';
import {
  ConnectionNotShareableError,
  FirmInUseError,
  FirmNotFoundError,
  InstallWideConnectionError,
  InvalidFirmNameError,
} from '../domain/exceptions/firm.exceptions';
import type { FirmRepositoryPort } from '../domain/ports/firm-repository.port';

const at = new Date(0);
const firm = (id: string): Firm => new Firm(id, id, '#3a6fd0', false, [], null, at, at);
const connection = (
  id: string,
  firmId: string | null,
  capabilities: string[] = [],
  platformType = 'x',
  status: 'active' | 'archived' = 'active'
): Connection =>
  new Connection(id, platformType, id, status, {}, '', at, at, undefined, capabilities, firmId);

describe('FirmsService', () => {
  let firms: jest.Mocked<FirmRepositoryPort>;
  let connections: jest.Mocked<ConnectionPort>;
  let service: FirmsService;
  let rows: Connection[];

  beforeEach(() => {
    rows = [];
    firms = {
      list: jest.fn().mockResolvedValue([]),
      findById: jest.fn((id: string) => Promise.resolve(id.startsWith('f') ? firm(id) : null)),
      insert: jest.fn(),
      getOrCreateDefault: jest.fn().mockResolvedValue(firm('f-default')),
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
    service = new FirmsService(firms, connections);
  });

  describe('resolveFirmForNewConnection', () => {
    it('should use the named firm', async () => {
      await expect(
        service.resolveFirmForNewConnection({ platformType: 'x', firmId: 'f2' })
      ).resolves.toBe('f2');
    });

    it('should refuse a firm that does not exist', async () => {
      await expect(
        service.resolveFirmForNewConnection({ platformType: 'x', firmId: 'nope' })
      ).rejects.toThrow(FirmNotFoundError);
    });

    it('should create the default firm when there is none', async () => {
      await expect(service.resolveFirmForNewConnection({ platformType: 'x' })).resolves.toBe(
        'f-default'
      );
    });

    it('should use the only firm, and guess nothing when there are several', async () => {
      firms.list.mockResolvedValueOnce([firm('f1')]);
      await expect(service.resolveFirmForNewConnection({ platformType: 'x' })).resolves.toBe('f1');
      firms.list.mockResolvedValueOnce([firm('f1'), firm('f2')]);
      await expect(service.resolveFirmForNewConnection({ platformType: 'x' })).resolves.toBeNull();
      expect(firms.getOrCreateDefault).not.toHaveBeenCalled();
    });

    it('should leave the OMS connection without a firm and create none for it', async () => {
      await expect(
        service.resolveFirmForNewConnection({ platformType: 'openlinker' })
      ).resolves.toBeNull();
      expect(firms.getOrCreateDefault).not.toHaveBeenCalled();
    });
  });

  it('should not delete a firm that owns an archived connection or uses a shared one', async () => {
    rows = [connection('c1', 'f1', [], 'x', 'archived')];
    await expect(service.delete('f1')).rejects.toThrow(FirmInUseError);
    rows = [];
    firms.listShares.mockResolvedValueOnce([{ connectionId: 'c9', firmId: 'f1' }]);
    await expect(service.delete('f1')).rejects.toThrow(FirmInUseError);
    await service.delete('f1');
    expect(firms.delete).toHaveBeenCalledTimes(1);
  });

  it('should share a carrier and nothing else', async () => {
    rows = [
      connection('carrier', 'f1', ['ShippingProviderManager']),
      connection('shop', 'f1', ['ProductMaster']),
      connection('market', 'f1', ['OrderSource', 'ShippingProviderManager']),
    ];
    await service.shareConnection('carrier', 'f2');
    expect(firms.addShare).toHaveBeenCalledWith({ connectionId: 'carrier', firmId: 'f2' });
    await expect(service.shareConnection('shop', 'f2')).rejects.toThrow(ConnectionNotShareableError);
    await expect(service.shareConnection('market', 'f2')).rejects.toThrow(
      ConnectionNotShareableError
    );
  });

  it('should drop the share when the firm becomes the owner', async () => {
    rows = [connection('carrier', 'f1', ['ShippingProviderManager'])];
    await service.assignConnection('carrier', 'f2');
    expect(connections.update).toHaveBeenCalledWith('carrier', { firmId: 'f2' });
    expect(firms.removeShare).toHaveBeenCalledWith({ connectionId: 'carrier', firmId: 'f2' });
  });

  it('should not assign the OMS connection', async () => {
    rows = [connection('oms', null, [], 'openlinker')];
    await expect(service.assignConnection('oms', 'f1')).rejects.toThrow(InstallWideConnectionError);
  });

  it('should tidy a name and refuse an empty one', async () => {
    await service.create({ name: '  Sklep   Ani ' });
    expect(firms.insert).toHaveBeenCalledWith({ name: 'Sklep Ani' });
    await expect(service.create({ name: '   ' })).rejects.toThrow(InvalidFirmNameError);
  });
});
