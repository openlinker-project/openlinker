/**
 * Return authorize — what OpenLinker sends the source, and what comes back (#4624).
 *
 * A source that lets a seller APPROVE a return request (Shopify `REQUESTED`)
 * declares `ReturnAuthorizer`. The approval is the operator's act through
 * OpenLinker, so `authorizedAt` takes OpenLinker's clock, the same rule an
 * operator-authored return already follows.
 *
 * @module libs/core/src/returns/domain/types
 */

export interface ReturnAuthorizeCommand {
  /** The source's own id of the return. */
  externalReturnId: string;
}

export interface ReturnAuthorizeResult {
  /** The status the source reports after approving, verbatim, when it said. */
  rawStatus: string | null;
  /** Untouched source answer, for debugging. Core never branches on it. */
  raw?: unknown;
}

/** Whether the authorize action is available for one return, and why not. */
export const ReturnAuthorizeUnsupportedReasonValues = [
  'no-source-return-id',
  'source-declares-no-authorize',
] as const;

export type ReturnAuthorizeUnsupportedReason = (typeof ReturnAuthorizeUnsupportedReasonValues)[number];

/** See `ReturnDeclineAvailability`: an unknown is reported as supported, never as a false no. */
export interface ReturnAuthorizeAvailability {
  supported: boolean;
  reason: ReturnAuthorizeUnsupportedReason | null;
}
