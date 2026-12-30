/**
 * wFirma Refused Error
 *
 * A check OpenLinker made BEFORE sending the document: nothing was created, so
 * the failure is `rejected` and the operator can fix it and issue again.
 *
 * `reason` must carry no buyer data: core shows it to the operator verbatim.
 *
 * @module libs/integrations/wfirma/src/domain/exceptions
 */
export class WfirmaRefusedError extends Error {
  readonly failureMode = 'rejected' as const;
  readonly reasonIsOperatorSafe = true;

  constructor(
    public readonly reason: string,
    /** `'connection-setup'` when the fix is a setting on the connection. */
    public readonly failureCause?: 'connection-setup'
  ) {
    super(reason);
    this.name = 'WfirmaRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
