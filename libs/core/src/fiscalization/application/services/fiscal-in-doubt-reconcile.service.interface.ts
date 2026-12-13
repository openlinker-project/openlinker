/**
 * Fiscal In-Doubt Reconcile Service - contract
 *
 * The automatic counterpart of the operator's "check with the provider" action
 * on an in-doubt fiscal registration. It re-runs the SAME
 * {@link IFiscalRegistrationService.reconcileInDoubt} for a connection's recent
 * in-doubt records, so a receipt the provider confirmed after the poll budget
 * ran out stops showing as unconfirmed without anybody clicking.
 *
 * Reconcile only: nothing here ever re-registers or resends a sale (ADR-042
 * decision 7). A `still-unknown`, `not-found` or `unsupported` answer leaves the
 * record exactly as it was.
 *
 * @module libs/core/src/fiscalization/application/services
 */

export interface FiscalInDoubtReconcileOptions {
  /** Page size for the keyset walk over the connection's recent failed records. */
  limit: number;
  /**
   * Only records created within this window are re-checked, so a sale the
   * provider never confirms is not polled forever.
   */
  maxAgeMs: number;
  /** Injected clock for tests; defaults to `new Date()`. */
  now?: Date;
}

export interface FiscalInDoubtReconcileResult {
  /** In-doubt records the pass asked the provider about. */
  checked: number;
  resolved: number;
  notFound: number;
  stillUnknown: number;
  /** The connection's adapter cannot locate registrations; the pass stopped. */
  unsupported: boolean;
  /** Checks that threw (network, configuration); the records stay in doubt. */
  checkFailed: number;
}

export interface IFiscalInDoubtReconcileService {
  reconcileConnection(
    connectionId: string,
    opts: FiscalInDoubtReconcileOptions
  ): Promise<FiscalInDoubtReconcileResult>;
}
