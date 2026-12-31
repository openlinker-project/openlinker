/**
 * Invoice Marketplace Upload Service tests (#3549)
 *
 * The cases are the ones the issue names (success, adapter not implemented,
 * transient failure) plus the ones that make the service safe to retry:
 * `waiting` must not touch the row, a settled row must not be re-uploaded, and
 * a provider message must never reach persistence.
 */
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IInvoiceAttachmentService, IInvoiceService } from '@openlinker/core/invoicing';
import type { IOrderRecordService } from '../interfaces/order-record.service.interface';
import type { IOrderDocumentEmailService } from '../interfaces/order-document-email.service.interface';
import type { InvoiceMarketplaceUploadRepositoryPort } from '../../domain/ports/invoice-marketplace-upload-repository.port';
import type { InvoiceMarketplaceUpload } from '../../domain/types/invoice-marketplace-upload.types';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import { InvoiceMarketplaceUploadService } from './invoice-marketplace-upload.service';

const CONNECTION = 'conn-allegro';
const claimedRow = (
  overrides: Partial<InvoiceMarketplaceUpload> = {}
): InvoiceMarketplaceUpload => ({
  id: 'upload-1',
  invoiceRecordId: 'inv-1',
  targetConnectionId: CONNECTION,
  status: 'pending',
  attempts: 1,
  lastFailureCode: null,
  uploadedAt: null,
  createdAt: new Date('2026-10-27T10:00:00Z'),
  updatedAt: new Date('2026-10-27T10:00:00Z'),
  ...overrides,
});

describe('InvoiceMarketplaceUploadService', () => {
  let uploads: jest.Mocked<InvoiceMarketplaceUploadRepositoryPort>;
  let invoices: { getInvoiceById: jest.Mock };
  let attachments: jest.Mocked<IInvoiceAttachmentService>;
  let orders: { getOrderRecord: jest.Mock };
  let mapping: { getExternalIds: jest.Mock };
  let integrations: { getCapabilityAdapter: jest.Mock; getAdapter: jest.Mock };
  let documentEmails: { sendInvoiceEmail: jest.Mock };
  let enqueue: { enqueueJob: jest.Mock<Promise<{ jobId: string }>, [{ idempotencyKey: string }]> };
  let service: InvoiceMarketplaceUploadService;

  const pdf = {
    state: 'pdf' as const,
    content: new Uint8Array([1, 2, 3]),
    contentType: 'application/pdf',
  };

  beforeEach(() => {
    uploads = {
      findByInvoiceId: jest.fn().mockResolvedValue([]),
      claimAttempt: jest.fn().mockResolvedValue(claimedRow()),
      recordOutcome: jest.fn().mockResolvedValue(true),
      recordEmailOutcome: jest.fn().mockResolvedValue(true),
    };
    invoices = {
      getInvoiceById: jest.fn().mockResolvedValue({
        id: 'inv-1',
        orderId: 'ol_order_1',
        documentNumber: 'FV/2026/10/0001',
        providerInvoiceNumber: null,
      }),
    };
    attachments = {
      resolveAttachment: jest.fn().mockResolvedValue(pdf),
      describeAttachment: jest.fn(),
    };
    orders = { getOrderRecord: jest.fn().mockResolvedValue({ sourceConnectionId: CONNECTION }) };
    mapping = {
      getExternalIds: jest
        .fn()
        .mockResolvedValue([{ connectionId: CONNECTION, externalId: 'ext-order-1' }]),
    };
    integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue({
        uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
      }),
      getAdapter: jest.fn().mockResolvedValue({ connection: { config: {} }, metadata: {} }),
    };
    documentEmails = {
      sendInvoiceEmail: jest
        .fn()
        .mockResolvedValue({ status: 'sent', sentVia: 'openlinker', recipient: 'b@x.pl' }),
    };
    enqueue = { enqueueJob: jest.fn().mockResolvedValue({ jobId: 'j1' }) };
    service = new InvoiceMarketplaceUploadService(
      uploads,
      invoices as unknown as IInvoiceService,
      attachments,
      orders as unknown as IOrderRecordService,
      mapping as unknown as IIdentifierMappingService,
      integrations as unknown as IIntegrationsService,
      enqueue as unknown as JobEnqueuePort,
      documentEmails as unknown as IOrderDocumentEmailService
    );
  });

  it('should upload the PDF to the order and record it as uploaded', async () => {
    const uploader = {
      uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
    };
    integrations.getCapabilityAdapter.mockResolvedValue(uploader);

    const result = await service.upload('inv-1');

    expect(uploader.uploadBillingDocument).toHaveBeenCalledWith({
      externalOrderId: 'ext-order-1',
      documentNumber: 'FV/2026/10/0001',
      fileName: 'FV-2026-10-0001.pdf',
      contentType: 'application/pdf',
      content: pdf.content,
    });
    // The claimed attempt number fences the write against a later takeover.
    expect(uploads.recordOutcome).toHaveBeenCalledWith('upload-1', 1, { status: 'uploaded' });
    expect(result).toEqual({ kind: 'settled', status: 'uploaded', failureCode: null });
  });

  it('should read an already-present document as uploaded, so a retry that actually landed is done', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'already-present' }),
    });

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'uploaded',
      failureCode: null,
    });
  });

  it('should answer waiting without claiming an attempt when the document is not attachable yet', async () => {
    attachments.resolveAttachment.mockResolvedValue({ state: 'waiting' });

    expect(await service.upload('inv-1')).toEqual({ kind: 'waiting' });
    expect(uploads.claimAttempt).not.toHaveBeenCalled();
  });

  it.each([
    ['a link a buyer cannot open', { state: 'link' as const, url: 'http://192.168.1.10/d.pdf' }],
    ['nothing attachable', { state: 'none' as const }],
  ])(
    'should record no-file, and upload nothing, when the document is %s',
    async (_label, attachment) => {
      attachments.resolveAttachment.mockResolvedValue(attachment);
      const uploader = { uploadBillingDocument: jest.fn() };
      integrations.getCapabilityAdapter.mockResolvedValue(uploader);

      expect(await service.upload('inv-1')).toEqual({
        kind: 'settled',
        status: 'no-file',
        failureCode: null,
      });
      expect(uploader.uploadBillingDocument).not.toHaveBeenCalled();
    }
  );

  describe('a source that can take no billing document', () => {
    beforeEach(() => {
      integrations.getCapabilityAdapter.mockResolvedValue({ getOrder: jest.fn() });
    });

    it('should settle unsupported without reading the document from the provider', async () => {
      expect(await service.upload('inv-1')).toEqual({
        kind: 'settled',
        status: 'unsupported',
        failureCode: null,
      });
      expect(attachments.resolveAttachment).not.toHaveBeenCalled();
      expect(mapping.getExternalIds).not.toHaveBeenCalled();
    });

    it('should settle unsupported instead of waiting while the document is not cleared', async () => {
      attachments.resolveAttachment.mockResolvedValue({ state: 'waiting' });

      expect(await service.upload('inv-1')).toMatchObject({
        kind: 'settled',
        status: 'unsupported',
      });
    });

    it('should not overwrite a row another attempt holds', async () => {
      uploads.claimAttempt.mockResolvedValue(null);

      expect(await service.upload('inv-1')).toEqual({
        kind: 'skipped',
        reason: 'already-settled',
      });
      expect(uploads.recordOutcome).not.toHaveBeenCalled();
    });
  });

  describe('a source that cannot hold the document but whose order email reaches the buyer (#4768)', () => {
    beforeEach(() => {
      integrations.getCapabilityAdapter.mockResolvedValue({
        getOrder: jest.fn(),
        orderEmailReachesBuyer: true,
      });
    });

    it('should email the PDF to the buyer once and record it as emailed', async () => {
      const result = await service.upload('inv-1');

      expect(documentEmails.sendInvoiceEmail).toHaveBeenCalledWith({
        invoiceId: 'inv-1',
        actorUserId: null,
        attachment: pdf,
      });
      // Marked before the send, so the row is never claimed again mid-send.
      expect(uploads.recordOutcome).toHaveBeenCalledWith('upload-1', 1, { status: 'emailing' });
      expect(uploads.recordOutcome.mock.invocationCallOrder[0]).toBeLessThan(
        documentEmails.sendInvoiceEmail.mock.invocationCallOrder[0]
      );
      expect(uploads.recordEmailOutcome).toHaveBeenCalledWith('upload-1', 1, 'emailed');
      expect(result).toEqual({ kind: 'settled', status: 'emailed', failureCode: null });
    });

    it('should email a link a buyer can open when there is no file', async () => {
      const link = { state: 'link' as const, url: 'https://ksef.example.pl/verify/abc' };
      attachments.resolveAttachment.mockResolvedValue(link);

      await service.upload('inv-1');

      expect(documentEmails.sendInvoiceEmail).toHaveBeenCalledWith(
        expect.objectContaining({ attachment: link })
      );
    });

    it('should answer waiting without claiming while the document is not ready', async () => {
      attachments.resolveAttachment.mockResolvedValue({ state: 'waiting' });

      expect(await service.upload('inv-1')).toEqual({ kind: 'waiting' });
      expect(uploads.claimAttempt).not.toHaveBeenCalled();
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });

    it.each([
      ['a link a buyer cannot open', { state: 'link' as const, url: 'http://192.168.1.10/d.pdf' }],
      ['nothing attachable', { state: 'none' as const }],
    ])('should record no-file and send nothing when the document is %s', async (_l, attachment) => {
      attachments.resolveAttachment.mockResolvedValue(attachment);

      expect(await service.upload('inv-1')).toMatchObject({ status: 'no-file' });
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });

    it('should send nothing when another attempt holds or settled the row', async () => {
      uploads.claimAttempt.mockResolvedValue(null);

      expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason: 'already-settled' });
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });

    it('should not send when the row could not be marked as emailing', async () => {
      uploads.recordOutcome.mockResolvedValue(false);

      expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason: 'already-settled' });
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });

    it.each(['emailing', 'emailed', 'email-failed'] as const)(
      'should not read or send the document again for a row that is %s',
      async (status) => {
        uploads.findByInvoiceId.mockResolvedValue([claimedRow({ status })]);

        expect(await service.upload('inv-1')).toEqual({
          kind: 'skipped',
          reason: 'already-settled',
        });
        expect(attachments.resolveAttachment).not.toHaveBeenCalled();
        expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
      }
    );

    it('should record email-failed, never to be retried by itself, when the send failed', async () => {
      documentEmails.sendInvoiceEmail.mockResolvedValue({
        status: 'refused',
        reason: 'send-failed',
        message: 'x',
      });

      expect(await service.upload('inv-1')).toMatchObject({ status: 'email-failed' });
      expect(uploads.recordEmailOutcome).toHaveBeenCalledWith('upload-1', 1, 'email-failed');
    });

    it('should record email-failed when the send throws', async () => {
      documentEmails.sendInvoiceEmail.mockRejectedValue(new Error('smtp gone'));

      expect(await service.upload('inv-1')).toMatchObject({ status: 'email-failed' });
    });

    it.each(['no-recipient', 'no-mailbox', 'mailer-unavailable'] as const)(
      'should record email-not-sent when the email was refused before any send (%s)',
      async (reason) => {
        documentEmails.sendInvoiceEmail.mockResolvedValue({
          status: 'refused',
          reason,
          message: 'x',
        });

        expect(await service.upload('inv-1')).toMatchObject({ status: 'email-not-sent' });
      }
    );

    it('should settle unsupported and send nothing when the connection turned it off', async () => {
      integrations.getAdapter.mockResolvedValue({
        connection: { config: { documentEmailToBuyer: false } },
        metadata: {},
      });

      expect(await service.upload('inv-1')).toMatchObject({ status: 'unsupported' });
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });

    it('should record a retryable failure when the connection cannot be read', async () => {
      integrations.getAdapter.mockRejectedValue(new Error('connection disabled'));

      expect(await service.upload('inv-1')).toEqual({
        kind: 'settled',
        status: 'failed',
        failureCode: 'adapter-unresolved',
      });
      expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
    });
  });

  it('should email a source without the order-email marker when the connection turned it on (#4768)', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({ getOrder: jest.fn() });
    integrations.getAdapter.mockResolvedValue({
      connection: { config: { documentEmailToBuyer: true } },
      metadata: {},
    });

    expect(await service.upload('inv-1')).toMatchObject({ status: 'emailed' });
  });

  it('should keep uploading, and never email, for a source that takes uploads (#4768)', async () => {
    const uploader = {
      uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
      orderEmailReachesBuyer: true,
    };
    integrations.getCapabilityAdapter.mockResolvedValue(uploader);
    integrations.getAdapter.mockResolvedValue({
      connection: { config: { documentEmailToBuyer: true } },
      metadata: {},
    });

    expect(await service.upload('inv-1')).toMatchObject({ status: 'uploaded' });
    expect(documentEmails.sendInvoiceEmail).not.toHaveBeenCalled();
  });

  it('should still wait for clearance when the source adapter cannot be built right now', async () => {
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('connection disabled'));
    attachments.resolveAttachment.mockResolvedValue({ state: 'waiting' });

    expect(await service.upload('inv-1')).toEqual({ kind: 'waiting' });
    expect(uploads.claimAttempt).not.toHaveBeenCalled();
  });

  describe('a document only offered as a link', () => {
    const link = { state: 'link' as const, url: 'https://ksef.example.pl/verify/abc' };

    beforeEach(() => {
      attachments.resolveAttachment.mockResolvedValue(link);
    });

    it('should attach the link to the order, never fetching it', async () => {
      const linker = {
        uploadBillingDocument: jest.fn(),
        attachBillingDocumentLink: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(linker);

      expect(await service.upload('inv-1')).toEqual({
        kind: 'settled',
        status: 'uploaded',
        failureCode: null,
      });
      expect(linker.attachBillingDocumentLink).toHaveBeenCalledWith({
        externalOrderId: 'ext-order-1',
        documentNumber: 'FV/2026/10/0001',
        url: link.url,
      });
      expect(linker.uploadBillingDocument).not.toHaveBeenCalled();
    });

    it('should read a link the order already carries as uploaded', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({
        attachBillingDocumentLink: jest.fn().mockResolvedValue({ outcome: 'already-present' }),
      });

      expect(await service.upload('inv-1')).toMatchObject({ status: 'uploaded' });
    });

    it('should record unsupported when the marketplace will not take the link', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({
        attachBillingDocumentLink: jest
          .fn()
          .mockResolvedValue({ outcome: 'unsupported', detail: 'link-not-accepted' }),
      });

      expect(await service.upload('inv-1')).toMatchObject({ status: 'unsupported' });
    });

    it('should keep the row claimable when the marketplace takes files but no links', async () => {
      const uploader = { uploadBillingDocument: jest.fn() };
      integrations.getCapabilityAdapter.mockResolvedValue(uploader);

      expect(await service.upload('inv-1')).toMatchObject({ status: 'no-file' });
      expect(uploader.uploadBillingDocument).not.toHaveBeenCalled();
    });

    it('should record unsupported when the marketplace takes neither', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({ getOrder: jest.fn() });

      expect(await service.upload('inv-1')).toMatchObject({ status: 'unsupported' });
    });

    it('should prefer the file when the provider offers one', async () => {
      attachments.resolveAttachment.mockResolvedValue(pdf);
      const both = {
        uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
        attachBillingDocumentLink: jest.fn(),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(both);

      await service.upload('inv-1');

      expect(both.uploadBillingDocument).toHaveBeenCalled();
      expect(both.attachBillingDocumentLink).not.toHaveBeenCalled();
    });
  });

  it('should record unsupported when the marketplace adapter cannot take a billing document', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({ getOrder: jest.fn() });

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'unsupported',
      failureCode: null,
    });
  });

  it('should record unsupported when the adapter itself declines', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'unsupported' }),
    });

    expect(await service.upload('inv-1')).toMatchObject({ status: 'unsupported' });
  });

  it('should record a transient failure and never persist the adapter detail', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      uploadBillingDocument: jest
        .fn()
        .mockResolvedValue({ outcome: 'transient-failure', detail: 'buyer@example.com timed out' }),
    });

    const result = await service.upload('inv-1');

    expect(result).toEqual({ kind: 'settled', status: 'failed', failureCode: 'transient' });
    expect(JSON.stringify(uploads.recordOutcome.mock.calls)).not.toContain('buyer@example.com');
  });

  it('should record a rejection as a failure no retry can change', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      uploadBillingDocument: jest
        .fn()
        .mockResolvedValue({ outcome: 'rejected', detail: 'too large' }),
    });

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'failed',
      failureCode: 'rejected',
    });
  });

  it('should treat an adapter that throws as a transient failure', async () => {
    integrations.getCapabilityAdapter.mockResolvedValue({
      uploadBillingDocument: jest.fn().mockRejectedValue(new Error('socket hang up')),
    });

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'failed',
      failureCode: 'transient',
    });
  });

  it('should record adapter-unresolved when the marketplace connection cannot be built', async () => {
    integrations.getCapabilityAdapter.mockRejectedValue(new Error('connection disabled'));

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'failed',
      failureCode: 'adapter-unresolved',
    });
  });

  it('should record order-unmapped when the order has no id on its source connection', async () => {
    mapping.getExternalIds.mockResolvedValue([{ connectionId: 'someone-else', externalId: 'x' }]);

    expect(await service.upload('inv-1')).toEqual({
      kind: 'settled',
      status: 'failed',
      failureCode: 'order-unmapped',
    });
  });

  it('should skip when another attempt holds the row, without uploading anything', async () => {
    const uploader = { uploadBillingDocument: jest.fn() };
    integrations.getCapabilityAdapter.mockResolvedValue(uploader);
    uploads.claimAttempt.mockResolvedValue(null);

    expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason: 'already-settled' });
    expect(uploader.uploadBillingDocument).not.toHaveBeenCalled();
  });

  it('should not overwrite a row another attempt settled first', async () => {
    uploads.recordOutcome.mockResolvedValue(false);

    expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason: 'already-settled' });
  });

  it.each([
    [
      'an unknown invoice',
      () => invoices.getInvoiceById.mockResolvedValue(null),
      'invoice-not-found',
    ],
    ['an unknown order', () => orders.getOrderRecord.mockResolvedValue(null), 'order-not-found'],
  ])('should skip %s', async (_label, arrange, reason) => {
    arrange();

    expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason });
    expect(uploads.claimAttempt).not.toHaveBeenCalled();
  });

  it('should fall back to a safe file name when the number has nothing usable', async () => {
    invoices.getInvoiceById.mockResolvedValue({
      id: 'inv-1',
      orderId: 'ol_order_1',
      documentNumber: '///',
      providerInvoiceNumber: null,
    });
    const uploader = {
      uploadBillingDocument: jest.fn().mockResolvedValue({ outcome: 'uploaded' }),
    };
    integrations.getCapabilityAdapter.mockResolvedValue(uploader);

    await service.upload('inv-1');

    expect(uploader.uploadBillingDocument).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: 'document.pdf' })
    );
  });

  it('should not download the document again for a row that is already terminal', async () => {
    uploads.findByInvoiceId.mockResolvedValue([
      claimedRow({ status: 'uploaded', targetConnectionId: CONNECTION }),
    ]);

    expect(await service.upload('inv-1')).toEqual({ kind: 'skipped', reason: 'already-settled' });
    expect(attachments.resolveAttachment).not.toHaveBeenCalled();
    expect(uploads.claimAttempt).not.toHaveBeenCalled();
  });

  it('should still upload when only another connection holds a terminal row', async () => {
    uploads.findByInvoiceId.mockResolvedValue([
      claimedRow({ status: 'uploaded', targetConnectionId: 'other-connection' }),
    ]);

    expect((await service.upload('inv-1')).kind).toBe('settled');
  });

  describe('enqueueUpload', () => {
    it('should enqueue under the marketplace connection with a stable key', async () => {
      expect(await service.enqueueUpload('inv-1')).toBe('enqueued');
      expect(enqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'invoicing.marketplaceUpload',
        connectionId: CONNECTION,
        payload: { schemaVersion: 1, invoiceId: 'inv-1' },
        idempotencyKey: 'invoice-upload:inv-1',
      });
    });

    it('should mint a fresh key for an operator retry', async () => {
      await service.enqueueUpload('inv-1', { retry: true });
      const key = enqueue.enqueueJob.mock.calls[0][0].idempotencyKey;
      expect(key).toMatch(/^invoice-upload:inv-1:retry:\d+$/);
    });

    it('should give the clearance trigger its own key, one per invoice', async () => {
      await service.enqueueUpload('inv-1', { cleared: true });
      expect(enqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: 'invoice-upload:inv-1:cleared' })
      );
    });

    it('should report failed instead of throwing when the enqueue breaks', async () => {
      enqueue.enqueueJob.mockRejectedValue(new Error('redis down'));
      expect(await service.enqueueUpload('inv-1')).toBe('failed');
    });

    it('should skip an unknown invoice', async () => {
      invoices.getInvoiceById.mockResolvedValue(null);
      expect(await service.enqueueUpload('inv-1')).toBe('skipped');
    });
  });
});
