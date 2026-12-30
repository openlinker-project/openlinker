/**
 * InPost Von Halsky Refund In Doubt Exception
 *
 * InPost took a refund request and gave an answer that does not say what
 * happened. Core then marks the refund as unknown and does not send it again.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyRefundInDoubtException extends Error {
  constructor(detail: string) {
    super(
      `InPost Von Halsky did not say clearly what happened to the refund: ${detail}. ` +
        'Check it in the Merchant Portal before you refund again',
    );
    this.name = 'VonHalskyRefundInDoubtException';
    Error.captureStackTrace(this, VonHalskyRefundInDoubtException);
  }
}
