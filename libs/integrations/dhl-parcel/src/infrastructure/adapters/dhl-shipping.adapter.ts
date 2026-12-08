/**
 * DHL Parcel Polska Shipping Adapter
 *
 * Implements `ShippingProviderManagerPort` and its label, pickup-point,
 * cancel, handover-protocol, reference-reconcile and parcel-requirement
 * sub-capabilities against DHL24 WebAPI v2. Thin orchestration only: XML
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
  ShippingProviderRejectionException,
  type DispatchProtocolReader,
  type FindPickupPointsQuery,
  type GenerateLabelCommand,
  type GenerateLabelResult,
  type LabelDocument,
  type LabelDocumentReader,
  type ParcelRequirements,
  type ParcelRequirementsReader,
  type PickupPoint,
  type PickupPointFinder,
  type ReconciledShipment,
  type ShipmentCanceller,
  type ShipmentReferenceReconciler,
  type ShippingMethod,
  type ShippingProviderManagerPort,
  type TrackingSnapshot,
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
  extractShipmentId,
  interleavePointTypes,
  toGenerateLabelResult,
  toPickupPoint,
  validateGenerateLabelCommand,
} from '../mappers/dhl-shipment.mapper';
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

export class DhlShippingAdapter
  implements
    ShippingProviderManagerPort,
    LabelDocumentReader,
    PickupPointFinder,
    ShipmentCanceller,
    DispatchProtocolReader,
    ShipmentReferenceReconciler,
    ParcelRequirementsReader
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
   * deletion until the booking is cancelled; OpenLinker books no couriers and
   * holds no courier order id, so that case can only be reported, with the
   * remedy, never cancelled here.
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
          `already booked for it. Cancel the courier booking in the DHL24 panel, then cancel ` +
          `again. DHL said: ${dhlError}`,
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
   * spanning several dates are refused rather than silently reported for one.
   */
  async generateProtocol(input: { providerShipmentIds: string[] }): Promise<LabelDocument> {
    const labelsData = await this.getLabelsData(input.providerShipmentIds);
    const dates = [
      ...new Set(labelsData.map((d) => d.shipmentTime?.shipmentDate).filter((d): d is string => !!d)),
    ];
    if (dates.length !== 1) {
      throw new ShippingProviderRejectionException(
        'dhl',
        'dhl.protocol-date',
        dates.length === 0
          ? 'DHL returned no shipment date for these shipments, so no handover protocol can be produced'
          : `These shipments are booked for different days (${dates.join(', ')}); DHL produces ` +
              'one handover protocol per day, so generate one per day',
      );
    }
    const [date] = dates;
    let result: DhlPnpResult | undefined;
    try {
      result = await this.soap.call<DhlPnpResult>(
        'getPnp',
        el('date', date) + el('type', 'ALL'),
        { idempotent: true, auth: { wrapper: 'pnpRequest' } },
      );
    } catch (error) {
      if (error instanceof DhlNothingToReportException) {
        // Not a broken request: DHL simply holds nothing to hand over for that day.
        throw new DhlNothingToReportException(
          error.faultCode,
          `DHL has nothing to report for ${date}: no parcels are waiting for handover that day (${error.faultString})`,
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
