/**
 * DHL Parcel Polska Shipping Adapter
 *
 * Implements `ShippingProviderManagerPort` and its label, pickup-point,
 * cancel, handover-protocol, reference-reconcile, parcel-requirement and
 * courier-pickup (#831) sub-capabilities against DHL24 WebAPI v2. Thin orchestration only: XML
 * shapes live in the mappers, transport and fault mapping in `IDhlSoapClient`.
 *
 * `generateLabel` only creates the shipment. DHL returns no label from
 * `createShipments`, and `shipmentId` is the waybill and the label key, so the
 * document is rendered on demand by `fetchLabel`. That split is what makes a
 * failed label render harmless: the shipment id is already returned and
 * persisted, so a retry fetches the label again instead of creating a second
 * (paid) shipment.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 */
import {
  PICKUP_ALREADY_BOOKED_CODE,
  REJECTED_PROVIDER_SHIPMENT_IDS,
  ShippingProviderRejectionException,
  type BookPickupInput,
  type DispatchProtocolReader,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type ProtocolDocument,
  type LabelDocumentReader,
  type ListPickupWindowsInput,
  type ParcelRequirements,
  type ParcelRequirementsReader,
  type PickupPoint,
  type PickupBookingSnapshot,
  type PickupCanceller,
  type PickupPointFinder,
  type PickupProviderRef,
  type PickupScheduler,
  type PickupWindow,
  type PickupWindowProposer,
  type ReconciledShipment,
  type ShipmentCanceller,
  type ShipmentReferenceReconciler,
  type ShippingMethod,
  type ShippingProviderManagerPort,
  type TrackingSnapshot,
  DispatchProtocolNotReadyException,
  type PickupAddress,
} from '@openlinker/core/shipping';
import { Logger } from '@openlinker/shared/logging';
import {
  DhlNothingToReportException,
  DhlShipmentValidationException,
} from '../../domain/exceptions/dhl-soap-fault.exception';
import {
  DHL_DEFAULT_LABEL_TYPE,
  type DhlConnectionConfig,
} from '../../domain/types/dhl-config.types';
import type {
  DhlCreatedShipment,
  DhlItemList,
  DhlItemResult,
  DhlLabel,
  DhlLabelData,
  DhlPnpResult,
  DhlPostalCodeServices,
  DhlServicePoint,
  DhlShipmentBasic,
  DhlTrackResult,
} from '../../domain/types/dhl-soap.types';
import type { IDhlSoapClient } from '../http/dhl-soap-client.interface';
import { el, wrap } from '../http/dhl-xml';
import {
  DHL_SUPPORTED_METHODS,
  buildCreateShipmentsBody,
  buildGetLabelsBody,
  buildPointSearchBody,
  decodeLabel,
  toDhlPostcode,
  extractShipmentId,
  interleavePointTypes,
  toGenerateLabelResult,
  toPickupPoint,
  validateGenerateLabelCommand,
} from '../mappers/dhl-shipment.mapper';
import {
  buildBookCourierBody,
  buildCancelCourierBookingBody,
  joinOrderIds,
  splitOrderIds,
  toOrderIds,
  toPickupWindow,
} from '../mappers/dhl-courier-pickup.mapper';
import { toTrackingSnapshot } from '../mappers/dhl-tracking.mapper';
import { addDays, shipmentDateFor, warsawDate } from '../time/warsaw-time';

/** How far back the reconciler looks; it only ever hunts a shipment from a recent lost response. */
const RECONCILE_LOOKBACK_DAYS = 3;
/** Upper bound on `getMyShipments` pages per lookup, so a busy account cannot stall a dispatch. */
const RECONCILE_MAX_PAGES = 10;
/** Shipment ids per `getLabelsData` call. */
const LABELS_DATA_CHUNK = 50;

const ISO_DATE = /\d{4}-\d{2}-\d{2}/g;
/** DHL's text when a booked courier blocks deletion ("... zamówiony już kurier ..."). */
const COURIER_BOOKED = /kurier/i;
/** DHL's wording when a parcel already has a courier booked (fault 106, sandbox 2026-12-17). */
const ALREADY_BOOKED = /jest już zamówiony kurier/i;

export class DhlShippingAdapter
  implements
    ShippingProviderManagerPort,
    LabelDocumentReader,
    PickupPointFinder,
    ShipmentCanceller,
    DispatchProtocolReader,
    ShipmentReferenceReconciler,
    ParcelRequirementsReader,
    PickupWindowProposer,
    PickupScheduler,
    PickupCanceller
{
  private readonly logger = new Logger(DhlShippingAdapter.name);

  constructor(
    private readonly soap: IDhlSoapClient,
    private readonly config: DhlConnectionConfig,
    private readonly now: () => Date = (): Date => new Date(),
  ) {}

  getSupportedMethods(): readonly ShippingMethod[] {
    return DHL_SUPPORTED_METHODS;
  }

  getParcelRequirements(method: ShippingMethod): ParcelRequirements {
    // Both products need real dimensions on the piece list; DHL has no size templates.
    return { requiresDimensions: DHL_SUPPORTED_METHODS.includes(method) };
  }

  async generateLabel(cmd: GenerateLabelCommand): Promise<GenerateLabelResult> {
    validateGenerateLabelCommand(cmd);
    const shipmentDate = shipmentDateFor(this.now());
    let result: DhlItemList<DhlCreatedShipment> | undefined;
    try {
      result = await this.createShipment(cmd, shipmentDate);
    } catch (error) {
      // Today is always allowed, but a Monday holiday makes the next weekday
      // invalid. DHL's fault 106 lists the dates it would take; nothing was
      // created, so one retry on the first listed date is safe.
      const retryDate = allowedDateAfter(error, shipmentDate);
      if (!retryDate) {
        throw error;
      }
      this.logger.warn(`DHL refused shipment date ${shipmentDate}; retrying with ${retryDate}`);
      result = await this.createShipment(cmd, retryDate);
    }
    return toGenerateLabelResult(extractShipmentId(result), cmd.shippingMethod);
  }

  private createShipment(
    cmd: GenerateLabelCommand,
    shipmentDate: string,
  ): Promise<DhlItemList<DhlCreatedShipment> | undefined> {
    // Never retried on a transport failure: DHL does not deduplicate on reference.
    return this.soap.call('createShipments', buildCreateShipmentsBody(cmd, this.config, shipmentDate));
  }

  async fetchLabel(input: { providerShipmentId: string }): Promise<LabelDocument> {
    const result = await this.soap.call<DhlItemList<DhlLabel>>(
      'getLabels',
      buildGetLabelsBody(input.providerShipmentId, this.config.labelType ?? DHL_DEFAULT_LABEL_TYPE),
      { idempotent: true },
    );
    return decodeLabel(result, input.providerShipmentId);
  }

  async getTracking(input: { providerShipmentId: string }): Promise<TrackingSnapshot> {
    const result = await this.soap.call<DhlTrackResult>(
      'getTrackAndTraceInfo',
      el('shipmentId', input.providerShipmentId),
      { idempotent: true },
    );
    return toTrackingSnapshot(result);
  }

  async findPickupPoints(query: FindPickupPointsQuery): Promise<PickupPoint[]> {
    const body = buildPointSearchBody(query);
    if (!body) {
      return [];
    }
    const result = await this.soap.call<{ points?: DhlItemList<DhlServicePoint> | '' }>(
      'getNearestServicepoints',
      body,
      { idempotent: true },
    );
    const points = typeof result?.points === 'object' ? result.points.item ?? [] : [];
    const mapped = interleavePointTypes(
      points.map(toPickupPoint).filter((p): p is PickupPoint => p !== null),
    );
    return query.limit !== undefined ? mapped.slice(0, query.limit) : mapped;
  }

  /**
   * DHL reports each item's outcome instead of faulting, so `result=false` is
   * turned into a rejection carrying DHL's own text. A booked courier blocks
   * deletion until the booking is cancelled; that booking is not cancelled
   * here (it may cover other parcels, or be made outside OpenLinker), so the
   * case is reported with the remedy.
   */
  async cancelShipment(input: { providerShipmentId: string }): Promise<void> {
    const result = await this.soap.call<DhlItemList<DhlItemResult>>(
      'deleteShipments',
      wrap('shipments', el('item', input.providerShipmentId)),
    );
    const item = result?.item?.[0];
    if (item?.result === 'true') {
      return;
    }
    const dhlError = item?.error || 'DHL did not confirm the deletion';
    if (COURIER_BOOKED.test(dhlError)) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'dhl.courier-booked',
        `DHL cannot delete shipment ${input.providerShipmentId} because a courier pickup is ` +
          `already booked for it. Cancel the courier booking (in OpenLinker or the DHL24 panel), ` +
          `then cancel the shipment again. DHL said: ${dhlError}`,
        { providerShipmentId: input.providerShipmentId },
      );
    }
    throw new ShippingProviderRejectionException(
      'dhl',
      'dhl.delete-refused',
      `DHL refused to delete shipment ${input.providerShipmentId}: ${dhlError}`,
      { providerShipmentId: input.providerShipmentId },
    );
  }

  /**
   * DHL's handover protocol (`getPnp`) is per DAY, not per shipment list: it
   * covers every parcel the account has booked for that shipment date. The
   * requested shipments' date is read back with `getLabelsData`, and shipments
   * spanning several dates are refused rather than silently reported for one;
   * `generateProtocols` gives one protocol per date instead.
   */
  async generateProtocol(input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    const dates = await this.shipmentDates(input.providerShipmentIds);
    if (dates.length !== 1) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'dhl.protocol-date',
        `These shipments are booked for different days (${dates.join(', ')}); DHL produces ` +
          'one handover protocol per day, so generate one per day',
      );
    }
    return this.protocolFor(dates[0]);
  }

  /** One protocol per label day, oldest day first, each labelled with its date (#831). */
  async generateProtocols(input: { providerShipmentIds: string[] }): Promise<ProtocolDocument[]> {
    const dates = await this.shipmentDates(input.providerShipmentIds);
    const documents: ProtocolDocument[] = [];
    for (const date of [...dates].sort()) {
      documents.push({ ...(await this.protocolFor(date)), label: date });
    }
    return documents;
  }

  private async shipmentDates(providerShipmentIds: string[]): Promise<string[]> {
    const labelsData = await this.getLabelsData(providerShipmentIds);
    const dates = [
      ...new Set(labelsData.map((d) => d.shipmentTime?.shipmentDate).filter((d): d is string => !!d)),
    ];
    if (dates.length === 0) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'dhl.protocol-date',
        'DHL returned no shipment date for these shipments, so no handover protocol can be produced',
      );
    }
    return dates;
  }

  private async protocolFor(date: string): Promise<LabelDocument> {
    let result: DhlPnpResult | undefined;
    try {
      result = await this.soap.call<DhlPnpResult>(
        'getPnp',
        el('date', date) + el('type', 'ALL'),
        { idempotent: true, auth: { wrapper: 'pnpRequest' } },
      );
    } catch (error) {
      if (error instanceof DhlNothingToReportException) {
        // Not a broken request: DHL reports parcels only from their shipment day
        // (a label bought after the cutoff is dated tomorrow), so the protocol
        // comes later, not never. Verified on the sandbox 2026-12-15.
        throw new DispatchProtocolNotReadyException(
          `DHL issues the protocol for ${date} on that day; it has no parcels to report yet (${error.faultString})`,
        );
      }
      throw error;
    }
    if (!result?.fileData) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'command.protocol-missing',
        `DHL returned no handover protocol document for ${date}`,
      );
    }
    return {
      contentType: result.fileMimeType || 'application/pdf',
      body: Uint8Array.from(Buffer.from(result.fileData, 'base64')),
    };
  }

  /**
   * DHL cannot search by reference, and `getMyShipments` does not return it:
   * the lookup lists the account's recent shipments, then reads each one's
   * reference through `getLabelsData` and compares it here. Only a single
   * exact match is adopted.
   */
  async findShipmentByReference(input: { reference: string }): Promise<ReconciledShipment | null> {
    const today = warsawDate(this.now());
    const ids = new Set<string>();
    let offset = 0;
    for (let page = 0; page < RECONCILE_MAX_PAGES; page++) {
      const result = await this.soap.call<DhlItemList<DhlShipmentBasic>>(
        'getMyShipments',
        el('createdFrom', addDays(today, -RECONCILE_LOOKBACK_DAYS)) +
          el('createdTo', today) +
          el('offset', offset),
        { idempotent: true },
      );
      const items = result?.item ?? [];
      const before = ids.size;
      for (const item of items) {
        if (item.shipmentId) {
          ids.add(item.shipmentId);
        }
      }
      // An empty page ends the list; a page of ids already seen means DHL ignored the offset.
      if (ids.size === before) {
        break;
      }
      offset += items.length;
      if (page === RECONCILE_MAX_PAGES - 1) {
        this.logger.warn(
          `DHL reference lookup for ${input.reference} stopped after ${RECONCILE_MAX_PAGES} pages; ` +
            'older shipments in the window were not checked',
        );
      }
    }
    if (ids.size === 0) {
      return null;
    }

    const matches = (await this.getLabelsData([...ids])).filter((d) => d.reference === input.reference);
    if (matches.length > 1) {
      this.logger.warn(
        `DHL holds ${matches.length} shipments under reference ${input.reference} ` +
          `(${matches.map((m) => m.shipmentId).join(', ')}); refusing to adopt an ambiguous match`,
      );
      return null;
    }
    const shipmentId = matches[0]?.shipmentId;
    return shipmentId ? { providerShipmentId: shipmentId, trackingNumber: shipmentId } : null;
  }

  /**
   * DHL gives one standard-parcel pickup window per date, for the sender's
   * postcode. The date is the ready date, else the booking day (`shipmentDateFor`:
   * a weekend moves to Monday, as parcels are created). For today DHL returns
   * hours only while a courier can still be ordered, so a late call yields none.
   */
  async listPickupWindows(input: ListPickupWindowsInput): Promise<readonly PickupWindow[]> {
    const postcode = this.config.senderAddress?.postalCode;
    if (!postcode) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'preflight.missing-sender-address',
        'The DHL connection has no sender postcode (config.senderAddress.postalCode); ' +
          'DHL offers courier pickup hours per postcode',
      );
    }
    const date = input.readyDate ?? shipmentDateFor(this.now());
    const result = await this.soap.call<DhlPostalCodeServices | ''>(
      'getPostalCodeServices',
      el('postCode', toDhlPostcode(postcode)) + el('pickupDate', date),
      { idempotent: true },
    );
    const window = toPickupWindow(date, result);
    return window ? [window] : [];
  }

  /**
   * `bookCourier` is synchronous: an order id back means the courier is booked,
   * a validation fault (111) is DHL's "no" and reaches core as a rejection.
   *
   * shortcut: DHL has no idempotency key and no lookup by `additionalInfo`, so a
   * booking whose answer was lost cannot be found again. The call is not
   * marked idempotent (a transport failure surfaces as
   * `DhlAmbiguousWriteException`, which core records as `failed`). Without
   * `bookingIsIdempotent` core never resends it; the operator checks DHL's
   * panel. Upgrade when DHL offers a booking read.
   */
  /** The courier comes to the connection's sender address (#831). */
  pickupAddress(): PickupAddress | null {
    const a = this.config.senderAddress;
    if (!a?.street || !a.city || !a.postalCode) return null;
    const number = [a.houseNumber, a.apartmentNumber].filter(Boolean).join('/');
    return {
      name: a.company || a.name || null,
      street: [a.street, number].filter(Boolean).join(' '),
      postalCode: a.postalCode,
      city: a.city,
      countryCode: 'PL',
    };
  }

  async bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot> {
    const window = input.window;
    if (!window) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'preflight.pickup-window-required',
        'DHL books a courier for a date and hours; choose a pickup window first',
      );
    }
    // DHL refuses one courier order for parcels of different label days, or
    // mixing parcels for a DHL point with door parcels (fault 111, "the same
    // place of posting"). One order per such group, in the same window, joined
    // into the one booking the operator sees. A parcel labelled from another
    // address is named before anything is booked (#831).
    const labels = input.providerShipmentIds.length > 1 ? await this.getLabelsData([...input.providerShipmentIds]) : [];
    this.refuseOtherSenders(labels);
    const groups = groupForBooking(input.providerShipmentIds, labels);
    const orderIds: string[] = [];
    const booked: string[] = [];
    let firstFailure: unknown = null;
    for (const ids of groups) {
      try {
        const result = await this.soap.call<DhlItemList<string> | ''>(
          'bookCourier',
          buildBookCourierBody({ ...input, providerShipmentIds: ids }, window),
        );
        const orders = toOrderIds(result);
        if (orders.length === 0) {
          throw new ShippingProviderRejectionException(
            'dhl',
            'command.missing-pickup-order-id',
            `DHL answered the courier booking for ${input.reference} without an order number`,
          );
        }
        orderIds.push(...orders);
        booked.push(...ids);
      } catch (error) {
        firstFailure ??= nameRefusedParcels(error, ids, groups.length);
      }
    }
    // Nothing booked: the refusal is the answer. Some booked: those couriers
    // are coming, so the booking stands and the rest is reported as left out,
    // never cancelled behind a "refused" the operator would trust (#831).
    if (orderIds.length === 0) throw firstFailure;
    const left = firstFailure instanceof ShippingProviderRejectionException ? firstFailure : null;
    return {
      ...toConfirmedSnapshot(joinOrderIds(orderIds), window),
      ...(booked.length < input.providerShipmentIds.length
        ? {
            bookedProviderShipmentIds: booked,
            refusalReason:
              left?.message ??
              (firstFailure instanceof Error ? firstFailure.message : 'DHL did not answer for these parcels'),
            rejectionCode: left?.providerCode ?? null,
          }
        : {}),
    };
  }

  /** Refuse, naming them, the parcels whose label sends them from another address than the pickup address. */
  private refuseOtherSenders(labels: readonly DhlLabelData[]): void {
    const home = this.pickupAddress();
    if (!home) return;
    const homeKey = placeKey(home.postalCode, home.street);
    const elsewhere = labels.filter((d) => {
      const s = d.shipper;
      if (!s?.postalCode || !s.street) return false;
      return placeKey(s.postalCode, [s.street, s.houseNumber].filter(Boolean).join(' ')) !== homeKey;
    });
    if (elsewhere.length === 0) return;
    const ids = elsewhere.map((d) => d.shipmentId).filter((id): id is string => !!id);
    throw new ShippingProviderRejectionException(
      'dhl',
      'pickup.sender-address-mismatch',
      `${ids.length} of these parcels are labelled as sent from another address than the pickup address ` +
        `(${home.street}, ${home.postalCode} ${home.city}): ${ids.join(', ')}. DHL books one courier per address.`,
      { [REJECTED_PROVIDER_SHIPMENT_IDS]: ids },
    );
  }

  /**
   * DHL24 has no operation that reads a courier booking back, and a booking is
   * final once `bookCourier` returns. The stored order is reported as
   * confirmed; a booking cancelled in the DHL24 panel is not seen here.
   */
  getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot> {
    // `.then` keeps a missing order id a rejection rather than a synchronous throw.
    return Promise.resolve().then(() => toConfirmedSnapshot(requirePickupId(input.ref), null));
  }

  /**
   * DHL answers per order and never faults; any `result=false` (already
   * collected, too late, unknown order) is a refusal carrying DHL's own text.
   * Not marked idempotent: a retried cancel of an order the lost first call
   * already removed would come back as a refusal.
   */
  async cancelPickup(input: { ref: PickupProviderRef }): Promise<void> {
    const orderIds = splitOrderIds(requirePickupId(input.ref));
    const result = await this.soap.call<DhlItemList<DhlItemResult> | ''>(
      'cancelCourierBooking',
      buildCancelCourierBookingBody(orderIds),
    );
    const items = typeof result === 'object' ? result.item ?? [] : [];
    const failed = orderIds.filter((id) => !items.some((item) => item.id === id && item.result === 'true'));
    if (failed.length === 0) {
      return;
    }
    const reasons = items
      .filter((item) => item.result !== 'true' && item.error)
      .map((item) => item.error)
      .join('; ');
    throw new ShippingProviderRejectionException(
      'dhl',
      'pickup.refused',
      `DHL did not cancel courier order ${failed.join(', ')}: ${reasons || 'no confirmation returned'}`,
      { orderIds: failed },
    );
  }

  private async getLabelsData(shipmentIds: string[]): Promise<DhlLabelData[]> {
    const all: DhlLabelData[] = [];
    for (let i = 0; i < shipmentIds.length; i += LABELS_DATA_CHUNK) {
      const chunk = shipmentIds.slice(i, i + LABELS_DATA_CHUNK);
      const result = await this.soap.call<DhlItemList<DhlLabelData>>(
        'getLabelsData',
        wrap('itemsToLabelData', chunk.map((id) => wrap('item', el('shipmentId', id))).join('')),
        { idempotent: true },
      );
      all.push(...(result?.item ?? []));
    }
    return all;
  }
}

function requirePickupId(ref: PickupProviderRef): string {
  if (!ref.pickupId) {
    throw new ShippingProviderRejectionException(
      'dhl',
      'preflight.missing-pickup-id',
      'This courier pickup has no DHL courier order number',
    );
  }
  return ref.pickupId;
}

function toConfirmedSnapshot(pickupId: string, window: PickupWindow | null): PickupBookingSnapshot {
  return {
    status: 'confirmed',
    ref: { commandId: null, pickupId },
    carrierPickupReference: splitOrderIds(pickupId).join(', '),
    window,
    refusalReason: null,
  };
}

/**
 * DHL's refusal of one courier order, naming the parcels it is about: the ones
 * its text names ("Po przesyłkę o id 900... jest już zamówiony kurier"), else
 * the whole group when the booking had more than one. "Jest już zamówiony
 * kurier" is not a refusal of the parcels: a courier comes for them from
 * another order, so it carries its own code.
 */
function nameRefusedParcels(error: unknown, ids: readonly string[], groupCount: number): unknown {
  if (!(error instanceof ShippingProviderRejectionException)) return error;
  const named = ids.filter((id) => error.message.includes(id));
  const rejected = named.length > 0 ? named : groupCount > 1 ? [...ids] : [];
  if (rejected.length === 0) return error;
  const code = ALREADY_BOOKED.test(error.message) ? PICKUP_ALREADY_BOOKED_CODE : error.providerCode;
  return new ShippingProviderRejectionException('dhl', code, error.message, {
    ...error.providerDetails,
    [REJECTED_PROVIDER_SHIPMENT_IDS]: rejected,
  });
}

/**
 * When `error` is DHL's "wrong shipment date" validation fault, the first
 * date it lists from `requested` on; otherwise `null`.
 */
function allowedDateAfter(error: unknown, requested: string): string | null {
  if (!(error instanceof DhlShipmentValidationException)) {
    return null;
  }
  const allowed: string[] = error.faultString.match(ISO_DATE) ?? [];
  if (allowed.length === 0 || allowed.includes(requested)) {
    return null;
  }
  return allowed.find((date) => date > requested) ?? allowed[0] ?? null;
}

/**
 * The shipments DHL takes in one courier order: same label day, and all for a
 * DHL point or all for a door. Oldest day first; one group when DHL says nothing.
 */
function groupForBooking(providerShipmentIds: readonly string[], labels: readonly DhlLabelData[]): string[][] {
  if (providerShipmentIds.length < 2) return [[...providerShipmentIds]];
  const keyOf = new Map(
    labels.map((d) => [
      d.shipmentId,
      `${d.shipmentTime?.shipmentDate ?? ''}|${d.servicepoint?.servicePointAccountNumber ? 'point' : 'door'}`,
    ]),
  );
  const groups = new Map<string, string[]>();
  for (const id of providerShipmentIds) {
    const key = keyOf.get(id) ?? '';
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, ids]) => ids);
}

/** One address as DHL may spell it: case, spaces and the postcode dash do not matter. */
function placeKey(postalCode: string, street: string): string {
  return `${postalCode.replace(/[^0-9A-Za-z]/g, '')}|${street.toLowerCase().replace(/\s+/g, ' ').trim()}`;
}
