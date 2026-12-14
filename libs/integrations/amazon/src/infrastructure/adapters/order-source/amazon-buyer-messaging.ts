/**
 * Amazon buyer messaging (#3608)
 *
 * Amazon passes no buyer messages to a seller's integration; they are read and
 * answered in Seller Central. What the SP-API Messaging API allows is to send
 * one of the message types Amazon offers for a given order (`GET
 * /messaging/v1/orders/{id}` lists them in `_links.actions`). The list depends
 * on the order and on what was already sent for it.
 *
 * Files: the types that need a file (an invoice, a legal disclosure ...) are
 * listed but cannot be sent from OpenLinker, which does not upload through the
 * Uploads API; the operator sends those in Seller Central.
 *
 * @module libs/integrations/amazon/src/infrastructure/adapters/order-source
 */
import {
  BuyerMessageRefusedError,
  type OrderMessageType,
  type OrderMessageTypeCommand,
} from '@openlinker/core/buyer-messages';

import { AmazonApiError } from '../../../domain/exceptions/amazon-api.error';
import type { AmazonSpApiClient } from '../../http/amazon-spapi-client';

interface MessagingActionsResponse {
  _links?: { actions?: Array<{ href?: string; name?: string }> };
}

interface TypeRule {
  text: boolean;
  files: { minCount: number; maxCount: number } | null;
  coverage: boolean;
}

/** What each Amazon message type takes (SP-API Messaging v1). Unknown types are not offered. */
const TYPE_RULES: Readonly<Record<string, TypeRule>> = {
  confirmDeliveryDetails: { text: true, files: null, coverage: false },
  confirmOrderDetails: { text: true, files: null, coverage: false },
  confirmServiceDetails: { text: true, files: null, coverage: false },
  unexpectedProblem: { text: true, files: null, coverage: false },
  confirmCustomizationDetails: { text: true, files: { minCount: 1, maxCount: 5 }, coverage: false },
  digitalAccessKey: { text: true, files: { minCount: 1, maxCount: 5 }, coverage: false },
  warranty: { text: false, files: { minCount: 1, maxCount: 5 }, coverage: true },
  legalDisclosure: { text: false, files: { minCount: 1, maxCount: 5 }, coverage: false },
  amazonMotors: { text: false, files: { minCount: 1, maxCount: 5 }, coverage: false },
  invoice: { text: false, files: { minCount: 1, maxCount: 5 }, coverage: false },
};

const TEXT_MAX = 2000;

export class AmazonBuyerMessaging {
  constructor(
    private readonly client: AmazonSpApiClient,
    private readonly marketplaceOf: (externalOrderId: string) => Promise<string>
  ) {}

  async listOrderMessageTypes(input: { externalOrderId: string }): Promise<OrderMessageType[]> {
    const marketplaceId = await this.marketplaceOf(input.externalOrderId);
    const response = await this.client.get<MessagingActionsResponse>(
      `/messaging/v1/orders/${encodeURIComponent(input.externalOrderId)}`,
      { marketplaceIds: [marketplaceId] }
    );
    return (response.data._links?.actions ?? []).flatMap((action) => {
      const id = action.name ?? '';
      const rule = TYPE_RULES[id];
      return rule
        ? [
            {
              id,
              text: rule.text ? { maxLength: TEXT_MAX } : null,
              files: rule.files,
              needsCoverageDates: rule.coverage,
            },
          ]
        : [];
    });
  }

  async sendOrderMessageType(command: OrderMessageTypeCommand): Promise<void> {
    const rule = TYPE_RULES[command.typeId];
    if (!rule) {
      throw new BuyerMessageRefusedError(
        `Amazon does not offer "${command.typeId}" for this order.`
      );
    }
    if (rule.files && rule.files.minCount > command.files.length) {
      throw new BuyerMessageRefusedError('This message needs a file. Send it in Seller Central.');
    }
    if (command.files.length > 0) {
      throw new BuyerMessageRefusedError(
        'Files cannot be sent to Amazon from OpenLinker. Send this message in Seller Central.'
      );
    }
    const marketplaceId = await this.marketplaceOf(command.externalOrderId);
    const body: Record<string, string> = {};
    if (rule.text && command.text) body.text = command.text.slice(0, TEXT_MAX);
    if (rule.coverage && command.coverage) {
      body.coverageStartDate = command.coverage.startDate;
      body.coverageEndDate = command.coverage.endDate;
    }
    try {
      await this.client.post(
        `/messaging/v1/orders/${encodeURIComponent(command.externalOrderId)}/messages/${encodeURIComponent(command.typeId)}`,
        body,
        { marketplaceIds: [marketplaceId] }
      );
    } catch (error) {
      if (error instanceof AmazonApiError && error.statusCode >= 400 && error.statusCode < 500) {
        throw new BuyerMessageRefusedError(error.detail ?? error.message);
      }
      throw error;
    }
  }
}
