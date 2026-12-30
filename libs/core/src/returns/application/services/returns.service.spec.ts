/**
 * Returns Service — unit spec (#2328)
 *
 * Mocks the repository port and the identifier-mapping service; what the
 * repository's statements then do to real rows is asserted against Postgres in
 * `apps/api/test/integration/returns-ingestion.int-spec.ts`.
 *
 * @module libs/core/src/returns/application/services
 */
import { ReturnMatchRefusedError } from '../../domain/exceptions/return-match-refused.error';
import { ReturnNotAttributedError } from '../../domain/exceptions/return-not-attributed.error';
import { ReturnRecordRefusedError } from '../../domain/exceptions/return-record-refused.error';
import { ReturnNotFoundError } from '../../domain/exceptions/return-not-found.error';
import { ReturnObservationMissingExternalIdError } from '../../domain/exceptions/return-observation-missing-external-id.error';
import { ReturnDownstreamTriggerValues } from '../../domain/types/return-trigger.types';
import type { IncomingReturn } from '../../domain/types/incoming-return.types';
import type { CreateReturnRecordInput } from '../../domain/types/return.types';
import type { UpsertReturnRecordInput } from '../../domain/types/return-upsert.types';
import { ReturnsService } from './returns.service';

const CONNECTION = '11111111-1111-1111-1111-111111111111';

const buildObservation = (overrides: Partial<IncomingReturn> = {}): IncomingReturn => ({
  externalReturnId: 'RET-1',
  externalOrderId: 'ORD-9',
  rawStatus: 'WAITING_FOR_PARCEL',
  createdAt: '2026-08-01T10:00:00.000Z',
  lines: [{ quantity: 2, reasonRaw: 'withdrawal' }],
  ...overrides,
});

describe('ReturnsService', () => {
  let service: ReturnsService;
  let repository: {
    upsertFromSource: jest.Mock;
    findById: jest.Mock;
    listOrphans: jest.Mock;
    countOrphans: jest.Mock;
    create: jest.Mock;
    findByExternalId: jest.Mock;
    listReturns: jest.Mock;
    countReturnsByBucket: jest.Mock;
    claimAttribution: jest.Mock;
    claimOrderLineResolution: jest.Mock;
    sumAdvisedByOrderLine: jest.Mock;
    findLine: jest.Mock;
    backfillResolvedCatalogIdentity: jest.Mock;
  };
  let identifierMapping: {
    getInternalId: jest.Mock;
    getOrCreateInternalId: jest.Mock;
    getExternalIds: jest.Mock;
  };
  let integrations: { getAdapter: jest.Mock; listCapabilityAdapters: jest.Mock };
  let lock: { acquire: jest.Mock; release: jest.Mock };

  const lastInput = (): UpsertReturnRecordInput => {
    const calls = repository.upsertFromSource.mock.calls as unknown[][];
    return calls[0][0] as UpsertReturnRecordInput;
  };

  /** Same shape as {@link lastInput}, for the #2372 `recordReturn` create path. */
  const lastCreateInput = (): CreateReturnRecordInput => {
    const calls = repository.create.mock.calls as unknown[][];
    return calls[0][0] as CreateReturnRecordInput;
  };

  beforeEach(() => {
    repository = {
      upsertFromSource: jest.fn().mockResolvedValue({ record: { id: 'ol_return_abc' } }),
      findById: jest.fn().mockResolvedValue(null),
      listOrphans: jest.fn().mockResolvedValue([]),
      countOrphans: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      findByExternalId: jest.fn(),
      listReturns: jest.fn().mockResolvedValue([]),
      countReturnsByBucket: jest.fn().mockResolvedValue({ total: 0, orphan: 0, attributed: 0 }),
      claimAttribution: jest.fn().mockResolvedValue(true),
      claimOrderLineResolution: jest.fn().mockResolvedValue(true),
      sumAdvisedByOrderLine: jest.fn().mockResolvedValue(new Map()),
      findLine: jest.fn(),
      backfillResolvedCatalogIdentity: jest.fn().mockResolvedValue(true),
    };
    identifierMapping = {
      getInternalId: jest.fn().mockResolvedValue('ol_order_abc'),
      getOrCreateInternalId: jest.fn(),
      getExternalIds: jest.fn().mockResolvedValue([]),
    };

    integrations = {
      getAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn().mockResolvedValue([]),
    };

    lock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
    };

    service = new ReturnsService(
      repository as never,
      identifierMapping as never,
      integrations as never,
      lock as never
    );
  });

  describe('upsertFromObservation', () => {
    it.each([undefined, '', '   '])(
      'should refuse an observation whose externalReturnId is %p, without touching the repository',
      async (externalReturnId) => {
        const observation = buildObservation();
        // The DTO types the field as required, so an adapter can only produce
        // this by ignoring its own contract — which is exactly the case the
        // refusal exists for.
        (observation as { externalReturnId: unknown }).externalReturnId = externalReturnId;

        await expect(service.upsertFromObservation(CONNECTION, observation)).rejects.toBeInstanceOf(
          ReturnObservationMissingExternalIdError
        );
        expect(repository.upsertFromSource).not.toHaveBeenCalled();
      }
    );

    it('should resolve the order with getInternalId and NEVER mint one', async () => {
      await service.upsertFromObservation(CONNECTION, buildObservation());

      expect(identifierMapping.getInternalId).toHaveBeenCalledWith('Order', 'ORD-9', CONNECTION);
      // getOrCreate would mint an internal id for an order OL has never
      // ingested, pointing every downstream trigger at a phantom.
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalled();
      expect(lastInput().internalOrderId).toBe('ol_order_abc');
    });

    it('should persist an unresolved order as an orphan and report attributed:false', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);

      const result = await service.upsertFromObservation(CONNECTION, buildObservation());

      expect(lastInput().internalOrderId).toBeNull();
      expect(result.attributed).toBe(false);
    });

    it('should not attempt a lookup when the source reports no order', async () => {
      const result = await service.upsertFromObservation(
        CONNECTION,
        buildObservation({ externalOrderId: null })
      );

      expect(identifierMapping.getInternalId).not.toHaveBeenCalled();
      expect(lastInput().internalOrderId).toBeNull();
      expect(result.attributed).toBe(false);
    });

    it('should carry a decline the source reported to the upsert when the channel says declined (#4624)', async () => {
      await service.upsertFromObservation(
        CONNECTION,
        buildObservation({ isDeclinedAtSource: true })
      );
      expect(lastInput().declinedAtSource).toBe(true);
    });

    it('should not claim a decline when the channel does not report one', async () => {
      await service.upsertFromObservation(CONNECTION, buildObservation());
      expect(lastInput().declinedAtSource).toBe(false);
    });

    it('should stamp origin source_ingested and map createdAt onto openedAt', async () => {
      await service.upsertFromObservation(CONNECTION, buildObservation());

      expect(lastInput().origin).toBe('source_ingested');
      expect(lastInput().openedAt).toEqual(new Date('2026-08-01T10:00:00.000Z'));
    });

    it('should degrade an unparseable createdAt to a null openedAt rather than throwing', async () => {
      await service.upsertFromObservation(
        CONNECTION,
        buildObservation({ createdAt: 'not a date' })
      );

      // The parcel is real regardless of how the source formatted its clock,
      // and openedAt is COALESCE-applied so a later observation can fill it in.
      expect(lastInput().openedAt).toBeNull();
    });

    it('should index lines by array order and map an unrecognised reason to other', async () => {
      await service.upsertFromObservation(
        CONNECTION,
        buildObservation({
          lines: [
            { quantity: 1, reasonRaw: 'defective', sku: 'SKU-A' },
            { quantity: 4, reasonRaw: 'BUYER_REGRET' },
          ],
        })
      );

      expect(lastInput().lines).toEqual([
        expect.objectContaining({
          lineIndex: 0,
          reason: 'defective',
          sku: 'SKU-A',
          quantityAdvised: 1,
        }),
        expect.objectContaining({ lineIndex: 1, reason: 'other', quantityAdvised: 4 }),
      ]);
    });

    it('should keep the source reason code and label, and the buyer comment as the note (#4624)', async () => {
      await service.upsertFromObservation(
        CONNECTION,
        buildObservation({
          lines: [
            {
              quantity: 1,
              reasonRaw: 'SIZE_TOO_SMALL',
              reasonLabel: 'Za mały rozmiar',
              buyerComment: 'Rozmiar M jest za mały',
            },
            { quantity: 1 },
          ],
        })
      );

      expect(lastInput().lines).toEqual([
        expect.objectContaining({
          reason: 'other',
          sourceReasonCode: 'SIZE_TOO_SMALL',
          sourceReasonLabel: 'Za mały rozmiar',
          note: 'Rozmiar M jest za mały',
        }),
        expect.objectContaining({ sourceReasonCode: null, sourceReasonLabel: null, note: null }),
      ]);
    });

    it('should carry the fields with no column of their own into rawPayload', async () => {
      await service.upsertFromObservation(
        CONNECTION,
        buildObservation({
          raw: { source: 'said this' },
          referenceNumber: 'RMA-7',
          isTerminalAtSource: true,
          marketplaceId: 'buyer-1',
          lines: [
            { quantity: 1, reasonRaw: 'withdrawal', unitPrice: 19.99, serialNumbers: ['S1'] },
          ],
        })
      );

      expect(lastInput().rawPayload).toEqual({
        raw: { source: 'said this' },
        referenceNumber: 'RMA-7',
        isTerminalAtSource: true,
        marketplaceId: 'buyer-1',
        lines: [{ lineIndex: 0, unitPrice: 19.99, serialNumbers: ['S1'] }],
      });
    });

    it('should store null rather than an empty document when the source said nothing extra', async () => {
      await service.upsertFromObservation(CONNECTION, buildObservation());

      expect(lastInput().rawPayload).toBeNull();
    });

    it('should never carry an OL-owned or Wave-2 field into the upsert input', async () => {
      await service.upsertFromObservation(CONNECTION, buildObservation());

      const header = lastInput() as unknown as Record<string, unknown>;
      for (const key of ['authorizedAt', 'declinedAt', 'closedAt']) {
        expect(header[key]).toBeUndefined();
      }
      const line = lastInput().lines[0] as unknown as Record<string, unknown>;
      for (const key of [
        'quantityReceived',
        'custodyState',
        'moneyState',
        'disposition',
        'resolvedOrderLineId',
      ]) {
        expect(line[key]).toBeUndefined();
      }
    });

    it('should let a connection-resolution failure surface rather than recording an orphan', async () => {
      // getInternalId reads the Connection to derive platformType, so it THROWS
      // when the connection is gone. On this path the connection exists by
      // construction, so a throw is a real failure the job must surface.
      identifierMapping.getInternalId.mockRejectedValue(new Error('ConnectionNotFound'));

      await expect(service.upsertFromObservation(CONNECTION, buildObservation())).rejects.toThrow(
        'ConnectionNotFound'
      );
      expect(repository.upsertFromSource).not.toHaveBeenCalled();
    });
  });

  describe('reads', () => {
    it('should delegate getReturn to the repository', async () => {
      await service.getReturn('ol_return_abc');
      expect(repository.findById).toHaveBeenCalledWith('ol_return_abc');
    });

    it('should delegate listOrphanReturns to the repository', async () => {
      await service.listOrphanReturns(25, 50);
      expect(repository.listOrphans).toHaveBeenCalledWith(25, 50);
    });

    it('should delegate countOrphanReturns to the repository', async () => {
      repository.countOrphans.mockResolvedValue(12);

      await expect(service.countOrphanReturns()).resolves.toBe(12);
    });
  });

  describe('assertAttributedForTrigger', () => {
    const orphan = { id: 'ol_return_abc', isOrphan: () => true };
    const attributed = { id: 'ol_return_abc', isOrphan: () => false };

    it.each(ReturnDownstreamTriggerValues)(
      'should refuse the %s trigger while the return is orphaned',
      async (trigger) => {
        repository.findById.mockResolvedValue(orphan);

        await expect(
          service.assertAttributedForTrigger('ol_return_abc', trigger)
        ).rejects.toBeInstanceOf(ReturnNotAttributedError);
      }
    );

    it('should name the refused trigger on the error so an operator can tell them apart', async () => {
      repository.findById.mockResolvedValue(orphan);

      await expect(
        service.assertAttributedForTrigger('ol_return_abc', 'restock')
      ).rejects.toMatchObject({ returnId: 'ol_return_abc', trigger: 'restock' });
    });

    it('should return the hydrated record when the return is attributed', async () => {
      repository.findById.mockResolvedValue(attributed);

      await expect(service.assertAttributedForTrigger('ol_return_abc', 'refund')).resolves.toBe(
        attributed
      );
    });

    it('should re-read the row rather than trusting a caller-held record', async () => {
      repository.findById.mockResolvedValue(attributed);

      await service.assertAttributedForTrigger('ol_return_abc', 'refund');

      expect(repository.findById).toHaveBeenCalledWith('ol_return_abc');
    });

    it('should distinguish a missing return from an orphaned one', async () => {
      repository.findById.mockResolvedValue(null);

      // Collapsing the two would tell an operator to attribute a return that does not
      // exist.
      await expect(
        service.assertAttributedForTrigger('ol_return_missing', 'invoice_correction')
      ).rejects.toBeInstanceOf(ReturnNotFoundError);
    });
  });

  describe('listReturns / countReturnsByBucket (#2334)', () => {
    it('should pass the filter, limit and offset through to the repository unchanged', async () => {
      const filter = { sourceConnectionId: CONNECTION, bucket: 'orphan' as const };

      await service.listReturns(filter, 25, 50);

      expect(repository.listReturns).toHaveBeenCalledWith(filter, 25, 50);
    });

    it('should report the bucket counts the repository read in one scan', async () => {
      repository.countReturnsByBucket.mockResolvedValue({ total: 7, orphan: 2, attributed: 5 });

      // `total === orphan + attributed` is a property of the single
      // FILTER-aggregate read, not something this service recomputes — asserted
      // so a future "helpful" recomputation here is caught.
      await expect(service.countReturnsByBucket({})).resolves.toEqual({
        total: 7,
        orphan: 2,
        attributed: 5,
      });
    });
  });

  describe('getReturnIngestionAvailability (#2334)', () => {
    const entry = (connectionId: string, supportedCapabilities: string[]) => ({
      connectionId,
      connection: { id: connectionId },
      adapter: undefined,
      metadata: { supportedCapabilities },
    });

    it('should report the connections whose adapter DECLARES ReturnSourceReader', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        entry('conn-a', ['OrderSource', 'ReturnSourceReader']),
        entry('conn-b', ['OrderSource']),
      ]);

      await expect(service.getReturnIngestionAvailability()).resolves.toEqual({
        configured: true,
        connectionIds: ['conn-a'],
      });
    });

    it('should report not-configured when no adapter declares the sub-capability', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([entry('conn-b', ['OrderSource'])]);

      await expect(service.getReturnIngestionAvailability()).resolves.toEqual({
        configured: false,
        connectionIds: [],
      });
    });

    it('should list lazily and include non-active connections', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([]);

      await service.getReturnIngestionAvailability();

      // `lazy` is what keeps this read adapter-free (no credential resolution);
      // `includeAllStatuses` stops a connection in `needs_reauth` — the one an
      // operator most needs told about — being silently omitted.
      expect(integrations.listCapabilityAdapters).toHaveBeenCalledWith({
        capability: 'OrderSource',
        lazy: true,
        includeAllStatuses: true,
      });
    });

    it('should THROW rather than report not-configured when discovery fails', async () => {
      integrations.listCapabilityAdapters.mockRejectedValue(new Error('registry down'));

      // Answering `configured: false` would state a falsehood about the
      // operator's setup on the very screen that exists to answer the question.
      await expect(service.getReturnIngestionAvailability()).rejects.toThrow('registry down');
    });
  });

  describe('getAuthorizeAvailability (#4624)', () => {
    const record = (overrides: Record<string, unknown> = {}): never =>
      ({
        id: 'ol_return_abc',
        sourceConnectionId: CONNECTION,
        externalReturnId: 'RET-1',
        origin: 'source_ingested',
        ...overrides,
      }) as never;

    it('should always offer it on a return an operator recorded', async () => {
      await expect(
        service.getAuthorizeAvailability(record({ origin: 'operator_authored' }))
      ).resolves.toEqual({
        supported: true,
        reason: null,
      });
      expect(integrations.getAdapter).not.toHaveBeenCalled();
    });

    it('should offer it when the source can approve a request, and refuse when it cannot', async () => {
      integrations.getAdapter.mockResolvedValueOnce({
        metadata: { supportedCapabilities: ['OrderSource', 'ReturnAuthorizer'] },
      });
      await expect(service.getAuthorizeAvailability(record())).resolves.toEqual({
        supported: true,
        reason: null,
      });

      integrations.getAdapter.mockResolvedValueOnce({
        metadata: { supportedCapabilities: ['OrderSource'] },
      });
      await expect(service.getAuthorizeAvailability(record())).resolves.toEqual({
        supported: false,
        reason: 'source-declares-no-authorize',
      });
    });

    it('should refuse a source return with no id to name', async () => {
      await expect(
        service.getAuthorizeAvailability(record({ externalReturnId: ' ' }))
      ).resolves.toEqual({
        supported: false,
        reason: 'no-source-return-id',
      });
    });
  });

  describe('findConnectionsWithoutItemReturn (#4695)', () => {
    it('should name only the channels that do not ask, and read each manifest once', async () => {
      integrations.getAdapter.mockImplementation((id: string) =>
        id === 'conn-broken'
          ? Promise.reject(new Error('unknown connection'))
          : Promise.resolve({
              metadata: id === 'conn-inpost' ? { asksComplaintItemReturn: false } : {},
            })
      );
      const silent = await service.findConnectionsWithoutItemReturn([
        'conn-inpost',
        'conn-allegro',
        'conn-broken',
        'conn-inpost',
      ]);
      expect([...silent]).toEqual(['conn-inpost']);
      expect(integrations.getAdapter).toHaveBeenCalledTimes(3);
    });
  });

  describe('getDeclineAvailability (#2334)', () => {
    const record = (overrides: Record<string, unknown> = {}): never =>
      ({
        id: 'ol_return_abc',
        sourceConnectionId: CONNECTION,
        externalReturnId: 'RET-1',
        ...overrides,
      }) as never;

    it.each([null, '', '   '])(
      'should refuse a return whose externalReturnId is %p without asking the registry',
      async (externalReturnId) => {
        await expect(service.getDeclineAvailability(record({ externalReturnId }))).resolves.toEqual(
          { supported: false, reason: 'no-source-return-id' }
        );

        expect(integrations.getAdapter).not.toHaveBeenCalled();
      }
    );

    it('should refuse when the platform declares no ReturnDecliner', async () => {
      integrations.getAdapter.mockResolvedValue({
        metadata: { supportedCapabilities: ['OrderSource', 'ReturnSourceReader'] },
      });

      await expect(service.getDeclineAvailability(record())).resolves.toEqual({
        supported: false,
        reason: 'source-declares-no-decline',
      });
    });

    it('should allow when the platform declares ReturnDecliner', async () => {
      integrations.getAdapter.mockResolvedValue({
        metadata: { supportedCapabilities: ['OrderSource', 'ReturnDecliner'] },
      });

      await expect(service.getDeclineAvailability(record())).resolves.toEqual({
        supported: true,
        reason: null,
      });
    });

    it('should report SUPPORTED when the adapter metadata cannot be resolved', async () => {
      integrations.getAdapter.mockRejectedValue(new Error('connection disabled'));

      // An unknown is not a "no". Reporting `false` would render a permanently
      // disabled button captioned "this source does not support decline" — a
      // false claim about the operator's configuration with no path back —
      // whereas allowing the attempt costs one request that fails with the
      // specific, actionable reason.
      await expect(service.getDeclineAvailability(record())).resolves.toEqual({
        supported: true,
        reason: null,
      });
    });
  });

  describe('matchOrphanToOrder', () => {
    const matchInput = {
      returnId: 'ol_return_orphan',
      internalOrderId: 'ol_order_target',
      actorUserId: 'user-7',
    };

    const orphan = (internalOrderId: string | null = null) =>
      ({ id: 'ol_return_orphan', isOrphan: () => internalOrderId === null }) as never;

    it('should raise ReturnNotFoundError when the return does not exist', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(service.matchOrphanToOrder(matchInput)).rejects.toBeInstanceOf(
        ReturnNotFoundError
      );
      expect(repository.claimAttribution).not.toHaveBeenCalled();
    });

    it('should refuse a return that is already attributed', async () => {
      repository.findById.mockResolvedValue(orphan('ol_order_other'));

      const error = await service.matchOrphanToOrder(matchInput).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ReturnMatchRefusedError);
      expect((error as ReturnMatchRefusedError).reason).toBe('already-attributed');
      expect(repository.claimAttribution).not.toHaveBeenCalled();
    });

    it('should refuse an order OpenLinker has never ingested', async () => {
      repository.findById.mockResolvedValue(orphan());
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const error = await service.matchOrphanToOrder(matchInput).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ReturnMatchRefusedError);
      expect((error as ReturnMatchRefusedError).reason).toBe('unknown-order');
      expect(repository.claimAttribution).not.toHaveBeenCalled();
    });

    it("should accept a mapping on ANY connection, not only the return's own", async () => {
      repository.findById
        .mockResolvedValueOnce(orphan())
        .mockResolvedValueOnce(orphan('ol_order_target'));
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'ORD-1',
          connectionId: 'some-other-connection',
          platformType: 'x',
          entityType: 'Order',
        },
      ]);

      await expect(service.matchOrphanToOrder(matchInput)).resolves.toBeDefined();
      expect(repository.claimAttribution).toHaveBeenCalled();
    });

    it('should record operator provenance on the claim', async () => {
      repository.findById
        .mockResolvedValueOnce(orphan())
        .mockResolvedValueOnce(orphan('ol_order_target'));
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ORD-1', connectionId: CONNECTION, platformType: 'x', entityType: 'Order' },
      ]);

      await service.matchOrphanToOrder(matchInput);

      expect(repository.claimAttribution).toHaveBeenCalledWith(
        'ol_return_orphan',
        'ol_order_target',
        { at: expect.any(Date), actorUserId: 'user-7' }
      );
    });

    it('should report a lost claim race as already-attributed, never as a failure', async () => {
      repository.findById.mockResolvedValue(orphan());
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ORD-1', connectionId: CONNECTION, platformType: 'x', entityType: 'Order' },
      ]);
      repository.claimAttribution.mockResolvedValue(false);

      const error = await service.matchOrphanToOrder(matchInput).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ReturnMatchRefusedError);
      expect((error as ReturnMatchRefusedError).reason).toBe('already-attributed');
    });
  });

  describe('recordReturn', () => {
    const line = {
      sku: 'SKU-1',
      name: 'Widget',
      reason: 'other' as const,
      quantityAdvised: 2,
      note: null,
    };
    const recordInput = {
      internalOrderId: 'ol_order_target',
      sourceConnectionId: CONNECTION,
      lines: [line],
      actorUserId: 'user-7',
    };

    beforeEach(() => {
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ORD-77', connectionId: CONNECTION, platformType: 'x', entityType: 'Order' },
      ]);
      repository.create.mockResolvedValue({ id: 'ol_return_new', lines: [] });
    });

    it.each([
      ['no-lines', { lines: [] }],
      ['invalid-quantity', { lines: [{ ...line, quantityAdvised: 0 }] }],
      ['invalid-quantity', { lines: [{ ...line, quantityAdvised: 1.5 }] }],
      ['invalid-quantity', { lines: [{ ...line, quantityAdvised: -3 }] }],
    ])('should refuse with %s', async (reason, overrides) => {
      const error = await service
        .recordReturn({ ...recordInput, ...overrides })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ReturnRecordRefusedError);
      expect((error as ReturnRecordRefusedError).reason).toBe(reason);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('should record a complaint with a 14-day deemed-accepted deadline (#4624 E4)', async () => {
      const before = Date.now();
      await service.recordReturn({ ...recordInput, complaint: { customerWants: 'exchange' } });
      const arg = (repository.create.mock.calls as unknown[][])[0][0] as {
        complaint: { deadlineAt: Date; deadlineEffect: string; customerWants: string };
      };
      expect(arg.complaint).toMatchObject({
        deadlineEffect: 'deemed-accepted',
        customerWants: 'exchange',
      });
      const days = (arg.complaint.deadlineAt.getTime() - before) / 86_400_000;
      expect(days).toBeGreaterThanOrEqual(14);
      expect(days).toBeLessThan(14.01);
    });

    describe('with the order lines (#4624)', () => {
      const orderLines = [
        {
          id: 'item-1',
          quantity: 1,
          price: 42,
          sku: 'SKU-1',
          name: 'Sylveco krem',
          productId: 'ol_product_1',
        },
      ];

      it('should resolve the line to its order line and take the order line name when none was typed', async () => {
        repository.create.mockImplementation((input: { lines: Array<{ lineIndex: number }> }) =>
          Promise.resolve({
            id: 'ol_return_new',
            lines: input.lines.map((l) => ({ id: `line-${l.lineIndex}`, lineIndex: l.lineIndex })),
          })
        );

        await service.recordReturn({
          ...recordInput,
          lines: [{ ...line, name: null, quantityAdvised: 1 }],
          resolvableOrderLines: orderLines,
        });

        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ lines: [expect.objectContaining({ name: 'Sylveco krem' })] })
        );
        expect(repository.claimOrderLineResolution).toHaveBeenCalledWith('line-0', 'item-1', {
          productId: 'ol_product_1',
          variantId: undefined,
        });
      });

      it('should refuse a return of more units than were sold', async () => {
        repository.sumAdvisedByOrderLine.mockResolvedValue(new Map([['item-1', 1]]));

        const error = await service
          .recordReturn({
            ...recordInput,
            lines: [{ ...line, quantityAdvised: 1 }],
            resolvableOrderLines: orderLines,
          })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ReturnRecordRefusedError);
        expect((error as ReturnRecordRefusedError).reason).toBe('over-returned');
        expect(repository.create).not.toHaveBeenCalled();
      });

      it('should record it anyway when the operator acknowledges the over-return', async () => {
        repository.sumAdvisedByOrderLine.mockResolvedValue(new Map([['item-1', 1]]));

        await service.recordReturn({
          ...recordInput,
          lines: [{ ...line, quantityAdvised: 1 }],
          resolvableOrderLines: orderLines,
          acknowledgeOverReturn: true,
        });

        expect(repository.create).toHaveBeenCalled();
        expect(repository.sumAdvisedByOrderLine).not.toHaveBeenCalled();
      });

      it('should hold the per-order lock across the cap check, the insert and the line resolution when lines resolve', async () => {
        const order: string[] = [];
        lock.acquire.mockImplementation((key: string) => {
          order.push(`acquire:${key}`);
          return Promise.resolve('lock-token');
        });
        lock.release.mockImplementation(() => {
          order.push('release');
          return Promise.resolve(true);
        });
        repository.sumAdvisedByOrderLine.mockImplementation(() => {
          order.push('sum');
          return Promise.resolve(new Map());
        });
        repository.create.mockImplementation((input: { lines: Array<{ lineIndex: number }> }) => {
          order.push('create');
          return Promise.resolve({
            id: 'ol_return_new',
            lines: input.lines.map((l) => ({ id: `line-${l.lineIndex}`, lineIndex: l.lineIndex })),
          });
        });
        repository.claimOrderLineResolution.mockImplementation(() => {
          order.push('claim');
          return Promise.resolve(true);
        });

        await service.recordReturn({
          ...recordInput,
          lines: [{ ...line, quantityAdvised: 1 }],
          resolvableOrderLines: orderLines,
        });

        expect(order).toEqual([
          'acquire:return:create:order:ol_order_target',
          'sum',
          'create',
          'claim',
          'release',
        ]);
      });

      it('should refuse as contended and write nothing when another record of the same order holds the lock', async () => {
        lock.acquire.mockResolvedValue(null);

        const error = await service
          .recordReturn({
            ...recordInput,
            lines: [{ ...line, quantityAdvised: 1 }],
            resolvableOrderLines: orderLines,
          })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ReturnRecordRefusedError);
        expect((error as ReturnRecordRefusedError).reason).toBe('contended');
        expect(repository.sumAdvisedByOrderLine).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
        expect(lock.release).not.toHaveBeenCalled();
      });

      it('should release the lock when the cap refuses the return', async () => {
        repository.sumAdvisedByOrderLine.mockResolvedValue(new Map([['item-1', 1]]));

        await service
          .recordReturn({
            ...recordInput,
            lines: [{ ...line, quantityAdvised: 1 }],
            resolvableOrderLines: orderLines,
          })
          .catch(() => undefined);

        expect(lock.release).toHaveBeenCalledWith(
          'return:create:order:ol_order_target',
          'lock-token'
        );
      });
    });

    it('should refuse an order OpenLinker has never ingested', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const error = await service.recordReturn(recordInput).catch((e: unknown) => e);

      expect((error as ReturnRecordRefusedError).reason).toBe('unknown-order');
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('should refuse an order that does not map on the named connection', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'ORD-77',
          connectionId: 'a-different-connection',
          platformType: 'x',
          entityType: 'Order',
        },
      ]);

      const error = await service.recordReturn(recordInput).catch((e: unknown) => e);

      expect((error as ReturnRecordRefusedError).reason).toBe('order-not-on-connection');
      expect(repository.create).not.toHaveBeenCalled();
    });

    describe('line removed by an order edit (E-14)', () => {
      const orderLines = {
        removedByEdit: [{ sku: 'SKU-1', name: 'Widget' }],
        live: [{ sku: 'SKU-2', name: 'Gadget' }],
      };

      it('should refuse a line an order edit lowered to quantity 0 (E-14)', async () => {
        const error = await service
          .recordReturn({ ...recordInput, orderLines })
          .catch((e: unknown) => e);

        expect((error as ReturnRecordRefusedError).reason).toBe('line-removed-by-edit');
        expect((error as ReturnRecordRefusedError).message).toContain('Widget');
        expect(repository.create).not.toHaveBeenCalled();
      });

      it('should accept a line that is still live after the edit (E-14)', async () => {
        await service.recordReturn({
          ...recordInput,
          lines: [{ ...line, sku: 'SKU-2', name: 'Gadget' }],
          orderLines,
        });

        expect(repository.create).toHaveBeenCalledTimes(1);
      });

      it('should leave an unknown sku unchanged (E-14)', async () => {
        await service.recordReturn({
          ...recordInput,
          lines: [{ ...line, sku: 'SKU-NOPE', name: 'Mystery' }],
          orderLines,
        });

        expect(repository.create).toHaveBeenCalledTimes(1);
      });

      it('should accept the line when a live line shares its identity (E-14)', async () => {
        await service.recordReturn({
          ...recordInput,
          orderLines: { ...orderLines, live: [{ sku: 'SKU-1', name: 'Widget' }] },
        });

        expect(repository.create).toHaveBeenCalledTimes(1);
      });
    });

    it('should create an operator-authored return with NO synthesised external id', async () => {
      await service.recordReturn(recordInput);

      const created = lastCreateInput();
      expect(created.origin).toBe('operator_authored');
      // Never synthesised: the row must not claim a source it has not got.
      expect(created.externalReturnId).toBeNull();
      // Derived from the winning mapping, never operator-typed.
      expect(created.externalOrderId).toBe('ORD-77');
      expect(created.internalOrderId).toBe('ol_order_target');
      expect(created.openedAt).toBeInstanceOf(Date);
      // Recording and authorizing are TWO acts — `return.authorize` has a job.
      expect(created.authorizedAt).toBeNull();
      expect(created.declinedAt).toBeNull();
      expect(created.closedAt).toBeNull();
      expect(created.rawStatus).toBeNull();
      expect(created.rawPayload).toBeNull();
    });

    it('should assign line indexes by position and carry no source provenance', async () => {
      await service.recordReturn({
        ...recordInput,
        lines: [line, { ...line, sku: 'SKU-2', quantityAdvised: 1 }],
      });

      const created = lastCreateInput();
      expect(created.lines).toHaveLength(2);
      expect(created.lines.map((l) => l.lineIndex)).toEqual([0, 1]);
      for (const persisted of created.lines) {
        expect(persisted.externalLineId).toBeNull();
        expect(persisted.offerId).toBeNull();
        expect(persisted.resolvedOrderLineId).toBeNull();
      }
    });
  });

  describe('resolveOrderLinesForReturn (#3171 review — offerId axis threading)', () => {
    const returnLine = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
      id: 'ol_return_line_1',
      lineIndex: 0,
      sku: null,
      offerId: 'offer-abc',
      resolvedOrderLineId: null,
      resolvedProductId: null,
      resolvedVariantId: null,
      ...over,
    });

    // Allegro's return payload carries no SKU, only `offerId` — so a service
    // that only forwarded `line.sku` into the resolver would leave every
    // Allegro return line on the price-alone branch. This pins that
    // `ReturnLine.offerId` is threaded through.
    it('should thread the persisted offerId into the resolver, not just sku', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [returnLine()],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
      ]);

      expect(summary.resolved).toBe(1);
      expect(repository.claimOrderLineResolution).toHaveBeenCalledWith('ol_return_line_1', 'oi_1', {
        productId: undefined,
        variantId: undefined,
      });
    });

    it("should thread the resolved order line's catalogue identity into the claim (#3450)", async () => {
      const record = {
        id: 'ol_return_1',
        lines: [returnLine()],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      await service.resolveOrderLinesForReturn('ol_return_1', [
        {
          id: 'oi_1',
          quantity: 1,
          price: 100,
          sku: 'offer-abc',
          productId: 'ol_product_1',
          variantId: 'ol_variant_1',
        },
      ]);

      expect(repository.claimOrderLineResolution).toHaveBeenCalledWith('ol_return_line_1', 'oi_1', {
        productId: 'ol_product_1',
        variantId: 'ol_variant_1',
      });
    });

    it('should skip a line whose resolvedOrderLineId is already set, without touching the row', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [returnLine({ resolvedOrderLineId: 'oi_already' })],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
      ]);

      expect(summary.alreadyResolved).toBe(1);
      expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
    });

    it('should backfill catalogue identity onto an already-resolved legacy line (#3450)', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [
          returnLine({
            resolvedOrderLineId: 'oi_1',
            resolvedProductId: null,
            resolvedVariantId: null,
          }),
        ],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        {
          id: 'oi_1',
          quantity: 1,
          price: 100,
          sku: 'offer-abc',
          productId: 'ol_product_1',
          variantId: 'ol_variant_1',
        },
      ]);

      expect(summary.alreadyResolved).toBe(1);
      expect(summary.catalogIdentityBackfilled).toBe(1);
      expect(repository.backfillResolvedCatalogIdentity).toHaveBeenCalledWith('ol_return_line_1', {
        productId: 'ol_product_1',
        variantId: 'ol_variant_1',
      });
      // The already-resolved order line, never a re-derived match — a
      // re-ingested order could otherwise resolve this legacy line onto a
      // DIFFERENT order line than the one it was originally attributed to.
      expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
    });

    it('should not attempt a backfill when the already-resolved order line no longer exists in the snapshot (#3450)', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [
          returnLine({
            resolvedOrderLineId: 'oi_vanished',
            resolvedProductId: null,
            resolvedVariantId: null,
          }),
        ],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
      ]);

      expect(summary.alreadyResolved).toBe(1);
      expect(summary.catalogIdentityBackfilled).toBe(0);
      expect(repository.backfillResolvedCatalogIdentity).not.toHaveBeenCalled();
    });

    it('should not touch a line whose catalogue identity is already backfilled', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [
          returnLine({
            resolvedOrderLineId: 'oi_1',
            resolvedProductId: 'ol_product_1',
            resolvedVariantId: 'ol_variant_1',
          }),
        ],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        {
          id: 'oi_1',
          quantity: 1,
          price: 100,
          sku: 'offer-abc',
          productId: 'ol_product_1',
          variantId: 'ol_variant_1',
        },
      ]);

      expect(summary.catalogIdentityBackfilled).toBe(0);
      expect(repository.backfillResolvedCatalogIdentity).not.toHaveBeenCalled();
    });

    it('should report ambiguous rather than pick when two order lines share the offerId and price', async () => {
      const record = {
        id: 'ol_return_1',
        lines: [returnLine()],
        rawPayload: null,
      };
      repository.findById.mockResolvedValue(record);

      const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
        { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
        { id: 'oi_2', quantity: 1, price: 100, sku: 'offer-abc' },
      ]);

      expect(summary.unresolved).toEqual({ ambiguous: 1 });
      expect(summary.skipped).toBeNull();
      expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
    });

    // #3171 review, SUGGESTION 4: three arms used to return an all-zero summary
    // that a caller holding only that summary could not tell apart from "every
    // line was examined and none resolved". The reason is now named.
    describe('skipped (a pass that examined no line says so)', () => {
      it('should report unknown-return when the id resolves to no row', async () => {
        repository.findById.mockResolvedValue(null);

        const summary = await service.resolveOrderLinesForReturn('ol_return_missing', [
          { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
        ]);

        expect(summary.skipped).toBe('unknown-return');
        expect(summary.resolved).toBe(0);
        expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
      });

      it('should report no-order-lines when the caller supplied no candidates', async () => {
        repository.findById.mockResolvedValue({
          id: 'ol_return_1',
          lines: [returnLine()],
          rawPayload: null,
        });

        const summary = await service.resolveOrderLinesForReturn('ol_return_1', []);

        expect(summary.skipped).toBe('no-order-lines');
        expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
      });

      it('should report no-return-lines when the return itself carries none', async () => {
        repository.findById.mockResolvedValue({
          id: 'ol_return_1',
          lines: [],
          rawPayload: null,
        });

        const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
          { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
        ]);

        expect(summary.skipped).toBe('no-return-lines');
        expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
      });

      // The discriminator is only worth anything if it is absent on the path
      // that DID look. A resolved pass must never carry a skip reason.
      it('should leave skipped null when at least one line was examined', async () => {
        repository.findById.mockResolvedValue({
          id: 'ol_return_1',
          lines: [returnLine()],
          rawPayload: null,
        });

        const summary = await service.resolveOrderLinesForReturn('ol_return_1', [
          { id: 'oi_1', quantity: 1, price: 100, sku: 'offer-abc' },
        ]);

        expect(summary.skipped).toBeNull();
        expect(summary.resolved).toBe(1);
      });
    });
  });

  describe('suggest / confirm an order line for a return line (#3933)', () => {
    const orderLines = [
      { id: 'l1', quantity: 1, price: 100, sku: 'KUB', productId: 'p', variantId: 'v1' },
      { id: 'l2', quantity: 1, price: 80, sku: 'KUB', productId: 'p', variantId: 'v1' },
    ];
    const found = {
      line: { id: 'rl-1', lineIndex: 0, sku: 'KUB', offerId: null, resolvedOrderLineId: null },
      record: { rawPayload: null },
    };

    it('should suggest a candidate without writing anything', async () => {
      repository.findLine.mockResolvedValue(found);

      const result = await service.suggestOrderLineForReturnLine('rl-1', orderLines);

      expect(result.candidates).toHaveLength(2);
      expect(result.suggestedOrderLineId).toBe('l1');
      expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
    });

    it('should claim the confirmed line through the fill-in-when-empty claim', async () => {
      repository.findLine.mockResolvedValue(found);

      await expect(
        service.confirmOrderLineForReturnLine('rl-1', 'l2', orderLines)
      ).resolves.toEqual({ claimed: true, known: true });
      expect(repository.claimOrderLineResolution).toHaveBeenCalledWith('rl-1', 'l2', {
        productId: 'p',
        variantId: 'v1',
      });
    });

    it('should refuse a line that is not on the order without claiming', async () => {
      repository.findLine.mockResolvedValue(found);

      await expect(
        service.confirmOrderLineForReturnLine('rl-1', 'zzz', orderLines)
      ).resolves.toEqual({ claimed: false, known: false });
      expect(repository.claimOrderLineResolution).not.toHaveBeenCalled();
    });

    it('should report claimed false when the line was already resolved', async () => {
      repository.findLine.mockResolvedValue(found);
      repository.claimOrderLineResolution.mockResolvedValue(false);

      await expect(
        service.confirmOrderLineForReturnLine('rl-1', 'l1', orderLines)
      ).resolves.toEqual({ claimed: false, known: true });
    });
  });
});
