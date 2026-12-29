/**
 * Buyer messages domain errors (#3608)
 *
 * Every error carries a code the API maps to an HTTP status and the frontend
 * to its own copy; none of them relies on its English `message`.
 *
 * @module libs/core/src/buyer-messages/domain/exceptions
 */
import type {
  BuyerMessageAction,
  BuyerMessageRefusalReason,
} from '../types/buyer-message.types';

/**
 * The channel refused a reply, or OpenLinker knows the channel would. `reason`
 * is the code the operator's copy is chosen by; `providerMessage` is the
 * channel's own words, set only for `channel-refused`. The reply is never
 * reported as sent.
 */
export class BuyerMessageRefusedError extends Error {
  constructor(
    public readonly reason: BuyerMessageRefusalReason,
    public readonly providerMessage: string | null = null
  ) {
    super(
      `The channel refused the message (${reason})${providerMessage ? `: ${providerMessage}` : ''}`
    );
    this.name = 'BuyerMessageRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The connection has no permission to read or send buyer messages (e.g. a missing OAuth scope). */
export class BuyerMessagesAccessMissingError extends Error {
  constructor(
    public readonly connectionId: string,
    detail?: string
  ) {
    super(
      `Connection ${connectionId} has no access to buyer messages${detail ? `: ${detail}` : ''}`
    );
    this.name = 'BuyerMessagesAccessMissingError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** No thread has this id. */
export class BuyerMessageThreadNotFoundError extends Error {
  constructor(public readonly threadId: string) {
    super(`Buyer message thread not found: ${threadId}`);
    this.name = 'BuyerMessageThreadNotFoundError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** No order has this id. */
export class BuyerMessageOrderNotFoundError extends Error {
  constructor(public readonly internalOrderId: string) {
    super(`Order not found: ${internalOrderId}`);
    this.name = 'BuyerMessageOrderNotFoundError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The order exists, but its channel cannot be reached (connection off, order not mapped there). */
export class BuyerMessageOrderUnreachableError extends Error {
  constructor(public readonly internalOrderId: string) {
    super(`The order's sales channel cannot be reached for ${internalOrderId}`);
    this.name = 'BuyerMessageOrderUnreachableError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The order's channel does not offer this way of contacting the buyer. */
export class BuyerMessageActionNotOfferedError extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly capability: BuyerMessageAction
  ) {
    super(`Connection ${connectionId} does not offer ${capability}`);
    this.name = 'BuyerMessageActionNotOfferedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
