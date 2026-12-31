/**
 * Order Cancel Preflight Types
 *
 * What a channel answers when core asks whether the seller may cancel an order,
 * and what core concludes from it.
 *
 * The pure-rule exception in `docs/engineering-standards.md` applies: the reader
 * IS the rule for the union and is edited in the same commit as it.
 *
 * @module libs/core/src/orders/domain/types
 */

/** Why a channel does not let the seller cancel the order yet. */
export const OrderCancelBlockReasonValues = ['refund-required', 'refund-in-progress'] as const;

export type OrderCancelBlockReason = (typeof OrderCancelBlockReasonValues)[number];

/** The channel's own answer. */
export type OrderCancelPreflightAnswer =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: OrderCancelBlockReason };

/**
 * Core's conclusion. `unknown` and `not-ready` are never read as `allowed`: the
 * channel has a rule and OpenLinker does not know what it says. `not-ready` means
 * that asking again cannot help until somebody fixes the connection.
 */
export type OrderCancelPreflightVerdict =
  | { readonly status: 'allowed' }
  | {
      readonly status: 'blocked';
      readonly reason: OrderCancelBlockReason;
      readonly channelName: string;
    }
  | { readonly status: 'unknown'; readonly channelName: string }
  | { readonly status: 'not-ready'; readonly channelName: string };

/**
 * Narrows what an adapter returned, or `null` for a shape this build does not
 * know. An out-of-tree adapter may answer with a reason added later, and that
 * must not pass as permission.
 */
export function readOrderCancelPreflightAnswer(value: unknown): OrderCancelPreflightAnswer | null {
  if (typeof value !== 'object' || value === null) return null;
  const { allowed, reason } = value as { allowed?: unknown; reason?: unknown };
  if (allowed === true) return { allowed: true };
  if (allowed !== false) return null;
  const known = OrderCancelBlockReasonValues.find((candidate) => candidate === reason);
  return known === undefined ? null : { allowed: false, reason: known };
}
