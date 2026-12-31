/**
 * Order Email Service Tests (#4735)
 *
 * Who the email goes to and from, that one request sends one email, what each
 * refusal is, and what is kept when personal data is not stored.
 *
 * @module libs/core/src/buyer-messages/application/services
 */
import { MailboxNotFoundException } from '@openlinker/core/mailer';
import type { OrderRecord } from '@openlinker/core/orders';

import type { ClaimOrderEmailInput, OrderEmailRecord } from '../../../domain/types/order-email.types';
import { OrderEmailService } from '../order-email.service';

const ORDER_ID = 'ol_order_1';
const INPUT = { requestId: 'r-1', subject: 'Order KP9', text: 'Hello' };

function order(buyerEmail: string | undefined = 'abc@relay.example'): OrderRecord {
  return { internalOrderId: ORDER_ID, sourceConnectionId: 'conn-1', buyerEmail } as OrderRecord;
}

describe('OrderEmailService', () => {
  let rows: Map<string, OrderEmailRecord>;
  let claimed: ClaimOrderEmailInput[];
  let emails: { claim: jest.Mock; settle: jest.Mock; findById: jest.Mock; listByOrder: jest.Mock };
  let mailboxes: { get: jest.Mock };
  let mailer: { sendEmail: jest.Mock };
  let config: Record<string, unknown>;
  let service: OrderEmailService;

  beforeEach(() => {
    rows = new Map();
    claimed = [];
    emails = {
      claim: jest.fn((i: ClaimOrderEmailInput) => {
        if (rows.has(i.id)) return Promise.resolve(false);
        claimed.push(i);
        rows.set(i.id, {
          id: i.id,
          internalOrderId: i.internalOrderId,
          status: 'sending',
          subject: i.subject,
          text: i.text,
          sentByUserId: i.sentByUserId,
          createdAt: new Date(),
        });
        return Promise.resolve(true);
      }),
      settle: jest.fn((id: string, status: 'sent' | 'failed') => {
        const row = rows.get(id);
        if (row) rows.set(id, { ...row, status });
        return Promise.resolve();
      }),
      findById: jest.fn((id: string) => Promise.resolve(rows.get(id) ?? null)),
      listByOrder: jest.fn(() => Promise.resolve([...rows.values()])),
    };
    mailboxes = {
      get: jest.fn().mockResolvedValue({ id: 'mb-1', fromAddress: 'shop@example.com', replyTo: null }),
    };
    mailer = { sendEmail: jest.fn().mockResolvedValue(undefined) };
    config = { buyerEmails: { mailboxId: 'mb-1' } };
    service = new OrderEmailService(
      emails,
      { getAdapter: jest.fn(() => Promise.resolve({ connection: { config } })) } as never,
      mailboxes as never,
      mailer
    );
  });

  afterEach(() => {
    delete process.env.OL_STORE_PII;
  });

  it("should send to the order address from the connection's default mailbox and record it", async () => {
    const sent = await service.send(order(), INPUT, 'user-1');

    expect(mailer.sendEmail).toHaveBeenCalledWith({
      to: 'abc@relay.example',
      subject: 'Order KP9',
      text: 'Hello',
      mailboxId: 'mb-1',
    });
    expect(sent).toMatchObject({ status: 'sent', subject: 'Order KP9', sentByUserId: 'user-1' });
    expect(claimed[0].recipient).toBe('abc@relay.example');
  });

  it('should write the attempt before the mail server is called', async () => {
    mailer.sendEmail.mockImplementation(() => {
      expect(rows.get('r-1')?.status).toBe('sending');
      return Promise.resolve();
    });

    await service.send(order(), INPUT, 'user-1');

    expect(mailer.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('should send one email when the same request comes twice', async () => {
    await service.send(order(), INPUT, 'user-1');
    const again = await service.send(order(), INPUT, 'user-1');

    expect(again.status).toBe('sent');
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('should send one email when two equal requests race', async () => {
    const results = await Promise.allSettled([
      service.send(order(), INPUT, 'user-1'),
      service.send(order(), INPUT, 'user-1'),
    ]);

    expect(mailer.sendEmail).toHaveBeenCalledTimes(1);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  });

  it('should not resend a request whose first send never reported back', async () => {
    rows.set('r-1', {
      id: 'r-1',
      internalOrderId: ORDER_ID,
      status: 'sending',
      subject: null,
      text: null,
      sentByUserId: 'user-1',
      createdAt: new Date(),
    });

    await expect(service.send(order(), INPUT, 'user-1')).rejects.toMatchObject({
      reason: 'email-result-unknown',
    });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should refuse a request id that belongs to another order', async () => {
    await service.send(order(), INPUT, 'user-1');
    const other = { ...order(), internalOrderId: 'ol_order_2' } as OrderRecord;

    await expect(service.send(other, INPUT, 'user-1')).rejects.toMatchObject({
      reason: 'message-not-valid',
    });
  });

  it('should record a failed send and say so', async () => {
    mailer.sendEmail.mockRejectedValue(new Error('550 rejected'));

    await expect(service.send(order(), INPUT, 'user-1')).rejects.toMatchObject({
      reason: 'email-not-sent',
    });
    expect(rows.get('r-1')?.status).toBe('failed');
  });

  it('should still report an email that left when its result could not be saved', async () => {
    emails.settle.mockRejectedValue(new Error('db down'));

    await expect(service.send(order(), INPUT, 'user-1')).resolves.toMatchObject({ status: 'sent' });
  });

  it.each([undefined, 'not-an-address'])('should refuse an order with buyer email %p', async (email) => {
    const noEmail = { ...order(), buyerEmail: email } as OrderRecord;

    await expect(service.send(noEmail, INPUT, 'user-1')).rejects.toMatchObject({
      reason: 'no-buyer-email',
    });
    expect((await service.describe(noEmail)).availability).toBe('no-buyer-email');
  });

  it('should refuse when the connection has no mailbox', async () => {
    config = {};

    await expect(service.send(order(), INPUT, 'user-1')).rejects.toMatchObject({ reason: 'no-mailbox' });
    expect(emails.claim).not.toHaveBeenCalled();
  });

  it('should treat a deleted mailbox as no mailbox', async () => {
    mailboxes.get.mockRejectedValue(new MailboxNotFoundException('mb-1'));

    expect(await service.describe(order())).toMatchObject({
      availability: 'no-mailbox',
      answersGoTo: null,
    });
  });

  it('should name the Reply-To of the mailbox as the place answers go to', async () => {
    mailboxes.get.mockResolvedValue({
      id: 'mb-1',
      fromAddress: 'noreply@example.com',
      replyTo: 'help@example.com',
    });

    expect(await service.describe(order())).toMatchObject({
      availability: 'ready',
      answersGoTo: 'help@example.com',
    });
  });

  it('should keep no recipient, subject or text when personal data is not stored', async () => {
    process.env.OL_STORE_PII = 'false';

    await service.send(order(), INPUT, 'user-1');

    expect(claimed[0]).toMatchObject({ recipient: null, subject: null, text: null });
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1);
  });
});
