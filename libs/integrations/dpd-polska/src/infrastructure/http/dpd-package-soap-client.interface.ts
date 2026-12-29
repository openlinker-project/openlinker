/**
 * DPD PackageObjServices SOAP Client Port (#831)
 *
 * Narrow transport contract for the two courier-pickup operations of the
 * DPDPackageObjServices SOAP service. An interface so the adapter specs mock
 * the carrier without a real `fetch` round-trip.
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/http
 */
import type {
  DpdCourierAvailabilityReturn,
  DpdPickupCallParams,
  DpdPickupCallReturn,
  DpdSenderPlace,
} from '../../domain/types/dpd-pickup.types';

export interface IDpdPackageSoapClient {
  /** Idempotent read; transient failures are retried. */
  getCourierOrderAvailability(place: DpdSenderPlace): Promise<DpdCourierAvailabilityReturn>;
  /**
   * INSERT or CANCEL a courier order. Never retried: DPD takes no client
   * reference, so a resent INSERT could book a second courier.
   */
  packagesPickupCall(params: DpdPickupCallParams): Promise<DpdPickupCallReturn>;
}
