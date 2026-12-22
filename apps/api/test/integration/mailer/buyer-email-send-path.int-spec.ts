/**
 * Buyer email send path Integration Test (#4472)
 *
 * Through the real application and real Postgres: a buyer email goes out
 * through the mailbox the rule picked for the order's connection, else the
 * connection's default mailbox, and the delivery row records that mailbox. The
 * mailer itself is the one seam stubbed, since there is no SMTP server.
 *
 * @module apps/api/test/integration/mailer
 */
import { MAILBOX_SERVICE_TOKEN, type IMailboxService } from '@openlinker/core/mailer';
import {
  BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN,
  type IBuyerEmailNotificationService,
} from '@openlinker/core/orders';
import { BuyerEmailDeliveryOrmEntity } from '@openlinker/core/orders/infrastructure/persistence/entities/buyer-email-delivery.orm-entity';
import { MAILER_TOKEN, type MailerPort } from '@openlinker/core/users';
import { createTestConnection } from '../helpers/test-connection.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness, type IntegrationTestHarness } from '../setup';

const MAILBOX_INPUT = {
  fromName: '',
  replyTo: null,
  smtpHost: 'smtp.test.example',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: 'user',
};

describe('buyer email send path (integration, #4472)', () => {
  let harness: IntegrationTestHarness;
  let mailboxes: IMailboxService;
  let notifications: IBuyerEmailNotificationService;
  let sendEmail: jest.SpyInstance;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  beforeEach(() => {
    const app = harness.getApp();
    mailboxes = app.get<IMailboxService>(MAILBOX_SERVICE_TOKEN, { strict: false });
    notifications = app.get<IBuyerEmailNotificationService>(BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN, { strict: false });
    sendEmail = jest.spyOn(app.get<MailerPort>(MAILER_TOKEN, { strict: false }), 'sendEmail').mockResolvedValue();
  });

  afterEach(async () => {
    sendEmail.mockRestore();
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function shopWithDefault(defaultMailboxId: string): Promise<string> {
    const connection = await createTestConnection(harness.getDataSource(), {
      enabledCapabilities: ['OrderSource', 'ProductMaster'],
      config: { buyerEmails: { enabled: false, templates: {}, mailboxId: defaultMailboxId } },
    });
    return connection.id;
  }

  const send = (connectionId: string, senders?: Record<string, string>) =>
    notifications.send({
      internalOrderId: 'ol_order_send_path',
      connectionId,
      templateKey: 'shipped',
      subjectRef: 'ol_order_send_path',
      recipient: 'buyer@example.com',
      subject: 'Shipped',
      text: 'On its way',
      ...(senders ? { senders } : {}),
    });

  const storedMailbox = async (): Promise<string | null> =>
    (await harness.getDataSource().getRepository(BuyerEmailDeliveryOrmEntity).findOneByOrFail({
      internalOrderId: 'ol_order_send_path',
    })).mailboxId;

  it("should send from the connection's default mailbox and record it", async () => {
    const fallback = await mailboxes.create({ ...MAILBOX_INPUT, fromAddress: 'shop@a.example' }, 'pass');
    const connectionId = await shopWithDefault(fallback.id);

    const result = await send(connectionId);

    expect(result.status).toBe('sent');
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: fallback.id }));
    expect(await storedMailbox()).toBe(fallback.id);
  });

  it("should send from the rule's own pick for the connection over its default", async () => {
    const fallback = await mailboxes.create({ ...MAILBOX_INPUT, fromAddress: 'shop@a.example' }, 'pass');
    const picked = await mailboxes.create({ ...MAILBOX_INPUT, fromAddress: 'ship@a.example' }, 'pass');
    const connectionId = await shopWithDefault(fallback.id);

    await send(connectionId, { [connectionId]: picked.id });

    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: picked.id }));
    expect(await storedMailbox()).toBe(picked.id);
  });
});
