/**
 * InPost Von Halsky Unreadable Answer Exception
 *
 * InPost answered 2xx with a body this plugin cannot use at all: not JSON, or
 * a list without rows. Left retryable, because a truncated body heals.
 *
 * On a write the request WAS accepted. A caller must not read this as "nothing
 * happened", so the client raises `VonHalskyAmbiguousWriteException` there.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyUnreadableAnswerException extends Error {
  constructor(detail: string) {
    super(`InPost Von Halsky sent an answer that cannot be read: ${detail}`);
    this.name = 'VonHalskyUnreadableAnswerException';
    Error.captureStackTrace(this, VonHalskyUnreadableAnswerException);
  }
}
