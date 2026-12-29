import {
  BuyerMessageRefusedError,
  BuyerMessagesAccessMissingError,
} from '@openlinker/core/buyer-messages';

import { PrestashopApiException } from '../../../domain/exceptions/prestashop-api.exception';
import { PrestashopOlModuleException } from '../../../domain/exceptions/prestashop-ol-module.exception';
import type { IPrestashopWebserviceClient } from '../../http/prestashop-webservice.client.interface';
import {
  PrestashopBuyerMessaging,
  type PrestashopBuyerReplyPort,
} from '../prestashop-buyer-messaging';
import { prestashopShopTimeToIso } from '../prestashop-shop-time';

const thread = {
  id: 7,
  id_order: 41,
  email: 'jan@example.com',
  date_add: '2026-12-01 10:00:00',
  date_upd: '2026-12-02 09:00:00',
};
const checkoutNote = {
  id: 1,
  id_customer_thread: 7,
  id_employee: 0,
  message: 'Proszę zostawić u sąsiada',
  private: 0,
  read: 1,
  date_add: '2026-12-01 10:00:05',
};
const question = {
  id: 2,
  id_customer_thread: 7,
  id_employee: 0,
  message: 'Kiedy wysyłka?',
  private: 0,
  read: 0,
  date_add: '2026-12-02 08:00:00',
};
const staffNote = {
  id: 3,
  id_customer_thread: 7,
  id_employee: 4,
  message: 'notatka',
  private: 1,
  read: 1,
  date_add: '2026-12-02 08:30:00',
};

function client(overrides: Partial<Record<string, unknown[]>> = {}): IPrestashopWebserviceClient {
  const data: Record<string, unknown[]> = {
    customer_threads: [thread],
    customer_messages: [question, checkoutNote, staffNote],
    orders: [{ id: 41, date_add: '2026-12-01 10:00:00' }],
    ...overrides,
  };
  return {
    listResources: jest.fn((resource: string, _f?: unknown, _limit?: number, offset?: number) =>
      Promise.resolve((offset ?? 0) > 0 ? [] : data[resource] ?? [])
    ),
  } as unknown as IPrestashopWebserviceClient;
}

describe('PrestashopBuyerMessaging', () => {
  it('should list a thread without the checkout note and without private staff notes', async () => {
    const out = await new PrestashopBuyerMessaging('c1', client(), null).listBuyerThreads({
      fromCursor: null,
      since: null,
      limit: 50,
    });
    expect(out.nextCursor).toBeNull();
    expect(out.threads).toHaveLength(1);
    expect(out.threads[0]).toMatchObject({
      externalThreadId: '7',
      externalOrderId: '41',
      lastMessageAuthor: 'buyer',
      lastMessagePreview: 'Kiedy wysyłka?',
      unreadAtSource: true,
    });
  });

  it('should skip a thread that holds only the checkout note', async () => {
    const out = await new PrestashopBuyerMessaging(
      'c1',
      client({ customer_messages: [checkoutNote] }),
      null
    ).listBuyerThreads({
      fromCursor: null,
      since: null,
      limit: 50,
    });
    expect(out.threads).toHaveLength(0);
  });

  it('should return the conversation messages oldest first', async () => {
    const contents = await new PrestashopBuyerMessaging('c1', client(), null).getBuyerThread({
      externalThreadId: '7',
      kind: 'conversation',
    });
    expect(contents.messages.map((m) => m.text)).toEqual(['Kiedy wysyłka?']);
  });

  it('should report missing access when the key may not read threads', async () => {
    const http = {
      listResources: jest.fn().mockRejectedValue(new PrestashopApiException('denied', 403)),
    } as unknown as IPrestashopWebserviceClient;
    await expect(
      new PrestashopBuyerMessaging('c1', http, null).listBuyerThreads({
        fromCursor: null,
        since: null,
        limit: 5,
      })
    ).rejects.toBeInstanceOf(BuyerMessagesAccessMissingError);
  });

  it('should send a reply through the module', async () => {
    const replies: PrestashopBuyerReplyPort = {
      postBuyerMessage: jest
        .fn()
        .mockResolvedValue({
          idCustomerMessage: 9,
          dateAdd: '2026-12-02 09:10:00',
          mailSent: true,
        }),
    };
    const result = await new PrestashopBuyerMessaging('c1', client(), replies).replyToBuyer({
      externalThreadId: '7',
      kind: 'conversation',
      text: 'Jutro',
      files: [],
    });
    expect(replies.postBuyerMessage).toHaveBeenCalledWith({
      idCustomerThread: 7,
      message: 'Jutro',
    });
    expect(result).toEqual({
      externalMessageId: '9',
      sentAt: '2026-12-02T09:10:00.000Z',
      buyerEmailed: true,
    });
  });

  it('should report that the buyer was not emailed when the shop saved the reply but sent no mail', async () => {
    const replies: PrestashopBuyerReplyPort = {
      postBuyerMessage: jest
        .fn()
        .mockResolvedValue({ idCustomerMessage: 10, dateAdd: null, mailSent: false }),
    };
    const result = await new PrestashopBuyerMessaging('c1', client(), replies).replyToBuyer({
      externalThreadId: '7',
      kind: 'conversation',
      text: 'Jutro',
      files: [],
    });
    expect(result.buyerEmailed).toBe(false);
  });

  it('should refuse a reply when the module is older than 1.12.0', async () => {
    const replies: PrestashopBuyerReplyPort = {
      postBuyerMessage: jest
        .fn()
        .mockRejectedValue(new PrestashopOlModuleException('c1', 7, 404, 'http-404')),
    };
    const err: unknown = await new PrestashopBuyerMessaging('c1', client(), replies)
      .replyToBuyer({ externalThreadId: '7', kind: 'conversation', text: 'x', files: [] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BuyerMessageRefusedError);
    // A coded reason the operator's copy is chosen by, never OpenLinker's own English.
    expect(err).toMatchObject({ reason: 'module-outdated', providerMessage: null });
  });
});

describe('prestashopShopTimeToIso', () => {
  it("should read a wall-clock time in the shop's zone", () => {
    expect(prestashopShopTimeToIso('2026-12-14 11:35:29', 'Europe/Warsaw')).toBe('2026-12-14T10:35:29.000Z');
    expect(prestashopShopTimeToIso('2026-07-14 11:35:29', 'Europe/Warsaw')).toBe('2026-07-14T09:35:29.000Z');
  });

  it('should read the time as UTC when the zone is unknown', () => {
    expect(prestashopShopTimeToIso('2026-12-14 11:35:29', null)).toBe('2026-12-14T11:35:29.000Z');
  });
});
