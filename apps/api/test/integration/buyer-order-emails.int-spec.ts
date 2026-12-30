/**
 * Buyer Order Emails Integration Test (#4735)
 *
 * Real Postgres: one request id is one row even when two requests race, and an
 * order reads back only its own emails. The buyer data retention specs cover
 * the removal of the recipient, the subject and the text.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'crypto';

import {
  ORDER_EMAIL_REPOSITORY_TOKEN,
  type ClaimOrderEmailInput,
} from '@openlinker/core/buyer-messages';
import type { OrderEmailRepository } from '@openlinker/core/buyer-messages/infrastructure/persistence/repositories/order-email.repository';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from './setup';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';

function input(internalOrderId: string, id: string = randomUUID()): ClaimOrderEmailInput {
  return {
    id,
    internalOrderId,
    connectionId: CONNECTION_ID,
    mailboxId: randomUUID(),
    recipient: 'abc@relay.example',
    subject: 'Order',
    text: 'Hello',
    sentByUserId: 'user-1',
  };
}

describe('buyer_order_emails (integration)', () => {
  let harness: IntegrationTestHarness;
  let emails: OrderEmailRepository;

  beforeAll(async () => {
    harness = await getTestHarness();
    emails = harness.getApp().get<OrderEmailRepository>(ORDER_EMAIL_REPOSITORY_TOKEN, { strict: false });
  });
  afterEach(async () => resetTestHarness());
  afterAll(async () => teardownTestHarness());

  it('should let one of two racing claims of a request id through', async () => {
    const claim = input('ol_order_a');

    const results = await Promise.all([emails.claim(claim), emails.claim(claim)]);

    expect(results.sort()).toEqual([false, true]);
    expect(await emails.listByOrder('ol_order_a', 10)).toHaveLength(1);
  });

  it('should settle a send once and list only the emails of the order', async () => {
    const sent = input('ol_order_a');
    await emails.claim(sent);
    await emails.claim(input('ol_order_b'));

    await emails.settle(sent.id, 'sent');
    await emails.settle(sent.id, 'failed');

    const list = await emails.listByOrder('ol_order_a', 10);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: sent.id, status: 'sent', subject: 'Order', text: 'Hello' });
    expect(list[0]).not.toHaveProperty('recipient');
  });
});
