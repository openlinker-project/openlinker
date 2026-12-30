/**
 * What to tell the operator when a channel refused a buyer message (#3609).
 *
 * `BUYER_MESSAGE_REFUSED` carries a coded `params.reason`. Only
 * `channel-refused` comes with the channel's own words (`providerMessage`),
 * shown verbatim; every other reason has a plain sentence in the locale files.
 * An unknown reason (a newer API) falls back to the generic refusal.
 *
 * @module apps/web/src/features/buyer-messages/lib
 */
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';

export const BuyerMessageRefusalReasonValues = [
  'channel-refused',
  'text-too-long',
  'files-not-supported',
  'file-required',
  'thread-not-found',
  'module-not-configured',
  'module-outdated',
  'no-employee',
  'message-not-valid',
  'message-type-not-offered',
  'order-not-on-channel',
  'no-buyer-email',
  'no-mailbox',
  'email-not-sent',
  'email-result-unknown',
] as const;
export type BuyerMessageRefusalReason = (typeof BuyerMessageRefusalReasonValues)[number];

export interface RefusalCopy {
  refused: string;
  refusedGeneric: string;
  refusedReasons: Record<Exclude<BuyerMessageRefusalReason, 'channel-refused'>, string>;
}

function isReason(value: unknown): value is BuyerMessageRefusalReason {
  return BuyerMessageRefusalReasonValues.includes(value as BuyerMessageRefusalReason);
}

/** Errors whose own copy (`errors.codes`) says more than the generic "not sent". */
function hasOwnCopy(code: string | undefined): boolean {
  return code === 'CAPABILITY_NOT_SUPPORTED' || (code?.startsWith('BUYER_MESSAGE') ?? false);
}

/**
 * The refusal sentence; a buyer-message error's own copy; else `fallback`
 * (a network failure or a server error).
 */
export function describeSendFailure(
  error: unknown,
  channel: string,
  copy: RefusalCopy,
  fallback: string
): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.code !== 'BUYER_MESSAGE_REFUSED') {
    return hasOwnCopy(error.code) ? describeApiError(error) : fallback;
  }
  const reason = error.params.reason;
  // No reason at all is an API from before the codes; its providerMessage is still the channel's text.
  if ((reason === 'channel-refused' || reason === undefined) && error.providerMessage) {
    return interpolate(copy.refused, { channel, reason: error.providerMessage });
  }
  if (isReason(reason) && reason !== 'channel-refused') {
    return interpolate(copy.refusedReasons[reason], { channel });
  }
  return interpolate(copy.refusedGeneric, { channel });
}
