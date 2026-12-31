/**
 * Buyer Messages Service Tests (#3608 review)
 *
 * Covers the sweep resuming across polls, the unread count following every
 * upsert that landed, orphan threads being linked once their order exists, PII
 * gating, the read/mark-read split and the coded errors.
 *
 * @module libs/core/src/buyer-messages/application/services
 */
import { CapabilityNotSupportedException } from '@openlinker/core/integrations';
import { ConnectionDisabledException } from '@openlinker/core/identifier-mapping';

import {
  BuyerMessageActionNotOfferedError,
  BuyerMessageOrderNotFoundError,
  BuyerMessageOrderUnreachableError,
  BuyerMessagesAccessMissingError,
} from '../../../domain/exceptions/buyer-message-refused.error';
import type { BuyerMessageThreadRepositoryPort } from '../../../domain/ports/buyer-message-thread-repository.port';
import {
  BUYER_MESSAGES_ORPHAN_AFTER_KEY,
  BUYER_MESSAGES_SWEEP_KEY,
  BUYER_MESSAGES_WATERMARK_KEY,
  type BuyerThreadFeedInput,
  type BuyerThreadRecord,
  type BuyerThreadRecordInput,
  type IncomingBuyerThread,
} from '../../../domain/types/buyer-message.types';
import { BuyerMessagesService } from '../buyer-messages.service';

function incoming(id: string, externalOrderId: string | null = `ext-${id}`): IncomingBuyerThread {
  return {
    externalThreadId: id,
    kind: 'conversation',
    externalOrderId,
    offer: null,
    subject: 'Where is my parcel?',
    buyerLabel: 'buyer_login',
    lastMessageAt: '2026-12-20T10:00:00.000Z',
    lastMessageAuthor: 'buyer',
    lastMessagePreview: 'Hello, where is my parcel?',
    unreadAtSource: true,
    claimStatus: null,
    claimReplyDeadlineAt: null,
    closed: false,
    channelUrl: null,
  };
}

function record(input: BuyerThreadRecordInput, id = `rec-${input.externalThreadId}`): BuyerThreadRecord {
  return {
    ...input,
    id,
    unread: input.unreadAtSource,
    awaitingReply: false,
    readAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('BuyerMessagesService', () => {
  let cursors: Map<string, string>;
  let threads: jest.Mocked<BuyerMessageThreadRepositoryPort>;
  let adapter: {
    listBuyerThreads: jest.Mock;
    getBuyerThread: jest.Mock;
    markBuyerThreadRead: jest.Mock;
    buyerReplyLimits?: jest.Mock;
    replyToBuyer?: jest.Mock;
  };
  let integrations: { getCapabilityAdapter: jest.Mock; getAdapter: jest.Mock; listCapabilityAdapters: jest.Mock };
  let identifierMapping: { getInternalId: jest.Mock; getExternalIds: jest.Mock };
  let orderRecords: { getOrderRecord: jest.Mock; findByIds: jest.Mock; setUnreadBuyerMessages: jest.Mock };
  let orderEmails: { describe: jest.Mock; send: jest.Mock };
  let service: BuyerMessagesService;
  const upserted: BuyerThreadRecordInput[] = [];

  beforeEach(() => {
    upserted.length = 0;
    cursors = new Map();
    threads = {
      upsertFromSource: jest.fn((i: BuyerThreadRecordInput) => {
        upserted.push(i);
        return Promise.resolve(record(i));
      }),
      findById: jest.fn(),
      findByOrder: jest.fn().mockResolvedValue([]),
      findInbox: jest.fn(),
      markRead: jest.fn(),
      recordSellerReply: jest.fn(),
      countUnreadForOrder: jest.fn().mockResolvedValue(1),
      findOrphanOrderIds: jest.fn().mockResolvedValue([]),
      linkOrder: jest.fn().mockResolvedValue(0),
    };
    adapter = {
      listBuyerThreads: jest.fn(),
      getBuyerThread: jest.fn(),
      markBuyerThreadRead: jest.fn().mockResolvedValue(undefined),
    };
    integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
      getAdapter: jest.fn().mockResolvedValue({ connection: { name: 'Shop', platformType: 'allegro' } }),
      listCapabilityAdapters: jest.fn().mockResolvedValue([]),
    };
    identifierMapping = {
      getInternalId: jest.fn((_type: string, externalId: string) =>
        Promise.resolve(`ol_order_${externalId}`)
      ),
      getExternalIds: jest.fn().mockResolvedValue([{ connectionId: 'conn-1', externalId: 'ext-1' }]),
    };
    orderRecords = {
      getOrderRecord: jest.fn().mockResolvedValue({ internalOrderId: 'ol_order_1', sourceConnectionId: 'conn-1' }),
      findByIds: jest.fn().mockResolvedValue([]),
      setUnreadBuyerMessages: jest.fn().mockResolvedValue(undefined),
    };
    orderEmails = { describe: jest.fn(), send: jest.fn() };
    service = new BuyerMessagesService(
      threads,
      integrations as never,
      identifierMapping as never,
      orderRecords as never,
      {
        getCursor: jest.fn((_c: string, key: string) => Promise.resolve(cursors.get(key) ?? null)),
        advanceCursor: jest.fn((_c: string, key: string, value: string) => {
          cursors.set(key, value);
          return Promise.resolve();
        }),
      } as never,
      { enqueue: jest.fn() } as never,
      orderEmails
    );
  });

  afterEach(() => {
    delete process.env.OL_STORE_PII;
  });

  describe('order email', () => {
    const INPUT = { requestId: 'r-1', subject: 'Order', text: 'Hello' };
    const CONTACT = { availability: 'ready', answersGoTo: 'shop@example.com', emails: [] };

    it('should offer email only for a channel that declares its order email reaches the buyer', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({ orderEmailReachesBuyer: true });
      orderEmails.describe.mockResolvedValue(CONTACT);

      const contact = await service.orderContact('ol_order_1');

      expect(contact.capabilities?.reply).toBe('email');
      expect(contact.email).toBe(CONTACT);
    });

    it('should keep the channel own messages when it has both', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({
        orderEmailReachesBuyer: true,
        getOrderCustomerNotes: jest.fn().mockResolvedValue({ mode: 'append', notes: [], privateNote: null }),
        writeOrderCustomerNote: jest.fn(),
      });

      const contact = await service.orderContact('ol_order_1');

      expect(contact.capabilities?.reply).toBe('customer-note');
      expect(contact.email).toBeNull();
      expect(orderEmails.describe).not.toHaveBeenCalled();
    });

    it('should report the part as failed when it could not be read', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({ orderEmailReachesBuyer: true });
      orderEmails.describe.mockRejectedValue(new Error('db down'));

      const contact = await service.orderContact('ol_order_1');

      expect(contact.email).toBeNull();
      expect(contact.failedParts).toEqual(['email']);
    });

    it('should refuse to email through a channel that does not declare it', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({});

      await expect(service.sendOrderEmail('ol_order_1', INPUT, 'user-1')).rejects.toBeInstanceOf(
        BuyerMessageActionNotOfferedError
      );
      expect(orderEmails.send).not.toHaveBeenCalled();
    });

    it('should send with the order it read, not with anything from the request', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({ orderEmailReachesBuyer: true });

      await service.sendOrderEmail('ol_order_1', INPUT, 'user-1');

      expect(orderEmails.send).toHaveBeenCalledWith(
        { internalOrderId: 'ol_order_1', sourceConnectionId: 'conn-1' },
        INPUT,
        'user-1'
      );
    });
  });

  describe('pollConnection', () => {
    /** A channel with `total` changed threads, served `limit` at a time from an offset cursor. */
    function feed(total: number): void {
      adapter.listBuyerThreads.mockImplementation((input: BuyerThreadFeedInput) => {
        const offset = input.fromCursor
          ? (JSON.parse(input.fromCursor) as { offset: number }).offset
          : 0;
        const ids = Array.from({ length: Math.min(input.limit, total - offset) }, (_, i) => String(offset + i));
        const next = offset + ids.length;
        return Promise.resolve({
          threads: ids.map((id) => incoming(id)),
          nextCursor: next < total ? JSON.stringify({ offset: next }) : null,
        });
      });
    }

    it('should resume a sweep longer than one poll from the saved cursor, not from page one', async () => {
      feed(50);

      const first = await service.pollConnection('conn-1', { maxPages: 2, pageLimit: 10 });
      const second = await service.pollConnection('conn-1', { maxPages: 2, pageLimit: 10 });

      expect(first).toMatchObject({ threadsSeen: 20, sweepCompleted: false });
      expect(second).toMatchObject({ threadsSeen: 20, sweepCompleted: false });
      expect(upserted.map((u) => u.externalThreadId)).toEqual(
        Array.from({ length: 40 }, (_, i) => String(i))
      );
      expect(cursors.get(BUYER_MESSAGES_WATERMARK_KEY)).toBeUndefined();
    });

    it('should keep the sweep since, and move the watermark only when the sweep completes', async () => {
      feed(25);
      cursors.set(BUYER_MESSAGES_WATERMARK_KEY, '2026-12-01T00:00:00.000Z');

      await service.pollConnection('conn-1', { maxPages: 2, pageLimit: 10 });
      const last = await service.pollConnection('conn-1', { maxPages: 2, pageLimit: 10 });

      const calls = adapter.listBuyerThreads.mock.calls as Array<[BuyerThreadFeedInput]>;
      const sinces = calls.map(([input]) => input.since);
      expect(new Set(sinces)).toEqual(new Set(['2026-12-01T00:00:00.000Z']));
      expect(last.sweepCompleted).toBe(true);
      expect(cursors.get(BUYER_MESSAGES_SWEEP_KEY)).toBe('');
      expect(cursors.get(BUYER_MESSAGES_WATERMARK_KEY)).not.toBe('2026-12-01T00:00:00.000Z');
    });

    it('should start over when the saved sweep is older than a day', async () => {
      feed(5);
      cursors.set(
        BUYER_MESSAGES_SWEEP_KEY,
        JSON.stringify({ cursor: JSON.stringify({ offset: 3 }), since: null, startedAt: '2020-01-01T00:00:00.000Z' })
      );

      await service.pollConnection('conn-1');

      const [[first]] = adapter.listBuyerThreads.mock.calls as Array<[BuyerThreadFeedInput]>;
      expect(first.fromCursor).toBeNull();
    });

    it('should refresh the unread count of orders already upserted when a later page fails', async () => {
      adapter.listBuyerThreads
        .mockResolvedValueOnce({ threads: [incoming('1')], nextCursor: JSON.stringify({ offset: 1 }) })
        .mockRejectedValueOnce(new Error('HTTP 503'));

      await expect(service.pollConnection('conn-1')).rejects.toThrow('HTTP 503');

      expect(orderRecords.setUnreadBuyerMessages).toHaveBeenCalledWith('ol_order_ext-1', 1);
      // The first page's progress is kept for the next poll.
      const saved = JSON.parse(cursors.get(BUYER_MESSAGES_SWEEP_KEY) as string) as { cursor: string };
      expect(saved.cursor).toBe(JSON.stringify({ offset: 1 }));
    });

    it('should keep the sweep error, and refresh the other orders, when a refresh fails too', async () => {
      adapter.listBuyerThreads
        .mockResolvedValueOnce({ threads: [incoming('1'), incoming('2')], nextCursor: JSON.stringify({ offset: 2 }) })
        .mockRejectedValueOnce(new Error('HTTP 503'));
      orderRecords.setUnreadBuyerMessages.mockRejectedValueOnce(new Error('db'));

      await expect(service.pollConnection('conn-1')).rejects.toThrow('HTTP 503');

      expect(orderRecords.setUnreadBuyerMessages).toHaveBeenCalledWith('ol_order_ext-2', 1);
    });

    it('should fail a finished sweep whose unread count could not be refreshed', async () => {
      feed(1);
      orderRecords.setUnreadBuyerMessages.mockRejectedValueOnce(new Error('db'));

      await expect(service.pollConnection('conn-1')).rejects.toThrow('db');
      expect(cursors.get(BUYER_MESSAGES_WATERMARK_KEY)).toBeUndefined();
    });

    it('should walk past orphans that never link, then start over', async () => {
      feed(0);
      identifierMapping.getInternalId.mockResolvedValue(null);
      const full = Array.from({ length: 50 }, (_, i) => `ext-${String(i).padStart(2, '0')}`);
      threads.findOrphanOrderIds.mockResolvedValueOnce(full).mockResolvedValueOnce(['ext-50']);

      await service.pollConnection('conn-1');
      expect(cursors.get(BUYER_MESSAGES_ORPHAN_AFTER_KEY)).toBe('ext-49');

      await service.pollConnection('conn-1');
      expect(threads.findOrphanOrderIds).toHaveBeenLastCalledWith('conn-1', expect.any(Date), 50, 'ext-49');
      expect(cursors.get(BUYER_MESSAGES_ORPHAN_AFTER_KEY)).toBe('');
    });

    it('should link orphan threads whose order has been imported since', async () => {
      feed(0);
      threads.findOrphanOrderIds.mockResolvedValue(['ext-9', 'ext-unknown']);
      identifierMapping.getInternalId.mockImplementation((_t: string, id: string) =>
        Promise.resolve(id === 'ext-9' ? 'ol_order_9' : null)
      );
      threads.linkOrder.mockResolvedValue(2);

      const result = await service.pollConnection('conn-1');

      expect(threads.linkOrder).toHaveBeenCalledTimes(1);
      expect(threads.linkOrder).toHaveBeenCalledWith('conn-1', 'ext-9', 'ol_order_9');
      expect(result.threadsLinked).toBe(2);
      expect(orderRecords.setUnreadBuyerMessages).toHaveBeenCalledWith('ol_order_9', 1);
    });

    it('should store neither the subject, the buyer nor the preview when OL_STORE_PII=false', async () => {
      process.env.OL_STORE_PII = 'false';
      feed(1);

      await service.pollConnection('conn-1');

      expect(upserted[0]).toMatchObject({ subject: null, buyerLabel: null, lastMessagePreview: null });
    });

    it('should remember a missing permission and report it as skipped', async () => {
      adapter.listBuyerThreads.mockRejectedValue(new BuyerMessagesAccessMissingError('conn-1', 'scope'));

      const result = await service.pollConnection('conn-1');

      expect(result.skipped).toBe('access-missing');
    });

    it('should skip a connection that does not offer OrderSource', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new CapabilityNotSupportedException('k', 'OrderSource'));

      await expect(service.pollConnection('conn-1')).resolves.toMatchObject({ skipped: 'no-reader' });
    });

    it('should skip a switched-off connection', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new ConnectionDisabledException('conn-1', 'disabled'));

      await expect(service.pollConnection('conn-1')).resolves.toMatchObject({ skipped: 'no-reader' });
    });

    it('should not swallow a broken adapter as a channel that reads nothing', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new Error('credentials unreadable'));

      await expect(service.pollConnection('conn-1')).rejects.toThrow('credentials unreadable');
    });
  });

  describe('getThread and markThreadRead', () => {
    const stored = record({
      connectionId: 'conn-1',
      externalThreadId: 't-1',
      kind: 'conversation',
      internalOrderId: 'ol_order_1',
      externalOrderId: 'ext-1',
      offerExternalId: null,
      offerTitle: null,
      subject: null,
      buyerLabel: null,
      lastMessageAt: null,
      lastMessageAuthor: 'buyer',
      lastMessagePreview: null,
      unreadAtSource: true,
      claimStatus: null,
      claimReplyDeadlineAt: null,
      closed: false,
      channelUrl: null,
    });

    it('should read a thread without marking it read anywhere', async () => {
      threads.findById.mockResolvedValue(stored);
      adapter.getBuyerThread.mockResolvedValue({ thread: incoming('t-1'), messages: [] });

      const opened = await service.getThread('rec-t-1');

      expect(opened.record.unread).toBe(true);
      expect(threads.markRead).not.toHaveBeenCalled();
      expect(adapter.markBuyerThreadRead).not.toHaveBeenCalled();
      expect(orderRecords.setUnreadBuyerMessages).not.toHaveBeenCalled();
    });

    it('should mark read in OpenLinker, refresh the order and mirror it to the channel', async () => {
      threads.findById.mockResolvedValue(stored);
      threads.countUnreadForOrder.mockResolvedValue(0);

      await service.markThreadRead('rec-t-1', 'user-1');

      expect(threads.markRead).toHaveBeenCalledWith('rec-t-1', 'user-1', expect.any(Date));
      expect(orderRecords.setUnreadBuyerMessages).toHaveBeenCalledWith('ol_order_1', 0);
      expect(adapter.markBuyerThreadRead).toHaveBeenCalledWith({ externalThreadId: 't-1', kind: 'conversation' });
    });

    it('should keep the OpenLinker read when the channel refuses the read flag', async () => {
      threads.findById.mockResolvedValue(stored);
      adapter.markBuyerThreadRead.mockRejectedValue(new Error('HTTP 500'));

      await expect(service.markThreadRead('rec-t-1', 'user-1')).resolves.toBeUndefined();
      expect(threads.markRead).toHaveBeenCalled();
    });
  });

  describe('coded errors', () => {
    it('should report an unknown order as not found, not an empty contact', async () => {
      orderRecords.getOrderRecord.mockResolvedValue(null);

      await expect(service.orderContact('ol_order_x')).rejects.toBeInstanceOf(BuyerMessageOrderNotFoundError);
    });

    it('should report a channel that offers no message types as an action not offered', async () => {
      await expect(
        service.sendOrderMessageType('ol_order_1', { typeId: 'x', text: null, files: [], coverage: null })
      ).rejects.toBeInstanceOf(BuyerMessageActionNotOfferedError);
    });

    it('should report an order whose channel cannot be reached', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([]);

      await expect(service.writeOrderCustomerNote('ol_order_1', 'Hi')).rejects.toBeInstanceOf(
        BuyerMessageOrderUnreachableError
      );
    });
  });

  describe('orderContact', () => {
    it('should link threads stored before the order was imported', async () => {
      threads.linkOrder.mockResolvedValue(1);

      await service.orderContact('ol_order_1');

      expect(threads.linkOrder).toHaveBeenCalledWith('conn-1', 'ext-1', 'ol_order_1');
      expect(orderRecords.setUnreadBuyerMessages).toHaveBeenCalledWith('ol_order_1', 1);
      expect(threads.linkOrder.mock.invocationCallOrder[0]).toBeLessThan(
        threads.findByOrder.mock.invocationCallOrder[0]
      );
    });
  });
});
