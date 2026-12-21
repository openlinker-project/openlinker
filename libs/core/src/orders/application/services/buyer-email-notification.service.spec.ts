import type { ModuleRef } from '@nestjs/core';
import {
  ConnectionNotFoundException,
  type Connection,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import type { MailerPort } from '@openlinker/core/users';
import { InMemoryCacheAdapter } from '@openlinker/shared/cache/testing';
import type { BuyerEmailDeliveryRepositoryPort } from '../../domain/ports/buyer-email-delivery-repository.port';
import { BuyerEmailDelivery } from '../../domain/entities/buyer-email-delivery.entity';
import { BUYER_EMAIL_TEST_SEND_LIMIT } from '../../domain/types/buyer-email-delivery.types';
import { BuyerEmailNotificationService } from './buyer-email-notification.service';

const connection = (config: Record<string, unknown>, enabledCapabilities: string[]): Connection =>
  ({ id: 'conn-1', config, enabledCapabilities }) as unknown as Connection;

const optedIn = {
  buyerEmails: {
    enabled: true,
    mailboxId: 'mb-default',
    templates: { shipped: { enabled: true, replyTo: 'help@shop.pl' } },
  },
};

/** A connection that has a default mailbox and nothing else configured (#4472). */
const withMailbox = { buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-default' } };

describe('BuyerEmailNotificationService', () => {
  let repository: jest.Mocked<BuyerEmailDeliveryRepositoryPort>;
  let connections: jest.Mocked<Pick<ConnectionPort, 'get'>>;
  let mailer: jest.Mocked<MailerPort>;
  let service: BuyerEmailNotificationService;

  const input = {
    internalOrderId: 'ol_order_1',
    connectionId: 'conn-1',
    templateKey: 'shipped' as const,
    subjectRef: 'ol_order_1',
    recipient: 'buyer@allegromail.pl',
    subject: 'Shipped',
    text: 'Your parcel is on its way',
  };

  beforeEach(() => {
    const delivery = (
      row: {
        internalOrderId: string;
        connectionId: string;
        subjectRef: string;
        recipient: string | null;
      },
      outcome: 'pending' | 'suppressed'
    ): BuyerEmailDelivery =>
      new BuyerEmailDelivery(
        'd-1',
        row.internalOrderId,
        row.connectionId,
        'shipped',
        row.subjectRef,
        outcome,
        null,
        row.recipient,
        new Date()
      );
    repository = {
      recordSuppression: jest.fn((row) => Promise.resolve(delivery(row, 'suppressed'))),
      claimSend: jest.fn((row) => Promise.resolve(delivery(row, 'pending'))),
      settleClaim: jest.fn().mockResolvedValue(undefined),
      releaseClaim: jest.fn().mockResolvedValue(undefined),
      listByOrder: jest.fn(),
      clearRecipientsForOrder: jest.fn(),
    };
    connections = { get: jest.fn() };
    mailer = { sendEmail: jest.fn() };
    const moduleRef = { get: jest.fn(() => mailer) } as unknown as ModuleRef;
    service = new BuyerEmailNotificationService(
      repository,
      connections as unknown as ConnectionPort,
      moduleRef,
      new InMemoryCacheAdapter()
    );
  });

  it('should send for a connection whose old buyer-email switches are off (#4472: the rule decides)', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['OfferManager']));

    const result = await service.send(input);

    expect(result).toEqual({ status: 'sent', deliveryId: 'd-1' });
    expect(repository.recordSuppression).not.toHaveBeenCalled();
  });

  it('should send nothing and record mailbox-off when the rule switches the connection off', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['OfferManager']));

    const result = await service.send({ ...input, senders: { 'conn-1': 'none' } });

    expect(result).toMatchObject({ status: 'suppressed', reason: 'mailbox-off' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should send nothing and record no-mailbox when neither the rule nor the connection names one', async () => {
    connections.get.mockResolvedValue(connection({}, ['OfferManager']));

    const result = await service.send(input);

    expect(result).toMatchObject({ status: 'suppressed', reason: 'no-mailbox' });
    expect(repository.recordSuppression).toHaveBeenCalledWith(
      expect.objectContaining({ suppressionReason: 'no-mailbox' })
    );
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should fail, not record no-mailbox, when the connection cannot be read', async () => {
    connections.get.mockRejectedValue(new Error('connection timeout'));

    const result = await service.send(input);

    expect(result.status).toBe('failed');
    expect(repository.recordSuppression).not.toHaveBeenCalled();
  });

  it('should claim the slot, send without a per-template reply-to and settle it as sent', async () => {
    connections.get.mockResolvedValue(connection(optedIn, ['OfferManager']));

    const result = await service.send(input);

    expect(result).toEqual({ status: 'sent', deliveryId: 'd-1' });
    expect(repository.claimSend).toHaveBeenCalledTimes(1);
    expect(mailer.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: input.recipient, mailboxId: 'mb-default' })
    );
    expect(mailer.sendEmail.mock.calls[0][0]).not.toHaveProperty('replyTo');
    expect(repository.settleClaim).toHaveBeenCalledWith('d-1', 'sent');
    expect(repository.claimSend.mock.invocationCallOrder[0]).toBeLessThan(
      mailer.sendEmail.mock.invocationCallOrder[0]
    );
  });

  it('should record bounced when the mail server refuses the recipient', async () => {
    connections.get.mockResolvedValue(connection(optedIn, ['OfferManager']));
    mailer.sendEmail.mockRejectedValue(
      Object.assign(new Error('550 no such user'), { responseCode: 550, command: 'RCPT TO' })
    );

    const result = await service.send(input);

    expect(result.status).toBe('bounced');
    expect(repository.settleClaim).toHaveBeenCalledWith('d-1', 'bounced');
    expect(repository.releaseClaim).not.toHaveBeenCalled();
  });

  it('should not send when the subject slot is already held', async () => {
    connections.get.mockResolvedValue(connection(optedIn, ['OfferManager']));
    repository.claimSend.mockResolvedValue(null);

    const result = await service.send(input);

    expect(result).toMatchObject({ status: 'suppressed', reason: 'already-sent' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
    expect(repository.recordSuppression).toHaveBeenCalledWith(
      expect.objectContaining({ suppressionReason: 'already-sent' })
    );
  });

  it('should release the slot when the transport is unreachable', async () => {
    connections.get.mockResolvedValue(connection(optedIn, ['OfferManager']));
    mailer.sendEmail.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const result = await service.send(input);

    expect(result.status).toBe('failed');
    expect(repository.releaseClaim).toHaveBeenCalledWith('d-1');
    expect(repository.settleClaim).not.toHaveBeenCalled();
  });

  it('should still report sent when settling the claim fails, since the email has gone', async () => {
    connections.get.mockResolvedValue(connection(optedIn, ['OfferManager']));
    repository.settleClaim.mockRejectedValue(new Error('db down'));

    const result = await service.send(input);

    expect(result).toEqual({ status: 'sent', deliveryId: 'd-1' });
  });
});

describe('BuyerEmailNotificationService.sendTest (#3555)', () => {
  const testInput = {
    actorUserId: 'user-1',
    connectionId: 'conn-1',
    templateKey: 'shipped' as const,
    to: 'me@shop.pl',
    subject: 'Test',
    text: 'Body',
  };
  let connections: jest.Mocked<Pick<ConnectionPort, 'get'>>;
  let mailer: jest.Mocked<MailerPort>;
  let repository: jest.Mocked<BuyerEmailDeliveryRepositoryPort>;
  let service: BuyerEmailNotificationService;

  beforeEach(() => {
    connections = { get: jest.fn() };
    mailer = { sendEmail: jest.fn() };
    repository = {
      recordSuppression: jest.fn(),
      claimSend: jest.fn(),
      settleClaim: jest.fn(),
      releaseClaim: jest.fn(),
      listByOrder: jest.fn(),
      clearRecipientsForOrder: jest.fn(),
    };
    service = new BuyerEmailNotificationService(
      repository,
      connections as unknown as ConnectionPort,
      { get: jest.fn(() => mailer) } as unknown as ModuleRef,
      new InMemoryCacheAdapter()
    );
  });

  it('should refuse a test when the connection has no default mailbox (#4472)', async () => {
    connections.get.mockResolvedValue(connection({}, ['ProductMaster']));

    const result = await service.sendTest(testInput);

    expect(result).toMatchObject({ status: 'refused', reason: 'no-mailbox' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should send through the connection default mailbox even when the connection has not opted in', async () => {
    connections.get.mockResolvedValue(
      connection(
        {
          buyerEmails: {
            enabled: false,
            mailboxId: 'mb-default',
            templates: { shipped: { enabled: false, replyTo: 'help@x.pl' } },
          },
        },
        ['ProductMaster']
      )
    );

    const result = await service.sendTest(testInput);

    expect(result).toEqual({ status: 'sent' });
    expect(mailer.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'me@shop.pl', mailboxId: 'mb-default' })
    );
    expect(repository.claimSend).not.toHaveBeenCalled();
    expect(repository.recordSuppression).not.toHaveBeenCalled();
  });

  it('should send the test from the sender the editor picked for the connection (#4472)', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['ProductMaster']));

    const result = await service.sendTest({ ...testInput, senders: { 'conn-1': 'mb-faktury' } });

    expect(result).toEqual({ status: 'sent' });
    expect(mailer.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: 'mb-faktury' }));
  });

  it('should refuse the test when the editor switched the connection off', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['ProductMaster']));

    const result = await service.sendTest({ ...testInput, senders: { 'conn-1': 'none' } });

    expect(result).toMatchObject({ status: 'refused', reason: 'no-mailbox' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should send a test with no connection from the account-email mailbox (a rule emailing a fixed address)', async () => {
    const { connectionId: _connection, templateKey: _template, ...rest } = testInput;
    void _connection;
    void _template;

    const result = await service.sendTest(rest);

    expect(result).toEqual({ status: 'sent' });
    expect(connections.get).not.toHaveBeenCalled();
    expect(mailer.sendEmail.mock.calls[0][0]).not.toHaveProperty('mailboxId');
  });

  it('should send a formatted test as sanitized html with a plain-text part', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['ProductMaster']));

    await service.sendTest({
      ...testInput,
      bodyFormat: 'html',
      text: '<p>Hej <strong>Anna</strong></p><script>x()</script><p>Pa</p>',
    });

    const sent = mailer.sendEmail.mock.calls[0][0];
    expect(sent.html).toBe('<p>Hej <strong>Anna</strong></p><p>Pa</p>');
    expect(sent.text).toBe('Hej Anna\nPa');
  });

  it('should answer connection-not-found only when the connection is missing', async () => {
    connections.get.mockRejectedValue(new ConnectionNotFoundException('conn-1'));

    const result = await service.sendTest(testInput);

    expect(result).toMatchObject({ status: 'refused', reason: 'connection-not-found' });
  });

  it('should let any other connection read failure propagate', async () => {
    connections.get.mockRejectedValue(new Error('connection terminated'));

    await expect(service.sendTest(testInput)).rejects.toThrow('connection terminated');
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should refuse order-confirmed on a marketplace connection, without sending', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['OfferManager', 'OrderSource']));

    const result = await service.sendTest({ ...testInput, templateKey: 'order-confirmed' });

    expect(result).toMatchObject({ status: 'refused', reason: 'template-not-allowed' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should refuse an address that is not a single email', async () => {
    const result = await service.sendTest({ ...testInput, to: 'a@b.pl, c@d.pl' });

    expect(result).toMatchObject({ status: 'refused', reason: 'invalid-address' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should answer failed without the transport message when the send throws', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['ProductMaster']));
    mailer.sendEmail.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:587'));

    const result = await service.sendTest(testInput);

    expect(result.status).toBe('failed');
    expect(JSON.stringify(result)).not.toContain('10.0.0.5');
  });

  it('should refuse with rate-limited once an actor exceeds the test-send limit, without sending', async () => {
    connections.get.mockResolvedValue(connection({}, ['ProductMaster']));
    for (let i = 0; i < BUYER_EMAIL_TEST_SEND_LIMIT; i += 1) {
      await service.sendTest(testInput);
    }
    mailer.sendEmail.mockClear();

    const result = await service.sendTest(testInput);

    expect(result).toMatchObject({ status: 'refused', reason: 'rate-limited' });
    expect(mailer.sendEmail).not.toHaveBeenCalled();
  });

  it('should count the test-send limit per actor', async () => {
    connections.get.mockResolvedValue(connection(withMailbox, ['ProductMaster']));
    for (let i = 0; i < BUYER_EMAIL_TEST_SEND_LIMIT; i += 1) {
      await service.sendTest(testInput);
    }

    await expect(service.sendTest({ ...testInput, actorUserId: 'user-2' })).resolves.toEqual({
      status: 'sent',
    });
  });
});
