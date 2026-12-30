/**
 * Order Email Service (#4735)
 *
 * The seller's email to the buyer of one order, for a channel that has no
 * messages but forwards mail sent to the order's address. Whether a channel
 * does so is checked by the caller, on the adapter.
 *
 * The attempt is written before the mail server is called, under the client's
 * request id. A repeat of the request therefore finds the row and never sends a
 * second email; a row still `sending` means nobody knows how that send ended.
 *
 * @module libs/core/src/buyer-messages/application/services
 * @implements {IOrderEmailService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { readBuyerEmailsDefaultMailbox } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN, IIntegrationsService } from '@openlinker/core/integrations';
import {
  IMailboxService,
  MAILBOX_SERVICE_TOKEN,
  MailboxNotFoundException,
  type MailboxView,
} from '@openlinker/core/mailer';
import type { OrderRecord } from '@openlinker/core/orders';
import {
  normaliseDocumentEmailRecipient,
  scrubEmailAddresses,
} from '@openlinker/core/sales-documents';
import { MAILER_TOKEN, MailerPort } from '@openlinker/core/users';
import { getEnvBoolean } from '@openlinker/shared/config';
import { Logger } from '@openlinker/shared/logging';

import { ORDER_EMAIL_REPOSITORY_TOKEN } from '../../buyer-messages.tokens';
import { BuyerMessageRefusedError } from '../../domain/exceptions/buyer-message-refused.error';
import { OrderEmailRepositoryPort } from '../../domain/ports/order-email-repository.port';
import {
  ORDER_EMAIL_SUBJECT_MAX,
  ORDER_EMAIL_TEXT_MAX,
  type OrderEmailContact,
  type OrderEmailRecord,
  type SendOrderEmailInput,
} from '../../domain/types/order-email.types';
import type { IOrderEmailService } from '../interfaces/order-email.service.interface';

/** The card shows a conversation's worth, not an archive. */
const HISTORY_LIMIT = 50;

@Injectable()
export class OrderEmailService implements IOrderEmailService {
  private readonly logger = new Logger(OrderEmailService.name);

  constructor(
    @Inject(ORDER_EMAIL_REPOSITORY_TOKEN)
    private readonly emails: OrderEmailRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(MAILBOX_SERVICE_TOKEN)
    private readonly mailboxes: IMailboxService,
    @Inject(MAILER_TOKEN)
    private readonly mailer: MailerPort
  ) {}

  async describe(order: OrderRecord): Promise<OrderEmailContact> {
    const [mailbox, emails] = await Promise.all([
      this.defaultMailbox(order.sourceConnectionId),
      this.emails.listByOrder(order.internalOrderId, HISTORY_LIMIT),
    ]);
    const recipient = normaliseDocumentEmailRecipient(order.buyerEmail);
    return {
      availability: !recipient ? 'no-buyer-email' : !mailbox ? 'no-mailbox' : 'ready',
      answersGoTo: mailbox ? (mailbox.replyTo ?? mailbox.fromAddress) : null,
      maxSubjectLength: ORDER_EMAIL_SUBJECT_MAX,
      maxTextLength: ORDER_EMAIL_TEXT_MAX,
      emails,
    };
  }

  async send(
    order: OrderRecord,
    input: SendOrderEmailInput,
    userId: string
  ): Promise<OrderEmailRecord> {
    const earlier = await this.emails.findById(input.requestId);
    if (earlier) return this.answerRepeat(earlier, order.internalOrderId);

    const recipient = normaliseDocumentEmailRecipient(order.buyerEmail);
    if (!recipient) throw new BuyerMessageRefusedError('no-buyer-email');
    const mailbox = await this.defaultMailbox(order.sourceConnectionId);
    if (!mailbox) throw new BuyerMessageRefusedError('no-mailbox');

    const storePii = getEnvBoolean('OL_STORE_PII', true);
    const claimed = await this.emails.claim({
      id: input.requestId,
      internalOrderId: order.internalOrderId,
      connectionId: order.sourceConnectionId,
      mailboxId: mailbox.id,
      recipient: storePii ? recipient : null,
      subject: storePii ? input.subject : null,
      text: storePii ? input.text : null,
      sentByUserId: userId,
    });
    if (!claimed) {
      return this.answerRepeat(
        await this.requireEmail(input.requestId),
        order.internalOrderId
      );
    }

    try {
      await this.mailer.sendEmail({
        to: recipient,
        subject: input.subject,
        text: input.text,
        mailboxId: mailbox.id,
      });
    } catch (error) {
      this.logger.error(
        `Email to the buyer of ${order.internalOrderId} failed: ${this.describeError(error)}`
      );
      await this.settle(input.requestId, 'failed');
      throw new BuyerMessageRefusedError('email-not-sent');
    }
    await this.settle(input.requestId, 'sent');
    return { ...(await this.requireEmail(input.requestId)), status: 'sent' };
  }

  private answerRepeat(earlier: OrderEmailRecord, internalOrderId: string): OrderEmailRecord {
    if (earlier.internalOrderId !== internalOrderId) {
      throw new BuyerMessageRefusedError('message-not-valid');
    }
    if (earlier.status === 'sent') return earlier;
    throw new BuyerMessageRefusedError(
      earlier.status === 'failed' ? 'email-not-sent' : 'email-result-unknown'
    );
  }

  /** The email already left (or did not); a failed write here must not change what the operator is told. */
  private async settle(id: string, status: 'sent' | 'failed'): Promise<void> {
    try {
      await this.emails.settle(id, status);
    } catch (error) {
      this.logger.error(`Order email ${id} stays "sending", it was ${status}: ${this.describeError(error)}`);
    }
  }

  private async requireEmail(id: string): Promise<OrderEmailRecord> {
    const email = await this.emails.findById(id);
    if (!email) throw new BuyerMessageRefusedError('email-result-unknown');
    return email;
  }

  /** Null when the connection names no mailbox, or names one that was deleted. */
  private async defaultMailbox(connectionId: string): Promise<MailboxView | null> {
    const { connection } = await this.integrations.getAdapter(connectionId);
    const mailboxId = readBuyerEmailsDefaultMailbox(connection.config);
    if (!mailboxId) return null;
    try {
      return await this.mailboxes.get(mailboxId);
    } catch (error) {
      if (error instanceof MailboxNotFoundException) return null;
      throw error;
    }
  }

  private describeError(error: unknown): string {
    return scrubEmailAddresses(error instanceof Error ? error.message : String(error));
  }
}
