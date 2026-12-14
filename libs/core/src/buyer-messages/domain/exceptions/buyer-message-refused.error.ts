/**
 * The channel refused a reply. Carries the channel's own reason verbatim so the
 * operator reads what the channel said; the reply is never reported as sent.
 *
 * @module libs/core/src/buyer-messages/domain/exceptions
 */
export class BuyerMessageRefusedError extends Error {
  constructor(public readonly channelReason: string) {
    super(`The channel refused the message: ${channelReason}`);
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

/** No thread has this id, or the order behind a request does not exist. */
export class BuyerMessageThreadNotFoundError extends Error {
  constructor(public readonly threadId: string) {
    super(`Buyer message thread not found: ${threadId}`);
    this.name = 'BuyerMessageThreadNotFoundError';
    Error.captureStackTrace(this, this.constructor);
  }
}
