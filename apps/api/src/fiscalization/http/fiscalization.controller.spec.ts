/**
 * FiscalizationController unit tests (#1908)
 *
 * Covers the three endpoints with the orders and fiscalization SERVICE seams
 * mocked - never a repository port.
 *
 * Two behaviours here are contract, not convenience, and are asserted as such:
 * the deterministic default idempotency key (which is what makes a double click
 * harmless), and the fact that a FAILED registration comes back as a 200 body
 * rather than an exception (an indeterminate outcome must stay visible, and the
 * caller needs the record id to reconcile against).
 *
 * @module apps/api/src/fiscalization/http
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import { SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN } from '@openlinker/core/sales-documents';
import { CONNECTION_PORT_TOKEN } from '@openlinker/core/identifier-mapping';
import { Test } from '@nestjs/testing';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  FISCAL_REGISTRATION_SERVICE_TOKEN,
  FiscalReconcileCheckFailedException,
  FiscalReconcileOutcomeValues,
  FiscalRegistrationNotInDoubtException,
  FiscalRegistrationRecord,
  FiscalRegistrationRecordNotFoundException,
  OrderAlreadyRegisteredException,
} from '@openlinker/core/fiscalization';
import type { IFiscalRegistrationService } from '@openlinker/core/fiscalization';
import {
  ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  OrderRecord,
} from '@openlinker/core/orders';
import type { IOrderRecordService } from '@openlinker/core/orders';
import 'reflect-metadata';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { FiscalizationController } from './fiscalization.controller';
import type { RegisterFiscalTransactionRequestDto } from './dto/register-fiscal-transaction-request.dto';

const NOW = new Date('2026-08-14T10:00:00.000Z');
const CONNECTION_ID = '00000000-0000-0000-0000-0000000019a8';
const ORDER_ID = 'ol_order_1';

function orderRecord(
  items: Record<string, unknown>[] = [
    { id: 'li_1', productId: 'p_1', quantity: 1, price: 100, name: 'Widget' },
  ],
): OrderRecord {
  return new OrderRecord(
    ORDER_ID,
    'cust_1',
    'conn_src',
    null,
    {
      id: ORDER_ID,
      status: 'processing',
      items,
      totals: {
        subtotal: 100,
        tax: 0,
        shipping: 0,
        total: 100,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
      // `orderFromReadySnapshot` refuses a snapshot with no usable address (see
      // the note on `rehydrateOrder`), so the fixture carries one.
      billingAddress: {
        firstName: 'Jan',
        lastName: 'Kowalski',
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '61-001',
        country: 'PL',
      },
      createdAt: '2026-08-10T08:00:00.000Z',
      updatedAt: '2026-08-11T09:30:00.000Z',
    },
    [],
    'ready',
    NOW,
    NOW,
  );
}

function registrationRecord(
  overrides: Partial<{
    status: 'pending' | 'registering' | 'registered' | 'failed';
    failureMode: 'rejected' | 'in-doubt' | null;
    failureReason: string | null;
    leaseExpiresAt: Date | null;
  }> = {},
): FiscalRegistrationRecord {
  return new FiscalRegistrationRecord(
    '11111111-1111-1111-1111-111111111111',
    CONNECTION_ID,
    ORDER_ID,
    'provider-a',
    `fiscal:${CONNECTION_ID}:${ORDER_ID}`,
    overrides.status ?? 'registered',
    'p-1',
    'd-1',
    's-1',
    NOW,
    { someRegimeKey: 'value' },
    [],
    overrides.failureMode ?? null,
    overrides.failureReason ?? null,
    'internal diagnostic that must never be exposed',
    overrides.leaseExpiresAt ?? null,
    NOW,
    NOW,
  );
}

describe('FiscalizationController', () => {
  let controller: FiscalizationController;
  let service: jest.Mocked<IFiscalRegistrationService>;
  let orders: jest.Mocked<Pick<IOrderRecordService, 'getOrderRecord' | 'markSalesDocumentBlock'>>;
  let documentEmails: { sendReceiptEmail: jest.Mock };
  let integrations: { getCapabilityAdapter: jest.Mock };

  beforeEach(async () => {
    service = {
      register: jest.fn(),
      requestRegistration: jest.fn().mockResolvedValue({
        orderId: ORDER_ID,
        connectionId: CONNECTION_ID,
        idempotencyKey: `fiscal:${CONNECTION_ID}:${ORDER_ID}`,
        jobId: 'job-1',
        redrivenFromDead: false,
      }),
      assertRegistrable: jest.fn(),
      getRegistrationProgress: jest.fn(),
      getByOrderId: jest.fn(),
      getByOrderIds: jest.fn().mockResolvedValue([]),
      listRecentByConnectionId: jest.fn().mockResolvedValue([]),
      getById: jest.fn(),
      reconcileInDoubt: jest.fn(),
      getInFlightRegistration: jest.fn().mockResolvedValue(null),
      listRegistrationsKeyset: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    };
    orders = {
      getOrderRecord: jest.fn(),
      markSalesDocumentBlock: jest.fn().mockResolvedValue(undefined),
    };

    documentEmails = { sendReceiptEmail: jest.fn() };
    integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue({}) };

    const moduleRef = await Test.createTestingModule({
      controllers: [FiscalizationController],
      providers: [
        { provide: SALES_SPACE_SCOPE_SERVICE_TOKEN, useValue: singleSalesSpaceScopeService() },
        { provide: FISCAL_REGISTRATION_SERVICE_TOKEN, useValue: service },
        { provide: ORDER_RECORD_SERVICE_TOKEN, useValue: orders },
        {
          provide: CONNECTION_PORT_TOKEN,
          useValue: { get: jest.fn().mockResolvedValue({ config: {} }) },
        },
        { provide: ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN, useValue: documentEmails },
        {
          provide: ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
          useValue: { resolveForDocuments: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: INTEGRATIONS_SERVICE_TOKEN, useValue: integrations },
        {
          provide: SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
          useValue: { getGiftDocumentForm: jest.fn().mockResolvedValue({ form: 'technical-cent', source: 'default' }) },
        },
      ],
    }).compile();

    controller = moduleRef.get(FiscalizationController);
  });

  describe('authorization', () => {
    it('should gate both writes to admin and both reads to admin/operator/viewer', () => {
      expect(Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.register)).toEqual([
        'admin',
      ]);
      expect(
        Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.reconcile),
      ).toEqual(['admin']);
      // #2413: the reads were `@AnyRole()`. They now name the three roles
      // explicitly — behaviourally identical for every user who exists today,
      // and excluding the `packer` role by construction. A fiscal registration
      // is the same class of object as the invoicing reads that issue narrowed.
      expect(
        Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.listForOrder),
      ).toEqual(['admin', 'operator', 'viewer']);
      expect(
        Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.getRegistrationProgress),
      ).toEqual(['admin', 'operator', 'viewer']);
      // The invariant, spelled out: it is the ABSENCE of `packer` that matters,
      // not the presence of the other three.
      expect(
        Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.listForOrder),
      ).not.toContain('packer');
    });
  });

  describe('POST /fiscal-registrations', () => {
    it('should default the exactly-once key deterministically per (connection, order)', async () => {
      // This is what makes a double click harmless without the client having to
      // remember to send a key.
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(service.requestRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `fiscal:${CONNECTION_ID}:${ORDER_ID}` }),
        expect.anything(),
      );
    });

    it('should mint its own key even if a caller smuggles one into the body', async () => {
      // The regression this pins: a caller-chosen key misses the
      // `(connectionId, idempotencyKey)` read gate, inserts a second row, wins its
      // claim and calls the provider again - the same sale registered twice. The
      // field is off the request DTO (so `forbidNonWhitelisted` 400s it at the
      // pipe), and the controller must not read one even if it arrives.
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({
        connectionId: CONNECTION_ID,
        orderId: ORDER_ID,
        idempotencyKey: 'retry-1',
      } as unknown as RegisterFiscalTransactionRequestDto);

      expect(service.requestRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: `fiscal:${CONNECTION_ID}:${ORDER_ID}` }),
        expect.anything(),
      );
    });

    it('should 409 when the order already carries a blocking registration', async () => {
      // The service refuses a second ORIGINATING registration; the operator needs
      // that as a conflict naming the blocking record, not a 500.
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      service.requestRegistration.mockRejectedValue(
        new OrderAlreadyRegisteredException(
          ORDER_ID,
          'conn-other',
          CONNECTION_ID,
          'registered',
          'rec-first',
        ),
      );

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should name the blocking receipt by code and record (#3865)', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      service.requestRegistration.mockRejectedValue(
        new OrderAlreadyRegisteredException(
          ORDER_ID,
          'conn-other',
          CONNECTION_ID,
          'registered',
          'rec-first',
        ),
      );

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toMatchObject({
        response: {
          code: 'ORDER_ALREADY_HAS_FISCAL_RECEIPT',
          registeringConnectionId: 'conn-other',
          blockingRecordId: 'rec-first',
        },
      });
    });

    it('should clear the persisted block reason once the registration is accepted (#3646)', async () => {
      // Without this, `trigger-model-manual` outlived the receipt it described
      // and every surface kept saying no document was made.
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(orders.markSalesDocumentBlock).toHaveBeenCalledWith(ORDER_ID, null, {
        action: 'preserve',
      });
    });

    it('should still accept the registration when clearing the block fails (#3646)', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      orders.markSalesDocumentBlock.mockRejectedValue(new Error('db down'));

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).resolves.toBeDefined();
    });

    it('should leave the block alone when the registration is refused (#3646)', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      service.requestRegistration.mockRejectedValue(
        new OrderAlreadyRegisteredException(
          ORDER_ID,
          'conn-other',
          CONNECTION_ID,
          'registered',
          'rec-first',
        ),
      );

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(orders.markSalesDocumentBlock).not.toHaveBeenCalled();
    });

    it('should compose the sale lines server-side from the order snapshot', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(service.requestRegistration).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: ORDER_ID,
          currency: 'PLN',
          totalGross: 100,
          // `objectContaining` does NOT recurse into an array, so this literal is
          // compared strictly: every field the composer emits has to be listed.
          // `productId` is one of them - a declared optional on
          // `FiscalTransactionLine`, carried from `OrderItem.productId` so a
          // caller can tie a registered receipt back to the product it sold.
          lines: [
            {
              name: 'Widget',
              productId: 'p_1',
              quantity: 1,
              unitPriceGross: 100,
              taxRate: '',
              sku: null,
            },
          ],
        }),
        expect.anything(),
      );
    });

    it('should take 0.01 from a paid line for a gift when the connection chose show and the adapter refuses zero (#3930)', async () => {
      const giftRecord = orderRecord([
        { id: 'li_1', productId: 'p_1', quantity: 1, price: 100, name: 'Widget' },
        { id: 'g1', productId: 'p_g', quantity: 1, price: 0, name: 'Gift', gift: { source: 'channel' } },
      ]);
      orders.getOrderRecord.mockResolvedValue(giftRecord);
      const connectionPort = controller['connectionPort'] as unknown as { get: jest.Mock };
      connectionPort.get.mockResolvedValue({ config: { giftOnDocuments: { form: 'show-zero' } } });
      integrations.getCapabilityAdapter.mockResolvedValue({ acceptsZeroValueLine: () => false });

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(CONNECTION_ID, 'Fiscalization');
      const cmd = service.requestRegistration.mock.calls[0][0];
      expect(cmd.lines).toHaveLength(2);
      expect(cmd.lines[1].unitPriceGross).toBeCloseTo(0.01);
      const total = cmd.lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(total).toBe(10000);
    });

    it('should refuse retryably, registering nothing, when the saved gift form cannot be read', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      const settings = controller['salesDocumentSettings'] as unknown as { getGiftDocumentForm: jest.Mock };
      settings.getGiftDocumentForm.mockRejectedValueOnce(new Error('db down'));

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(service.requestRegistration).not.toHaveBeenCalled();
    });

    it('should still register when the adapter cannot be resolved (#3930)', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      integrations.getCapabilityAdapter.mockRejectedValue(new Error('no adapter'));
      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });
      expect(service.requestRegistration).toHaveBeenCalled();
    });

    it('should 404 for an unknown order', async () => {
      orders.getOrderRecord.mockResolvedValue(null);

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: 'nope' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(service.requestRegistration).not.toHaveBeenCalled();
    });

    it('should 422 when the order snapshot cannot be rehydrated', async () => {
      const awaiting = new OrderRecord(
        ORDER_ID,
        null,
        'conn_src',
        null,
        {},
        [],
        'awaiting_mapping',
        NOW,
        NOW,
      );
      orders.getOrderRecord.mockResolvedValue(awaiting);

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(service.requestRegistration).not.toHaveBeenCalled();
    });

    it('should register an order whose addresses are PII-redacted', async () => {
      // Under `OL_STORE_PII=false` every persisted address is a `[REDACTED]`
      // placeholder. The shared rehydrator's buyer gate is an INVOICING rule (an
      // invoice must name its buyer); applied here it 422'd every attempt and
      // made fiscalization unusable on such a deployment. A fiscal receipt names
      // no buyer, so the gate is opted out of - and nothing redacted reaches the
      // command: the recipient simply resolves to absent.
      const record = orderRecord();
      const redacted = new OrderRecord(
        record.internalOrderId,
        record.customerId,
        record.sourceConnectionId,
        null,
        {
          ...record.orderSnapshot,
          billingAddress: {
            address1: '[REDACTED]',
            city: '[REDACTED]',
            postalCode: '[REDACTED]',
            country: 'PL',
          },
        },
        [],
        'ready',
        NOW,
        NOW,
      );
      orders.getOrderRecord.mockResolvedValue(redacted);

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(service.requestRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ totalGross: 100 }),
        expect.anything(),
      );
      expect(service.requestRegistration.mock.calls[0]?.[0].recipient).toBeUndefined();
    });

    it('should answer that the work was accepted, never that the sale was registered', async () => {
      // The response of the request that ASKS cannot report an outcome: when it
      // is sent, a job row exists and no provider has been called.
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      const response = await controller.register({
        connectionId: CONNECTION_ID,
        orderId: ORDER_ID,
      });

      expect(response).toEqual({
        orderId: ORDER_ID,
        connectionId: CONNECTION_ID,
        idempotencyKey: `fiscal:${CONNECTION_ID}:${ORDER_ID}`,
        jobId: 'job-1',
        redrivenFromDead: false,
      });
      // No status, no failure mode, no record id: there is nothing to read an
      // outcome out of, deliberately.
      expect(Object.keys(response)).not.toContain('status');
      expect(Object.keys(response)).not.toContain('failureMode');
    });

    it('should enqueue rather than register inline', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      expect(service.requestRegistration).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: ORDER_ID,
          connectionId: CONNECTION_ID,
          idempotencyKey: `fiscal:${CONNECTION_ID}:${ORDER_ID}`,
        }),
        expect.objectContaining({ sourceConnectionId: 'conn_src' }),
      );
      // The inline path is gone; nothing here may perform the registration.
      expect(service.register).not.toHaveBeenCalled();
    });

    it('should derive the same key on every repeat of one request', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());

      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });
      await controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID });

      const keys = service.requestRegistration.mock.calls.map(
        ([command]) => command.idempotencyKey,
      );
      expect(keys[0]).toBe(keys[1]);
    });

    it('should map a blocking document to 409 at the point of asking', async () => {
      orders.getOrderRecord.mockResolvedValue(orderRecord());
      service.requestRegistration.mockRejectedValue(
        new OrderAlreadyRegisteredException(ORDER_ID, 'other-conn', CONNECTION_ID, 'registered', 'rec-9'),
      );

      await expect(
        controller.register({ connectionId: CONNECTION_ID, orderId: ORDER_ID }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('GET /fiscal-registrations', () => {
    it('should require an orderId', async () => {
      await expect(controller.listForOrder('  ')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should return an empty list for an order nobody asked to register', async () => {
      // OpenLinker never asserts that an order requires a fiscal registration,
      // so "no records" is an ordinary answer rather than a 404.
      service.getByOrderId.mockResolvedValue([]);

      await expect(controller.listForOrder(ORDER_ID)).resolves.toEqual([]);
    });

    it('should project every record the order holds', async () => {
      service.getByOrderId.mockResolvedValue([registrationRecord()]);

      const response = await controller.listForOrder(ORDER_ID);

      expect(response).toHaveLength(1);
      expect(response[0]?.orderId).toBe(ORDER_ID);
    });
  });

  describe('in-flight signal (#2521)', () => {
    it('should report a live claim as in flight, without attempting anything', async () => {
      // Readable, so a panel can say "a registration for this order is already
      // running" instead of learning it from the 409 of an attempt it should
      // not have made.
      service.getByOrderId.mockResolvedValue([
        registrationRecord({
          status: 'registering',
          leaseExpiresAt: new Date(Date.now() + 60_000),
        }),
      ]);

      const response = await controller.listForOrder(ORDER_ID);

      expect(response[0]?.inFlight).toBe(true);
      expect(service.requestRegistration).not.toHaveBeenCalled();
      expect(service.reconcileInDoubt).not.toHaveBeenCalled();
    });

    it('should report an EXPIRED claim as not in flight', async () => {
      // An expired lease means the previous attempt died. Reporting it as
      // running would tell an operator to wait for work nobody is doing.
      service.getByOrderId.mockResolvedValue([
        registrationRecord({
          status: 'registering',
          leaseExpiresAt: new Date(Date.now() - 1_000),
        }),
      ]);

      const response = await controller.listForOrder(ORDER_ID);

      expect(response[0]?.inFlight).toBe(false);
    });

    it('should report a settled record as not in flight', async () => {
      service.getByOrderId.mockResolvedValue([registrationRecord()]);

      const response = await controller.listForOrder(ORDER_ID);

      expect(response[0]?.inFlight).toBe(false);
    });
  });

  describe('POST /fiscal-registrations/:id/reconcile', () => {
    it('should report the outcome alongside the record', async () => {
      service.reconcileInDoubt.mockResolvedValue({
        outcome: 'resolved',
        record: registrationRecord(),
      });

      const response = await controller.reconcile('11111111-1111-1111-1111-111111111111');

      expect(response.outcome).toBe('resolved');
      expect(response.record.status).toBe('registered');
    });

    it('should distinguish "no match" from "cannot be asked"', async () => {
      service.reconcileInDoubt.mockResolvedValue({
        outcome: 'unsupported',
        record: registrationRecord({ status: 'failed', failureMode: 'in-doubt' }),
      });

      const response = await controller.reconcile('11111111-1111-1111-1111-111111111111');

      expect(response.outcome).toBe('unsupported');
      expect(response.record.failureMode).toBe('in-doubt');
    });

    it.each(FiscalReconcileOutcomeValues)(
      'should surface the `%s` outcome verbatim',
      async (outcome) => {
        // A panel offering "check with the provider" must be able to render
        // every answer the check can return, so each one has to reach it
        // unchanged rather than being collapsed into a boolean.
        service.reconcileInDoubt.mockResolvedValue({
          outcome,
          record:
            outcome === 'resolved'
              ? registrationRecord()
              : registrationRecord({ status: 'failed', failureMode: 'in-doubt' }),
        });

        const response = await controller.reconcile('11111111-1111-1111-1111-111111111111');

        expect(response.outcome).toBe(outcome);
      },
    );

    it('should leave the record untouched on every non-resolving outcome', async () => {
      // `not-found`, `unsupported` and `still-unknown` all mean the record stays
      // in doubt - none of them may look like progress to a caller.
      for (const outcome of ['not-found', 'unsupported', 'still-unknown'] as const) {
        service.reconcileInDoubt.mockResolvedValue({
          outcome,
          record: registrationRecord({ status: 'failed', failureMode: 'in-doubt' }),
        });

        const response = await controller.reconcile('11111111-1111-1111-1111-111111111111');

        expect(response.outcome).toBe(outcome);
        expect(response.record.status).toBe('failed');
        expect(response.record.failureMode).toBe('in-doubt');
      }
    });

    it('should 502 when the provider could not be asked, never report it as an outcome', async () => {
      // A failed CHECK is upstream and retryable. Reporting it as `unsupported`
      // would assert a structural fact about the adapter and tell an operator to
      // stop retrying something transient.
      service.reconcileInDoubt.mockRejectedValue(
        new FiscalReconcileCheckFailedException('rec-1', 'conn-1', 'socket hang up'),
      );

      await expect(
        controller.reconcile('11111111-1111-1111-1111-111111111111'),
      ).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('should 409 when the record is not an in-doubt failure', async () => {
      service.reconcileInDoubt.mockRejectedValue(
        new FiscalRegistrationNotInDoubtException('rec-1', 'registered'),
      );

      await expect(
        controller.reconcile('11111111-1111-1111-1111-111111111111'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should 404 for an unknown record', async () => {
      service.reconcileInDoubt.mockRejectedValue(
        new FiscalRegistrationRecordNotFoundException('rec-1'),
      );

      await expect(
        controller.reconcile('11111111-1111-1111-1111-111111111111'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('POST /fiscal-registrations/:id/send-email (#3550)', () => {
    const REGISTRATION_ID = '11111111-1111-4111-8111-111111111111';
    const actor = { id: 'user_1', username: 'admin', role: 'admin' } as never;

    it('should be admin-only', () => {
      expect(
        Reflect.getMetadata(ROLES_KEY, FiscalizationController.prototype.sendReceiptEmail),
      ).toEqual(['admin']);
    });

    it('should delegate with the operator and report who sent it', async () => {
      documentEmails.sendReceiptEmail.mockResolvedValue({
        status: 'sent',
        sentVia: 'openlinker',
        recipient: 'buyer@example.com',
      });

      const result = await controller.sendReceiptEmail(
        REGISTRATION_ID,
        { recipient: 'buyer@example.com', locale: 'pl' },
        actor,
      );

      expect(documentEmails.sendReceiptEmail).toHaveBeenCalledWith({
        registrationId: REGISTRATION_ID,
        recipient: 'buyer@example.com',
        locale: 'pl',
        actorUserId: 'user_1',
      });
      expect(result).toEqual({
        delivered: true,
        recipient: 'buyer@example.com',
        sentVia: 'openlinker',
      });
    });

    it('should answer a refusal with its status, message and code', async () => {
      documentEmails.sendReceiptEmail.mockResolvedValue({
        status: 'refused',
        reason: 'document-not-ready',
        message: 'Not ready.',
      });

      const rejection = controller.sendReceiptEmail(REGISTRATION_ID, {}, actor);

      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: { message: 'Not ready.', code: 'document-not-ready' },
      });
    });
  });

  describe('GET /orders/:orderId/fiscal-registration', () => {
    it('should report each state distinguishably', async () => {
      const cases = [
        { progress: 'not-requested' as const, record: null },
        { progress: 'queued' as const, record: null },
        { progress: 'running' as const, record: registrationRecord({ status: 'registering' }) },
        { progress: 'stalled' as const, record: registrationRecord({ status: 'pending' }) },
        { progress: 'registered' as const, record: registrationRecord() },
        {
          progress: 'rejected' as const,
          record: registrationRecord({ status: 'failed', failureMode: 'rejected' }),
        },
        {
          progress: 'in-doubt' as const,
          record: registrationRecord({ status: 'failed', failureMode: 'in-doubt' }),
        },
      ];

      for (const testCase of cases) {
        service.getRegistrationProgress.mockResolvedValue({
          progress: testCase.progress,
          record: testCase.record,
          inFlight: null,
        });

        const response = await controller.getRegistrationProgress(ORDER_ID, CONNECTION_ID);

        expect(response.progress).toBe(testCase.progress);
        expect(response.record === null).toBe(testCase.record === null);
      }
    });

    it('should answer with a null record while the work is queued, not an error', async () => {
      // The window between accepting the request and the job running has no
      // record in it. That is the state this read exists for.
      service.getRegistrationProgress.mockResolvedValue({
        progress: 'queued',
        record: null,
        inFlight: null,
      });

      const response = await controller.getRegistrationProgress(ORDER_ID, CONNECTION_ID);

      expect(response).toEqual({ progress: 'queued', record: null, inFlight: null });
    });

    it('should project the in-flight signal without inventing a start time', async () => {
      const since = new Date('2026-08-30T10:00:00.000Z');
      service.getRegistrationProgress.mockResolvedValue({
        progress: 'running',
        record: registrationRecord({ status: 'registering' }),
        inFlight: {
          documentKind: 'fiscal-receipt',
          connectionId: CONNECTION_ID,
          recordId: 'rec-1',
          since,
        },
      });

      const response = await controller.getRegistrationProgress(ORDER_ID, CONNECTION_ID);

      expect(response.inFlight).toEqual({
        documentKind: 'fiscal-receipt',
        connectionId: CONNECTION_ID,
        recordId: 'rec-1',
        since: since.toISOString(),
      });
      // `since` is a lower bound on elapsed time. Nothing here may express a
      // deadline, so no such field exists to be misread as one.
      expect(Object.keys(response.inFlight ?? {})).not.toContain('expiresAt');
    });

    it('should never write or attempt anything', async () => {
      service.getRegistrationProgress.mockResolvedValue({
        progress: 'not-requested',
        record: null,
        inFlight: null,
      });

      await controller.getRegistrationProgress(ORDER_ID, CONNECTION_ID);

      expect(service.register).not.toHaveBeenCalled();
      expect(service.requestRegistration).not.toHaveBeenCalled();
      expect(service.reconcileInDoubt).not.toHaveBeenCalled();
    });

    it('should require an orderId', async () => {
      await expect(
        controller.getRegistrationProgress('  ', CONNECTION_ID),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.getRegistrationProgress).not.toHaveBeenCalled();
    });
  });
});
