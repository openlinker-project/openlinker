/**
 * Return Authorizer Capability (#4624)
 *
 * Optional sub-capability of `OrderSourcePort`: the source lets a seller
 * approve a return the buyer requested (Shopify `returnApproveRequest`).
 * Advertised-without-dispatch, like `ReturnDecliner`: resolved by narrowing the
 * dispatched `OrderSource` adapter with the guard, never through
 * `getCapabilityAdapter(id, 'ReturnAuthorizer')`.
 *
 * A deterministic refusal raises `ReturnAuthorizeRejectedBySourceError`; any
 * other throw is in doubt. Approving a return the source already approved is a
 * success, because the intent is satisfied.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 */
import type {
  ReturnAuthorizeCommand,
  ReturnAuthorizeResult,
} from '@openlinker/core/returns';

export interface ReturnAuthorizer {
  authorizeReturn(command: ReturnAuthorizeCommand): Promise<ReturnAuthorizeResult>;
}

export function isReturnAuthorizer<T extends object>(
  adapter: T
): adapter is T & ReturnAuthorizer {
  return typeof (adapter as Partial<ReturnAuthorizer>).authorizeReturn === 'function';
}
