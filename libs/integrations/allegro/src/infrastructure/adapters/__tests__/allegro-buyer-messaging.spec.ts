import { BuyerMessageRefusedError, BuyerMessagesAccessMissingError } from '@openlinker/core/buyer-messages';

import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import { AllegroBuyerMessaging } from '../allegro-buyer-messaging';

const ok = <T>(data: T) => ({ data, status: 200, headers: {} });

function client(): jest.Mocked<IAllegroHttpClient> {
  return {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    putBinary: jest.fn(),
  } as unknown as jest.Mocked<IAllegroHttpClient>;
}

describe('AllegroBuyerMessaging', () => {
  it('should stop the thread sweep at the first thread older than since and then move on to claims', async () => {
    const http = client();
    http.get.mockImplementation((path: string) => {
      if (path === '/messaging/threads') {
        return ok({
          threads: [
            { id: 't-new', read: false, lastMessageDateTime: '2026-12-13T10:00:00Z', interlocutor: { login: 'anna' } },
            { id: 't-old', read: true, lastMessageDateTime: '2026-12-01T10:00:00Z', interlocutor: { login: 'old' } },
          ],
        }) as never;
      }
      return ok({
        messages: [
          {
            id: 'm1',
            createdAt: '2026-12-13T10:00:00Z',
            text: 'Czy mogę dopisać drugą paczkę?',
            type: 'MESSAGE_CENTER',
            author: { login: 'anna', isInterlocutor: true },
            relatesTo: { order: { id: 'order-1' } },
            attachments: [],
          },
        ],
      }) as never;
    });
    const out = await new AllegroBuyerMessaging('c1', http, 'sandbox').listBuyerThreads({
      fromCursor: null,
      since: '2026-12-10T00:00:00Z',
      limit: 20,
    });
    expect(out.threads.map((t) => t.externalThreadId)).toEqual(['t-new']);
    expect(out.threads[0]).toMatchObject({
      kind: 'conversation',
      externalOrderId: 'order-1',
      lastMessageAuthor: 'buyer',
      unreadAtSource: true,
    });
    expect(JSON.parse(out.nextCursor!)).toEqual({ family: 'issues', offset: 0 });
  });

  it('should treat a message with an offer and no order as a pre-sale question', async () => {
    const http = client();
    http.get.mockImplementation((path: string) =>
      path === '/messaging/threads'
        ? (ok({ threads: [{ id: 't1', read: false, lastMessageDateTime: '2026-12-13T10:00:00Z' }] }) as never)
        : (ok({
            messages: [
              {
                id: 'm', createdAt: '2026-12-13T10:00:00Z', text: 'Data palenia?', type: 'ASK_QUESTION',
                author: { login: 'adam', isInterlocutor: true }, relatesTo: { offer: { id: '777' } }, attachments: [],
              },
            ],
          }) as never)
    );
    const out = await new AllegroBuyerMessaging('c1', http, 'sandbox').listBuyerThreads({ fromCursor: null, since: null, limit: 20 });
    expect(out.threads[0]).toMatchObject({ externalOrderId: null, offer: { externalOfferId: '777' } });
  });

  it('should map a claim with a pending decision as unread and open, and a closed one as closed', async () => {
    const http = client();
    http.get.mockResolvedValue(
      ok({
        issues: [
          { id: 'i1', type: 'CLAIM', checkoutForm: { id: 'o1' }, currentState: { status: 'CLAIM_SUBMITTED', chatActive: true }, chat: { lastMessage: { createdAt: '2026-12-13T10:00:00Z' } } },
          { id: 'i2', type: 'CLAIM', checkoutForm: { id: 'o2' }, currentState: { status: 'CLAIM_ACCEPTED', chatActive: false }, chat: { lastMessage: { createdAt: '2026-12-13T09:00:00Z' } } },
        ],
      }) as never
    );
    const out = await new AllegroBuyerMessaging('c1', http, 'production').listBuyerThreads({
      fromCursor: JSON.stringify({ family: 'issues', offset: 0 }),
      since: '2026-12-01T00:00:00Z',
      limit: 20,
    });
    expect(out.threads).toEqual([
      expect.objectContaining({ externalThreadId: 'issue:i1', kind: 'claim', unreadAtSource: true, closed: false }),
      expect.objectContaining({ externalThreadId: 'issue:i2', unreadAtSource: false, closed: true }),
    ]);
    expect(out.threads[0].channelUrl).toBe('https://salescenter.allegro.pl/orders/o1');
    expect(out.nextCursor).toBeNull();
  });

  it("should attribute Allegro's own claim notes to the channel, not to the seller (#4624)", async () => {
    const http = client();
    http.get.mockImplementation((path: string) => {
      if (path.endsWith('/chat')) {
        return ok({
          chat: [
            { id: 'c1', createdAt: '2026-12-13T09:00:00Z', text: 'Podsumowanie problemu', author: { role: 'SYSTEM' } },
            { id: 'c2', createdAt: '2026-12-13T10:00:00Z', text: 'Pęknięte ucho', author: { role: 'BUYER' } },
            { id: 'c3', createdAt: '2026-12-13T11:00:00Z', text: 'Prosimy o zdjęcie', author: { role: 'SELLER' } },
          ],
        }) as never;
      }
      return ok({ id: 'i1', type: 'CLAIM', currentState: { status: 'CLAIM_SUBMITTED', chatActive: true } }) as never;
    });
    const out = await new AllegroBuyerMessaging('c1', http, 'sandbox').getBuyerThread({
      externalThreadId: 'issue:i1',
      kind: 'claim',
    });
    expect(out.messages.map((m) => m.author)).toEqual(['system', 'buyer', 'seller']);
  });

  it('should report a 403 as missing access, never as an expired sign-in', async () => {
    const http = client();
    http.get.mockRejectedValue(new AllegroApiException('Forbidden', 403));
    await expect(
      new AllegroBuyerMessaging('c1', http, 'sandbox').listBuyerThreads({ fromCursor: null, since: null, limit: 20 })
    ).rejects.toBeInstanceOf(BuyerMessagesAccessMissingError);
  });

  it("should carry Allegro's own reason when a reply is refused", async () => {
    const http = client();
    http.post.mockRejectedValue(
      new AllegroApiException('Bad request', 422, '{}', '/x', [{ code: 'X', message: 'm', userMessage: 'Przekroczono limit wiadomości.' }])
    );
    const err = await new AllegroBuyerMessaging('c1', http, 'sandbox')
      .replyToBuyer({ externalThreadId: 't1', kind: 'conversation', text: 'Tak', files: [] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BuyerMessageRefusedError);
    expect((err as BuyerMessageRefusedError).reason).toBe('channel-refused');
    expect((err as BuyerMessageRefusedError).providerMessage).toBe('Przekroczono limit wiadomości.');
  });

  it('should carry no text when Allegro gives none', async () => {
    const http = client();
    http.post.mockRejectedValue(new AllegroApiException('Allegro API returned HTTP 422', 422, '{}', '/x', []));
    await expect(
      new AllegroBuyerMessaging('c1', http, 'sandbox').replyToBuyer({ externalThreadId: 't1', kind: 'conversation', text: 'Tak', files: [] })
    ).rejects.toMatchObject({ reason: 'channel-refused', providerMessage: null });
  });

  it('should declare and upload each file before posting a reply that references them', async () => {
    const http = client();
    http.post.mockImplementation((path: string) =>
      path === '/messaging/message-attachments' ? (ok({ id: 'att-1' }) as never) : (ok({ id: 'm9', createdAt: '2026-12-13T11:00:00Z' }) as never)
    );
    http.putBinary.mockResolvedValue(ok({ id: 'att-1' }) as never);
    const res = await new AllegroBuyerMessaging('c1', http, 'sandbox').replyToBuyer({
      externalThreadId: 't1',
      kind: 'conversation',
      text: 'W załączniku',
      files: [{ fileName: 'a.pdf', mimeType: 'application/pdf', content: new Uint8Array([1, 2, 3]) }],
    });
    expect(http.putBinary).toHaveBeenCalledWith('/messaging/message-attachments/att-1', 'application/pdf', expect.any(Uint8Array), expect.anything());
    expect(http.post).toHaveBeenLastCalledWith(
      '/messaging/threads/t1/messages',
      { text: 'W załączniku', attachments: [{ id: 'att-1' }] },
      expect.anything()
    );
    expect(res).toEqual({ externalMessageId: 'm9', sentAt: '2026-12-13T11:00:00Z' });
  });
});
