/**
 * Order Cancel Preflight Service
 *
 * Asks the order's source whether the seller may cancel the order, before a
 * cancel changes anything. Decides by the capability the adapter manifest
 * declares, never by platform.
 *
 * **The manifest is read first, the adapter second.** Building an adapter fails
 * for a disabled connection or lost credentials, and that failure does not say
 * whether the channel has a rule. Reading the declaration first tells the two
 * apart: a channel with no rule keeps cancelling exactly as before, and a
 * channel with one is refused when it cannot be asked.
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderCancelPreflightService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionDisabledException,
  ConnectionNotFoundException,
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type ConnectionPort,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  AdapterNotFoundException,
  CapabilityNotEnabledException,
  CredentialNotFoundException,
  CredentialUnreadableException,
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  AUTH_FAILURE_CLASSIFIER_REGISTRY_TOKEN,
  type AuthFailureClassifierRegistryService,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import {
  isOrderCancelPreflight,
  ORDER_CANCEL_PREFLIGHT_CAPABILITY,
} from '../../domain/ports/capabilities/order-cancel-preflight.capability';
import type { OrderSourcePort } from '../../domain/ports/order-source.port';
import {
  readOrderCancelPreflightAnswer,
  type OrderCancelPreflightAnswer,
  type OrderCancelPreflightVerdict,
} from '../../domain/types/order-cancel-preflight.types';
import type {
  IOrderCancelPreflightService,
  OrderCancelPreflightInput,
} from '../interfaces/order-cancel-preflight.service.interface';

/**
 * How long the channel may take to answer. The caller holds the per-order cancel
 * lock meanwhile, so this must stay below that lock's lifetime.
 */
export const ORDER_CANCEL_PREFLIGHT_BUDGET_MS = 15_000;

@Injectable()
export class OrderCancelPreflightService implements IOrderCancelPreflightService {
  private readonly logger = new Logger(OrderCancelPreflightService.name);

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(AUTH_FAILURE_CLASSIFIER_REGISTRY_TOKEN)
    private readonly authFailures: Pick<AuthFailureClassifierRegistryService, 'isCredentialRejected'>
  ) {}

  async check(input: OrderCancelPreflightInput): Promise<OrderCancelPreflightVerdict> {
    const channelName = await this.findDeclaringChannel(input.sourceConnectionId);
    if (channelName === null) return { status: 'allowed' };

    try {
      const answer = await this.askWithinBudget(input);
      return answer.allowed
        ? { status: 'allowed' }
        : { status: 'blocked', reason: answer.reason, channelName };
    } catch (error) {
      this.logger.warn(
        `order_cancel_preflight_failed order=${input.internalOrderId} connection=${input.sourceConnectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return { status: this.needsConnectionFix(error) ? 'not-ready' : 'unknown', channelName };
    }
  }

  /** Whether the failure stays until somebody changes the connection. */
  private needsConnectionFix(error: unknown): boolean {
    return (
      error instanceof ConnectionDisabledException ||
      error instanceof CapabilityNotEnabledException ||
      error instanceof CredentialNotFoundException ||
      error instanceof CredentialUnreadableException ||
      this.authFailures.isCredentialRejected(error)
    );
  }

  /**
   * The channel's display name when its adapter declares a cancel rule, else
   * `null`. Only a connection or adapter that does not exist reads as "no rule";
   * any other failure propagates, because nothing has been written yet and a
   * guess here could void a label the channel still needs.
   */
  private async findDeclaringChannel(connectionId: string): Promise<string | null> {
    try {
      const connection = await this.connections.get(connectionId);
      const metadata = await this.integrations.resolveAdapterMetadata({
        platformType: connection.platformType,
        adapterKey: connection.adapterKey,
      });
      return metadata.supportedCapabilities.includes(ORDER_CANCEL_PREFLIGHT_CAPABILITY)
        ? (metadata.displayName ?? connection.name)
        : null;
    } catch (error) {
      if (
        error instanceof ConnectionNotFoundException ||
        error instanceof AdapterNotFoundException
      ) {
        return null;
      }
      throw error;
    }
  }

  private async askWithinBudget(
    input: OrderCancelPreflightInput
  ): Promise<OrderCancelPreflightAnswer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${String(ORDER_CANCEL_PREFLIGHT_BUDGET_MS)} ms`)),
        ORDER_CANCEL_PREFLIGHT_BUDGET_MS
      );
    });
    // The call outlives a timeout; without a handler its late rejection would be
    // an unhandled one.
    const asked = this.ask(input);
    asked.catch(() => undefined);
    try {
      return await Promise.race([asked, budget]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async ask(input: OrderCancelPreflightInput): Promise<OrderCancelPreflightAnswer> {
    const externalIds = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Order,
      input.internalOrderId
    );
    const mapping = externalIds.find((entry) => entry.connectionId === input.sourceConnectionId);
    if (!mapping) {
      throw new Error('the order has no external id on its source connection');
    }

    const source = await this.integrations.getCapabilityAdapter<OrderSourcePort>(
      input.sourceConnectionId,
      'OrderSource'
    );
    if (!isOrderCancelPreflight(source)) {
      throw new Error(
        `the adapter declares ${ORDER_CANCEL_PREFLIGHT_CAPABILITY} but does not implement it`
      );
    }

    const answer = readOrderCancelPreflightAnswer(
      await source.checkOrderCancel({ externalOrderId: mapping.externalId })
    );
    if (answer === null) {
      throw new Error('the adapter gave an answer this version does not understand');
    }
    return answer;
  }
}
