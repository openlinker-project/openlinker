/**
 * Buyer Messages Controller Unit Tests (#3608 review)
 *
 * Error mapping to coded HTTP errors, the explicit response mapping, the
 * read/mark-read split, multipart files and the file-type filter.
 *
 * @module apps/api/src/buyer-messages/http
 */
import { HttpException } from '@nestjs/common';
import {
  BuyerMessageActionNotOfferedError,
  BuyerMessageOrderNotFoundError,
  BuyerMessageOrderUnreachableError,
  BuyerMessageRefusedError,
  BuyerMessageThreadNotFoundError,
  BuyerMessagesAccessMissingError,
  type BuyerThreadRecord,
  type IBuyerMessagesService,
} from '@openlinker/core/buyer-messages';

import type { AuthenticatedUser } from '../../auth/auth.types';
import { BuyerMessagesController, buyerReplyFileFilter } from './buyer-messages.controller';

const USER = { id: 'user-1' } as AuthenticatedUser;
const THREAD_ID = '7c2b0a52-2b62-4d6a-9d2b-1f3c0d1e2f30';

const thread: BuyerThreadRecord = {
  id: THREAD_ID,
  connectionId: 'conn-1',
  externalThreadId: 't-1',
  kind: 'conversation',
  internalOrderId: 'ol_order_1',
  externalOrderId: 'ext-1',
  offerExternalId: null,
  offerTitle: null,
  subject: 'Parcel',
  buyerLabel: 'buyer_login',
  lastMessageAt: new Date('2026-12-20T10:00:00.000Z'),
  lastMessageAuthor: 'buyer',
  lastMessagePreview: 'Hi',
  unreadAtSource: true,
  unread: true,
  awaitingReply: false,
  claimStatus: null,
  claimReplyDeadlineAt: null,
  closed: false,
  channelUrl: null,
  readAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

async function failure(run: () => Promise<unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const err: unknown = await run().catch((e: unknown) => e);
  expect(err).toBeInstanceOf(HttpException);
  const http = err as HttpException;
  return { status: http.getStatus(), body: http.getResponse() as Record<string, unknown> };
}

describe('BuyerMessagesController', () => {
  let service: jest.Mocked<IBuyerMessagesService>;
  let users: { getDisplayNames: jest.Mock };
  let controller: BuyerMessagesController;

  beforeEach(() => {
    service = {
      pollConnection: jest.fn(),
      requestCheck: jest.fn(),
      inbox: jest.fn(),
      capabilitiesFor: jest.fn(),
      allCapabilities: jest.fn().mockResolvedValue([]),
      orderContact: jest.fn(),
      getThread: jest.fn(),
      markThreadRead: jest.fn(),
      reply: jest.fn(),
      sendOrderMessageType: jest.fn(),
      writeOrderCustomerNote: jest.fn(),
      sendOrderEmail: jest.fn(),
    };
    users = { getDisplayNames: jest.fn().mockResolvedValue(new Map([['user-1', 'Anna']])) };
    controller = new BuyerMessagesController(service, users as never);
  });

  describe('error mapping', () => {
    it('should map a coded refusal to 422 with the reason and no providerMessage', async () => {
      service.reply.mockRejectedValue(new BuyerMessageRefusedError('module-outdated'));

      const { status, body } = await failure(() =>
        controller.reply(THREAD_ID, { text: 'Hi' }, undefined, USER)
      );

      expect(status).toBe(422);
      expect(body).toMatchObject({ code: 'BUYER_MESSAGE_REFUSED', params: { reason: 'module-outdated' } });
      expect(body.providerMessage).toBeUndefined();
    });

    it("should carry the channel's own words only for channel-refused", async () => {
      service.reply.mockRejectedValue(new BuyerMessageRefusedError('channel-refused', 'Limit wiadomości'));

      const { body } = await failure(() => controller.reply(THREAD_ID, { text: 'Hi' }, undefined, USER));

      expect(body).toMatchObject({ params: { reason: 'channel-refused' }, providerMessage: 'Limit wiadomości' });
    });

    it.each([
      [new BuyerMessageThreadNotFoundError(THREAD_ID), 404, 'BUYER_MESSAGE_THREAD_NOT_FOUND'],
      [new BuyerMessagesAccessMissingError('conn-1'), 409, 'BUYER_MESSAGES_ACCESS_MISSING'],
    ])('should map %p on a thread read', async (error, status, code) => {
      service.getThread.mockRejectedValue(error);

      const result = await failure(() => controller.getThread(THREAD_ID));

      expect(result.status).toBe(status);
      expect(result.body.code).toBe(code);
    });

    it('should answer 404 for an unknown order instead of an empty contact', async () => {
      service.orderContact.mockRejectedValue(new BuyerMessageOrderNotFoundError('ol_order_x'));

      const { status, body } = await failure(() => controller.orderContact('ol_order_x'));

      expect(status).toBe(404);
      expect(body).toMatchObject({
        code: 'BUYER_MESSAGE_ORDER_NOT_FOUND',
        params: { internalOrderId: 'ol_order_x' },
      });
    });

    it('should map an action the channel does not offer to 409 CAPABILITY_NOT_SUPPORTED', async () => {
      service.writeOrderCustomerNote.mockRejectedValue(
        new BuyerMessageActionNotOfferedError('conn-1', 'OrderCustomerNoteWriter')
      );

      const { status, body } = await failure(() => controller.customerNote('ol_order_1', { text: 'Hi' }));

      expect(status).toBe(409);
      expect(body).toMatchObject({
        code: 'CAPABILITY_NOT_SUPPORTED',
        params: { capability: 'OrderCustomerNoteWriter' },
      });
    });

    it('should map an unreachable channel to 409 BUYER_MESSAGE_ORDER_UNREACHABLE', async () => {
      service.sendOrderMessageType.mockRejectedValue(new BuyerMessageOrderUnreachableError('ol_order_1'));

      const { status, body } = await failure(() =>
        controller.sendMessageType('ol_order_1', { typeId: 'sendInvoice' }, undefined)
      );

      expect(status).toBe(409);
      expect(body.code).toBe('BUYER_MESSAGE_ORDER_UNREACHABLE');
    });
  });

  describe('responses', () => {
    it('should map the thread to ISO dates and drop fields that are not on the contract', async () => {
      service.getThread.mockResolvedValue({ record: thread, messages: [], replyLimits: null, bodiesNotStored: false });

      const result = await controller.getThread(THREAD_ID);

      expect(result.record.lastMessageAt).toBe('2026-12-20T10:00:00.000Z');
      expect(result.record).not.toHaveProperty('unreadAtSource');
      expect(result.record).not.toHaveProperty('readAt');
    });

    it('should mark a thread read through the POST, with the acting user', async () => {
      await controller.markRead(THREAD_ID, USER);

      expect(service.markThreadRead).toHaveBeenCalledWith(THREAD_ID, 'user-1');
    });

    it('should pass multipart files to the reply and return the thread with buyerEmailed', async () => {
      service.reply.mockResolvedValue({ thread, buyerEmailed: false });

      const result = await controller.reply(
        THREAD_ID,
        { text: 'Invoice attached' },
        [{ originalname: 'f.pdf', mimetype: 'application/pdf', size: 3, buffer: Buffer.from('pdf') }],
        USER
      );

      const [, input] = service.reply.mock.calls[0];
      expect(input.files).toEqual([
        { fileName: 'f.pdf', mimeType: 'application/pdf', content: new Uint8Array(Buffer.from('pdf')) },
      ]);
      expect(result).toMatchObject({ id: THREAD_ID, buyerEmailed: false });
    });

    it('should email the buyer as the acting user and name the sender', async () => {
      service.sendOrderEmail.mockResolvedValue({
        id: THREAD_ID,
        internalOrderId: 'ol_order_1',
        status: 'sent',
        subject: 'Order',
        text: 'Hi',
        sentByUserId: 'user-1',
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
      });

      const result = await controller.sendEmail(
        'ol_order_1',
        { requestId: THREAD_ID, subject: ' Order ', text: 'Hi\n' },
        USER
      );

      expect(service.sendOrderEmail).toHaveBeenCalledWith(
        'ol_order_1',
        { requestId: THREAD_ID, subject: 'Order', text: 'Hi' },
        'user-1'
      );
      expect(result).toEqual({
        id: THREAD_ID,
        status: 'sent',
        subject: 'Order',
        text: 'Hi',
        sentByName: 'Anna',
        createdAt: '2026-12-30T10:00:00.000Z',
      });
    });

    it('should pass the coverage dates only when both are given', async () => {
      await controller.sendMessageType(
        'ol_order_1',
        { typeId: 'warranty', coverageStartDate: '2026-12-01', coverageEndDate: '2027-12-01' },
        undefined
      );

      expect(service.sendOrderMessageType).toHaveBeenCalledWith('ol_order_1', {
        typeId: 'warranty',
        text: null,
        files: [],
        coverage: { startDate: '2026-12-01', endDate: '2027-12-01' },
      });
    });
  });

  describe('buyerReplyFileFilter', () => {
    it('should accept a PDF', () => {
      const done = jest.fn();
      buyerReplyFileFilter({}, { mimetype: 'application/pdf' }, done);
      expect(done).toHaveBeenCalledWith(null, true);
    });

    it('should refuse a file type no channel takes with a coded 400', () => {
      const done = jest.fn();
      buyerReplyFileFilter({}, { mimetype: 'application/x-msdownload' }, done);
      const [error, accepted] = done.mock.calls[0] as [HttpException, boolean];
      expect(accepted).toBe(false);
      expect(error.getStatus()).toBe(400);
      expect(error.getResponse()).toMatchObject({ code: 'BUYER_MESSAGE_FILE_TYPE_NOT_ALLOWED' });
    });
  });
});
