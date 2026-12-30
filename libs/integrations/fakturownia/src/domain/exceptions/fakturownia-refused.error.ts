/**
 * Fakturownia Refused Error
 *
 * A check OpenLinker made BEFORE any request: nothing was sent, so the failure
 * is `rejected` and the operator can fix it and issue again. Fakturownia itself
 * accepts a 17% rate or currency XYZ (live check 2026-12-11), so these checks
 * are the only ones there are.
 *
 * `reason` must carry no buyer data: core shows it to the operator verbatim.
 *
 * @module libs/integrations/fakturownia/src/domain/exceptions
 */
export class FakturowniaRefusedError extends Error {
  readonly failureMode = 'rejected' as const;
  readonly reasonIsOperatorSafe = true;

  constructor(
    public readonly reason: string,
    /** `'connection-setup'` when the fix is a setting on the connection. */
    public readonly failureCause?: 'connection-setup'
  ) {
    super(reason);
    this.name = 'FakturowniaRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
