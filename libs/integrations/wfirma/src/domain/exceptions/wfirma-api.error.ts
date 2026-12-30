/**
 * wFirma API Error
 *
 * Thrown when wFirma answers with anything but `status.code = OK`, or does not
 * answer. The code is read from the body: a validation error can come with
 * HTTP 200. Core reads `failureMode`, `failureCause`, `reason`,
 * `reasonIsOperatorSafe` and `providerTaskRef` structurally:
 *
 *   - a code that says the request was refused -> `'rejected'`;
 *   - no answer, `FATAL`, or a code this build does not know -> `'in-doubt'`:
 *     a document may exist.
 *
 * `message` and `reason` never carry wFirma's own texts: they can echo buyer data.
 *
 * @module libs/integrations/wfirma/src/domain/exceptions
 */
import { PROVIDER_ANSWER_INCONCLUSIVE_FAILURE_CAUSE } from '@openlinker/core/invoicing';

/** Nothing was done, and the same request can succeed later. */
const TEMPORARY_REFUSALS: readonly string[] = [
  'OUT OF SERVICE',
  'SNAPSHOT LOCK',
  'TOTAL REQUESTS LIMIT EXCEEDED',
  'AUTH FAILED LIMIT WAIT 5 MINUTES',
];
const PERMANENT_REFUSALS: readonly string[] = [
  'ERROR',
  'INPUT ERROR',
  'AUTH',
  'ACCESS DENIED',
  'DENIED SCOPE REQUESTED',
  'COMPANY ID REQUIRED',
  'NOT FOUND',
  'ACTION NOT FOUND',
];

export interface WfirmaApiErrorOptions {
  httpStatus?: number;
  /** Operator-facing sentence built only from constants and wFirma's field names. */
  reason?: string;
  failureMode?: 'rejected' | 'in-doubt';
  failureCause?: 'connection-setup';
  providerTaskRef?: string;
  cause?: unknown;
}

export class WfirmaApiError extends Error {
  readonly failureMode: 'rejected' | 'in-doubt';
  readonly failureCause?: string;
  readonly httpStatus?: number;
  readonly reason?: string;
  readonly reasonIsOperatorSafe: boolean;
  readonly providerTaskRef?: string;

  constructor(
    message: string,
    /** `status.code` from the body; `null` when there was no readable answer. */
    public readonly code: string | null,
    options: WfirmaApiErrorOptions = {}
  ) {
    super(message, { cause: options.cause });
    this.name = 'WfirmaApiError';
    const refused =
      code !== null && (TEMPORARY_REFUSALS.includes(code) || PERMANENT_REFUSALS.includes(code));
    this.failureMode = options.failureMode ?? (refused ? 'rejected' : 'in-doubt');
    this.httpStatus = options.httpStatus;
    this.failureCause =
      this.failureMode === 'in-doubt' && options.httpStatus !== undefined
        ? PROVIDER_ANSWER_INCONCLUSIVE_FAILURE_CAUSE
        : options.failureCause;
    this.reason = options.reason;
    this.reasonIsOperatorSafe = options.reason !== undefined;
    this.providerTaskRef = options.providerTaskRef;
    Error.captureStackTrace(this, this.constructor);
  }

  /** True when repeating the request gives the same answer. */
  get isPermanent(): boolean {
    return this.code !== null && PERMANENT_REFUSALS.includes(this.code);
  }
}
