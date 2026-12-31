/**
 * SalesDocumentCapabilityGuardService — Unit Tests (#2170, review finding 5)
 *
 * Pins the guard against `connection.enabledCapabilities` — what the
 * OPERATOR turned on — never `metadata.supportedCapabilities` — what the
 * adapter package could theoretically support. A connection whose adapter
 * supports `Fiscalization` but that never enabled it must still be rejected.
 *
 * @module apps/api/src/sales-documents
 */
import type { ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import { BadRequestException } from '@nestjs/common';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { AdapterMetadata, IIntegrationsService } from '@openlinker/core/integrations';
import { SalesDocumentCapabilityGuardService } from './sales-document-capability-guard.service';
import type { IConnectionService } from '../integrations/application/interfaces/connection.service.interface';

function buildConnection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-1',
    name: 'eparagony connection',
    platformType: 'eparagony',
    status: 'active',
    config: {},
    credentialsBacked: true,
    adapterKey: 'eparagony.documents.v3',
    enabledCapabilities: [],
    supportedCapabilities: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as Connection;
}

function buildMetadata(overrides: Partial<AdapterMetadata> = {}): AdapterMetadata {
  return {
    adapterKey: 'eparagony.documents.v3',
    platformType: 'eparagony',
    supportedCapabilities: ['Fiscalization'],
    ...overrides,
  } as AdapterMetadata;
}

describe('SalesDocumentCapabilityGuardService', () => {
  let integrations: jest.Mocked<Pick<IIntegrationsService, 'getAdapter'>>;
  let connections: jest.Mocked<Pick<IConnectionService, 'list'>>;
  let salesSpaceScope: ISalesSpaceScopeService;
  let service: SalesDocumentCapabilityGuardService;

  beforeEach(() => {
    integrations = { getAdapter: jest.fn() };
    salesSpaceScope = singleSalesSpaceScopeService();
    connections = { list: jest.fn().mockResolvedValue([buildConnection({ id: 'conn-1' })]) };
    service = new SalesDocumentCapabilityGuardService(
      integrations as unknown as IIntegrationsService,
      connections as unknown as IConnectionService,
      salesSpaceScope,
    );
  });

  it('should check the sales space of every channel a rule names, and not of the ones it leaves out', async () => {
    const check = jest.spyOn(salesSpaceScope, 'assertMayWorkTogether');
    await service.assertSameSalesSpace(
      [
        { field: 'sourceConnection', op: 'in', values: ['a', 'b'] },
        { field: 'sourceConnection', op: 'notIn', values: ['c'] },
      ],
      'issuer',
    );
    expect(check.mock.calls).toEqual([
      ['a', 'issuer'],
      ['b', 'issuer'],
    ]);
  });

  describe('assertSourceConnectionsExist (#4437)', () => {
    it('should pass when every sourceConnection id exists', async () => {
      await expect(
        service.assertSourceConnectionsExist([{ field: 'sourceConnection', op: 'notIn', values: ['conn-1'] }]),
      ).resolves.toBeUndefined();
    });

    it('should not read connections when no condition names a source', async () => {
      await service.assertSourceConnectionsExist([{ field: 'buyerHasTaxId', op: 'eq', value: true }]);

      expect(connections.list).not.toHaveBeenCalled();
    });

    it('should throw a coded 400 naming every unknown id when a sourceConnection id does not exist', async () => {
      const promise = service.assertSourceConnectionsExist([
        { field: 'sourceConnection', op: 'in', values: ['conn-1', 'ghost'] },
        { field: 'sourceConnection', op: 'notIn', values: ['ghost', 'other'] },
      ]);

      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'SALES_DOCUMENT_SOURCE_CONNECTION_UNKNOWN',
          params: { connectionIds: 'ghost, other' },
        }),
      });
    });
  });

  it('should pass when the connection has the required capability ENABLED', async () => {
    integrations.getAdapter.mockResolvedValue({
      connection: buildConnection({ enabledCapabilities: ['Fiscalization'] }),
      metadata: buildMetadata(),
    });

    await expect(
      service.assertConnectionSupportsKind('conn-1', 'fiscal-receipt'),
    ).resolves.toBeUndefined();
  });

  it('should reject when the adapter SUPPORTS the capability but the operator never ENABLED it', async () => {
    integrations.getAdapter.mockResolvedValue({
      // Adapter package supports Fiscalization, but the operator's connection
      // never turned it on — this is exactly what finding 5 flags.
      connection: buildConnection({ enabledCapabilities: [] }),
      metadata: buildMetadata({ supportedCapabilities: ['Fiscalization'] }),
    });

    await expect(
      service.assertConnectionSupportsKind('conn-1', 'fiscal-receipt'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should reject when the connection lacks Invoicing for an invoice-kind rule', async () => {
    integrations.getAdapter.mockResolvedValue({
      connection: buildConnection({ enabledCapabilities: ['Fiscalization'] }),
      metadata: buildMetadata({ supportedCapabilities: ['Fiscalization'] }),
    });

    await expect(
      service.assertConnectionSupportsKind('conn-1', 'invoice'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should pass structurally for an open-world (unrecognized) document kind', async () => {
    await expect(
      service.assertConnectionSupportsKind('conn-1', 'some-future-kind'),
    ).resolves.toBeUndefined();
    expect(integrations.getAdapter).not.toHaveBeenCalled();
  });
});
