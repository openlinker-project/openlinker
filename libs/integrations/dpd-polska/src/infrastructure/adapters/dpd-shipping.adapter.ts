/**
 * DPD Polska Shipping Adapter
 *
 * Implements the core `ShippingProviderManagerPort` plus the
 * `LabelDocumentReader` and `PickupPointFinder` (#963 — DPD Pickup) sub-
 * capabilities against the DPDServices REST API, and courier pickup
 * (`PickupWindowProposer`, `PickupScheduler`, `PickupCanceller`, #831) over
 * the DPDPackageObjServices SOAP service. Thin orchestration only: it
 * delegates wire translation to `dpd-shipment.mapper` and HTTP/retry/error-
 * mapping to `IDpdHttpClient`.
 *
 * Two-call flow: `generatePackagesNumbers` (create → waybill) then
 * `generateSpedLabels` (render → PDF) on demand. Business validation failures
 * arrive as HTTP 200 with a non-OK body status, so `generateLabel` asserts all
 * three status levels before trusting the waybill.
 *
 * Class name is deliberately shortened from the `{Platform}{Capability}Adapter`
 * rule's `DpdShippingProviderManagerAdapter` (matches the InPost #764 shipping
 * vocabulary).
 *
 * @module libs/integrations/dpd-polska/src/infrastructure/adapters
 */
import {
  type BookPickupInput,
  type DispatchProtocolReader,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type LabelDocumentReader,
  type ListPickupWindowsInput,
  type PickupBookingSnapshot,
  type PickupCanceller,
  type PickupPoint,
  type PickupPointFinder,
  type PickupProviderRef,
  type PickupScheduler,
  type PickupWindow,
  type PickupWindowProposer,
  type ShippingMethod,
  type ShippingProviderManagerPort,
  ShippingProviderRejectionException,
  type TrackingSnapshot,
  type PickupAddress,
  type PickupContactFields,
} from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';
import type { DpdConnectionConfig } from '../../domain/types/dpd-config.types';
import type {
  DpdGeneratePackagesNumbersResponse,
  DpdGenerateProtocolResponse,
  DpdGenerateSpedLabelsResponse,
  DpdPointSearchResponse,
} from '../../domain/types/dpd-rest.types';
import type { IDpdHttpClient } from '../http/dpd-http-client.interface';
import type { IDpdInfoSoapClient } from '../http/dpd-info-soap-client.interface';
import type { IDpdPackageSoapClient } from '../http/dpd-package-soap-client.interface';
import {
  assertPickupCancelled,
  buildPickupCancelParams,
  buildPickupInsertParams,
  toBookedSnapshot,
  toPickupWindows,
  toSenderPlace,
  toStoredSnapshot,
} from '../mappers/dpd-pickup.mapper';
import {
  assertCreateSucceededAndExtractWaybill,
  buildCreatePackagesRequest,
  buildGenerateLabelRequest,
  buildGenerateProtocolRequest,
  buildPointSearchQuery,
  decodeLabelDocument,
  decodeProtocolDocument,
  toGenerateLabelResult,
  toPickupPoint,
} from '../mappers/dpd-shipment.mapper';
import { toTrackingSnapshot } from '../mappers/dpd-tracking.mapper';

const SUPPORTED_METHODS: readonly ShippingMethod[] = ['kurier', 'pickup'];

// The three call sites of `assertResponseOk` are known statically; a literal
// union catches a typo'd operation string before it ever lands in a log line.
type DpdAssertOperation = 'create' | 'label' | 'protocol';

const CREATE_PATH = '/public/shipment/v1/generatePackagesNumbers';
const LABEL_PATH = '/public/shipment/v1/generateSpedLabels';
// OQ-1 (#964 plan): exact protocol path/request/response confirmed against the
// live Swagger in the Phase-0 spike; isolated here + in the mapper/types.
const PROTOCOL_PATH = '/public/shipment/v1/generateProtocol';
// OQ-1 (#963 plan): exact point-directory path/method/auth confirmed against the
// live Swagger in the Phase-0 spike. DPDServices is POST-heavy (findPostalCode-
// style), so v1 POSTs the query body; isolated here + in the mapper.
const POINT_SEARCH_PATH = '/public/appservices/v1/findPoints';

export class DpdShippingAdapter
  implements
    ShippingProviderManagerPort,
    LabelDocumentReader,
    PickupPointFinder,
    DispatchProtocolReader,
    PickupWindowProposer,
    PickupScheduler,
    PickupCanceller
{
  private readonly logger = new Logger(DpdShippingAdapter.name);

  constructor(
    private readonly http: IDpdHttpClient,
    private readonly config: DpdConnectionConfig,
    private readonly infoClient: IDpdInfoSoapClient,
    private readonly pickupClient: IDpdPackageSoapClient,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  getSupportedMethods(): readonly ShippingMethod[] {
    return SUPPORTED_METHODS;
  }

  async generateLabel(cmd: GenerateLabelCommand): Promise<GenerateLabelResult> {
    const body = buildCreatePackagesRequest(cmd, this.config);
    // Non-idempotent create: the client does NOT retry on network/timeout
    // (no DPD idempotency key → double waybill + double COD).
    const response = await this.http.request<DpdGeneratePackagesNumbersResponse>({
      method: 'POST',
      path: CREATE_PATH,
      body,
    });
    const waybill = this.assertResponseOk('create', response, () =>
      assertCreateSucceededAndExtractWaybill(response),
    );
    return toGenerateLabelResult(waybill, cmd);
  }

  async fetchLabel(input: { providerShipmentId: string }): Promise<LabelDocument> {
    const body = buildGenerateLabelRequest(input.providerShipmentId);
    // Idempotent render (returns the PDF for an existing waybill) — safe to
    // retry on network/timeout.
    const response = await this.http.request<DpdGenerateSpedLabelsResponse>({
      method: 'POST',
      path: LABEL_PATH,
      body,
      idempotent: true,
    });
    return this.assertResponseOk('label', response, () => decodeLabelDocument(response));
  }

  async generateProtocol(input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    const body = buildGenerateProtocolRequest(input.providerShipmentIds);
    // Idempotent render of the handover manifest over existing waybills — safe
    // to retry on network/timeout (no side effect at the carrier).
    const response = await this.http.request<DpdGenerateProtocolResponse>({
      method: 'POST',
      path: PROTOCOL_PATH,
      body,
      idempotent: true,
    });
    return this.assertResponseOk('protocol', response, () => decodeProtocolDocument(response));
  }

  async findPickupPoints(query: FindPickupPointsQuery): Promise<PickupPoint[]> {
    // Idempotent read of the DPD Pickup point directory (#963).
    const response = await this.http.request<DpdPointSearchResponse>({
      method: 'POST',
      path: POINT_SEARCH_PATH,
      body: buildPointSearchQuery(query),
      idempotent: true,
    });
    return (response.points ?? []).map(toPickupPoint);
  }

  async getTracking(input: { providerShipmentId: string }): Promise<TrackingSnapshot> {
    // DPD tracking lives in the separate SOAP DPDInfoServices service (#965 /
    // ADR-022): read the waybill's full event history, then fold it into the
    // neutral snapshot (terminal-precedence + offset-less-timestamp handling in
    // the mapper). `providerShipmentId` is the DPD waybill.
    const events = await this.infoClient.getEventsForWaybill({
      waybill: input.providerShipmentId,
    });
    return toTrackingSnapshot(events);
  }

  /** DPD's pickup hours for the sender postcode, for one day (#831). */
  async listPickupWindows(input: ListPickupWindowsInput): Promise<readonly PickupWindow[]> {
    const ret = await this.pickupClient.getCourierOrderAvailability(toSenderPlace(this.config));
    return toPickupWindows(ret, input.readyDate, this.now());
  }

  /**
   * Order a courier (`packagesPickupCallV4` INSERT). DPD books by parcel count
   * and weight at the sender address, not by waybill, and answers
   * synchronously, so a success is `confirmed` at once.
   */
  /** DPD calls a contact phone; its pickup order has no field for a note. */
  pickupContactFields(): PickupContactFields {
    return { phone: true, note: false };
  }

  /** The courier comes to the connection's sender address (#831). */
  pickupAddress(): PickupAddress | null {
    const a = this.config.senderAddress;
    if (!a?.address || !a.city || !a.postalCode) return null;
    return {
      name: a.company || a.name || null,
      street: a.address,
      postalCode: a.postalCode,
      city: a.city,
      countryCode: (a.countryCode || 'PL').toUpperCase(),
    };
  }

  async bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot> {
    const params = buildPickupInsertParams(input, this.config);
    const ret = await this.pickupClient.packagesPickupCall(params);
    return toBookedSnapshot(ret, input.window);
  }

  getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot> {
    // DPDPackageObjServices has no operation that reads a pickup order back;
    // the booking answer was final, so the stored ref is the state.
    return Promise.resolve(toStoredSnapshot(input.ref));
  }

  /** `packagesPickupCallV4` CANCEL with the order number and checksum packed in `pickupId`. */
  async cancelPickup(input: { ref: PickupProviderRef }): Promise<void> {
    const ret = await this.pickupClient.packagesPickupCall(buildPickupCancelParams(input.ref));
    assertPickupCancelled(ret);
  }

  /**
   * Run a mapper assert/decode over a create/label/protocol response and, on a
   * rejection, log the raw DPD response body at warn keyed by DPD's `traceId`
   * before rethrowing (#1777).
   *
   * DPD surfaces business rejections as HTTP 200 with a non-OK body status and
   * sometimes only `info: "NOT_PROCESSED"` with no field-level `errorCode`, so
   * the operator otherwise sees `NOT_PROCESSED` / `providerCode: null` with no
   * recoverable cause. The body is a status + validation-info envelope (never
   * credentials or the echoed request), so logging it is safe, and `traceId` is
   * the handle DPD support keys on. The base64 `documentData` field carried on
   * label/protocol responses is stripped before serialization — a future or
   * malformed response pairing a non-OK status with a populated document would
   * otherwise dump a full base64 PDF into structured logs (log-hygiene, not a
   * secrets leak). Note: this strip is a *targeted omission* of the one known
   * heavy/binary field, not a general-purpose denylist. Any new field added to
   * the DPD response types that could carry sensitive or bulky data must be
   * reviewed against this log line and stripped explicitly - nothing is
   * auto-redacted. (One caveat: a rejection `validationInfo` can echo an
   * order-derived value such as a receiver postcode — buyer-PII-adjacent. The
   * body logged here stays in WARN logs only; the already-mapped
   * `validationInfo` may separately reach `providerDetails` → the 502 body via
   * the pre-existing #1104 path, but this WARN log adds no exposure beyond what
   * #1104 already surfaces.) The rethrown exception is enriched with
   * `providerDetails.traceId` so the operator can quote it without a log dive.
   */
  private assertResponseOk<T>(
    operation: DpdAssertOperation,
    response: { readonly status: string; readonly traceId?: string },
    assert: () => T,
  ): T {
    try {
      return assert();
    } catch (error) {
      if (error instanceof ShippingProviderRejectionException) {
        // Strip the base64 `documentData` (present on label/protocol responses)
        // before serializing: a malformed DPD response pairing a non-OK status
        // with a populated document would otherwise dump a full base64 PDF into
        // structured logs. Only status + validation-info envelope is loggable.
        const loggable = { ...(response as Record<string, unknown>) };
        delete loggable.documentData;
        this.logger.warn(
          `DPD ${operation} rejected (status=${response.status}) [traceId=${response.traceId ?? 'none'}]; raw response: ${JSON.stringify(loggable)}`,
        );
        throw response.traceId ? withTraceId(error, response.traceId) : error;
      }
      throw error;
    }
  }
}

/** Return a copy of the rejection with DPD's `traceId` merged into `providerDetails`. */
function withTraceId(
  error: ShippingProviderRejectionException,
  traceId: string,
): ShippingProviderRejectionException {
  // Reconstruct through the constructor so Error's non-enumerable `message`
  // semantics are preserved, then backfill every own enumerable field from the
  // original via Object.assign — so a future field added to the exception (e.g.
  // an `isRetryable` flag) is carried through automatically instead of being
  // silently dropped here. `providerDetails` is re-applied last with the
  // traceId merged in, so it wins over the copied original.
  const enriched = new ShippingProviderRejectionException(
    error.providerName,
    error.providerCode,
    error.message,
    error.providerDetails,
  );
  Object.assign(enriched, error, {
    providerDetails: { ...(error.providerDetails ?? {}), traceId },
  });
  // Preserve the original throw site (the mapper assert) rather than the stack
  // captured here, so triage points at where the rejection actually originated.
  if (error.stack) {
    enriched.stack = error.stack;
  }
  return enriched;
}
