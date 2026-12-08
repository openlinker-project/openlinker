/**
 * Shoper Parcel Mapper
 *
 * Pure helpers for the fulfillment writeback (#3643): build the `POST /parcels`
 * body and decide, from the parcels an order already has, whether a `dispatched`
 * event still needs a write. Also the one reading of "was this order dispatched",
 * shared by the processor's fulfilment read-back (#834) and the source's
 * `OrderFulfillmentReadback` (#3365), so the two cannot disagree. No I/O.
 *
 * @module libs/integrations/shoper/src/infrastructure/mappers
 */
import type {
  ShoperParcel,
  ShoperParcelCreateRequest,
  ShoperShippingCreateRequest,
  ShoperShippingRow,
} from '../../domain/types/shoper-api.types';
import type { ShoperOrderStatusInfo } from '../../domain/types/shoper-order-status.types';
import { SHOPER_STATUS_TYPE } from '../../domain/types/shoper-order-status.types';
import type {
  ShoperParcelPlan,
  ShoperParcelShippingChoice,
} from '../../domain/types/shoper-parcel.types';
import { readShoperFlag } from './shoper-flag.mapper';
import { mapShoperOrderStatus } from './shoper-incoming-order.mapper';
import { toPositiveInt } from './shoper-order-input.mapper';

/**
 * Shipping engines Shoper is known to accept a manually written parcel for.
 * `POST /parcels` answers 400 ("Nie znaleziono wartości") for every
 * carrier-integrated method (`inpost`, `ShoperShipment`: InPost, Poczta Polska,
 * DPD, DHL) and accepts the plain ones: `personal` (Odbiór osobisty) and a
 * method created in the panel or over the API with no engine at all (`''`).
 * Both confirmed live on sklep898736 (2026-12-05 and 2026-12-08), including
 * a disabled method. Another engine must be confirmed against a real shop
 * before it is added, because a wrong entry here turns into a 400.
 */
const PARCEL_WRITABLE_SHIPPING_ENGINES: ReadonlySet<string> = new Set(['personal', '']);

export function buildShoperParcelCreateRequest(
  orderId: number,
  shippingId: number,
  trackingNumber: string | undefined,
): ShoperParcelCreateRequest {
  return {
    order_id: orderId,
    shipping_id: shippingId,
    ...(trackingNumber === undefined ? {} : { shipping_code: trackingNumber }),
    sent: true,
  };
}

/** Whether Shoper accepts a parcel written by OpenLinker for this shipping method (see the engine list). */
export function acceptsShoperManualParcel(shipping: ShoperShippingRow): boolean {
  // An absent engine is unknown, not the confirmed empty engine of a plain method.
  if (typeof shipping.engine !== 'string') {
    return false;
  }
  return PARCEL_WRITABLE_SHIPPING_ENGINES.has(shipping.engine.trim().toLowerCase());
}

/**
 * Parcel twins. Shoper refuses a parcel under a carrier-integrated method, so
 * the parcel is written under a hidden plain copy of it instead: same name and
 * same tracking link, no engine, switched off so the cart never offers it. The
 * order itself keeps its own method; the twin only labels the parcel, which is
 * what the panel's "Forma dostawy" column and the buyer's tracking link read.
 *
 * A twin is recognised by what it looks like, not by a marker: the API stores no
 * merchant-only field on a method (`vendor_description` reads back empty), and a
 * buyer-facing description is the wrong place for one. So any disabled plain
 * method with the source's name and link counts, including one the operator made
 * by hand, which is the method they would want used anyway.
 */
export function findShoperParcelTwin(
  source: ShoperShippingRow,
  shippings: readonly ShoperShippingRow[]
): number | null {
  const sourceId = toPositiveInt(source.shipping_id);
  const name = trimmed(source.name);
  if (sourceId === null || name === undefined) {
    return null;
  }
  for (const row of shippings) {
    const id = toPositiveInt(row.shipping_id);
    if (
      id !== null &&
      id !== sourceId &&
      acceptsShoperManualParcel(row) &&
      isShoperShippingSwitchedOff(row) &&
      trimmed(row.name) === name &&
      (trimmed(row.url) ?? '') === (trimmed(source.url) ?? '')
    ) {
      return id;
    }
  }
  return null;
}

/**
 * A twin is created with only `translations.<lang>.active: 0` (the top-level flag
 * is ignored on create), so its top-level `active` may still read back as on.
 * Off therefore means either the top-level flag is off or every translation is:
 * one language switched off alone leaves the method in the cart elsewhere.
 */
function isShoperShippingSwitchedOff(row: ShoperShippingRow): boolean {
  if (readShoperFlag(row.active) === false) {
    return true;
  }
  const translations = Object.values(row.translations ?? {});
  return translations.length > 0 && translations.every((t) => readShoperFlag(t.active) === false);
}

/**
 * `POST /shippings` body for the source method's twin, or null when the source
 * lacks what the create needs (a name, a tax rate, a zone). Every language the
 * source is translated into gets the same name and link, switched off.
 */
export function buildShoperParcelTwinRequest(
  source: ShoperShippingRow
): ShoperShippingCreateRequest | null {
  const name = trimmed(source.name);
  const taxId = toPositiveInt(source.tax_id);
  const zoneId = toPositiveInt(source.zone_id);
  if (name === undefined || taxId === null || zoneId === null) {
    return null;
  }
  const url = trimmed(source.url) ?? '';
  const languages = Object.keys(source.translations ?? {});
  const translations = Object.fromEntries(
    (languages.length > 0 ? languages : ['pl_PL']).map((lang) => {
      const t = source.translations?.[lang];
      return [
        lang,
        { name: trimmed(t?.name) ?? name, url: trimmed(t?.url) ?? url, active: 0 as const },
      ];
    })
  );
  const payments = (source.payments ?? [])
    .map((p) => toPositiveInt(p.payment_id))
    .filter((id): id is number => id !== null);
  return { tax_id: taxId, zone_id: zoneId, cost: 0, payments, translations };
}

function trimmed(value: string | null | undefined): string | undefined {
  const t = value?.trim();
  return t ? t : undefined;
}

/**
 * The shipping method a parcel falls back to once Shoper has refused the order's
 * own method (or the order names none). The operator's explicit choice wins;
 * else the shop's first active plain method, skipping any id in `excluded` (the
 * method just refused). Null when none qualifies.
 *
 * `shippings` is only consulted when nothing is configured, so a caller that has
 * a configured id need not read the shop's methods at all.
 */
export function selectShoperParcelFallbackShipping(input: {
  readonly configuredShippingId: number | undefined;
  readonly shippings: readonly ShoperShippingRow[];
  readonly excluded?: ReadonlySet<number>;
}): ShoperParcelShippingChoice | null {
  if (input.configuredShippingId !== undefined) {
    return { shippingId: input.configuredShippingId, source: 'config' };
  }
  for (const row of input.shippings) {
    const id = toPositiveInt(row.shipping_id);
    if (
      id !== null &&
      input.excluded?.has(id) !== true &&
      readShoperFlag(row.active) !== false &&
      acceptsShoperManualParcel(row)
    ) {
      return { shippingId: id, source: 'fallback' };
    }
  }
  return null;
}

/**
 * Idempotency. The relay re-delivers an event (retry, late waybill #1947), and a
 * second parcel without `products[]` would try to ship a remainder of zero, so:
 * - the same tracking number already on a parcel -> nothing to do;
 * - a tracking number arriving for an order whose only parcel has none -> attach it;
 * - no tracking number and a parcel already exists -> nothing to do;
 * - parcels exist under other tracking numbers (or several are untracked) -> conflict;
 * - otherwise -> create the parcel.
 */
export function planShoperParcelWrite(
  existing: readonly ShoperParcel[],
  trackingNumber: string | undefined,
): ShoperParcelPlan {
  if (trackingNumber !== undefined && existing.some((p) => normalize(p.shipping_code) === trackingNumber)) {
    return { kind: 'already-applied' };
  }
  if (existing.length === 0) {
    return { kind: 'create' };
  }
  if (trackingNumber === undefined) {
    return { kind: 'already-applied' };
  }
  const untracked = existing.filter((p) => normalize(p.shipping_code) === undefined);
  if (untracked.length === 1) {
    return {
      kind: 'attach-tracking',
      parcelId: String(untracked[0].parcel_id),
      alreadySent: readShoperFlag(untracked[0].sent) === true,
    };
  }
  // A new tracking number on an order that already has tracked parcels is a
  // second shipment; without lines OpenLinker cannot say what it carries, and a
  // parcel without products[] would ship a remainder of zero. Refused, not guessed.
  return { kind: 'conflict' };
}

/** A parcel Shoper records as sent: its `sent` flag, or a send date when the flag is absent. */
export function isShoperParcelSent(parcel: ShoperParcel): boolean {
  const flag = readShoperFlag(parcel.sent);
  if (flag !== undefined) {
    return flag;
  }
  return typeof parcel.send_date === 'string' && parcel.send_date.trim() !== '';
}

/**
 * Whether an order has left the shop, from its status and (when they could be
 * read) its parcels. `null` is "unknown" and never "not dispatched".
 *
 * - A sent parcel is proof on its own, whatever the status says: an order
 *   cancelled after its parcel left was still dispatched.
 * - A status of type 3 ("completed", the shop's sent bucket) is dispatched.
 * - Types 1 and 2 (new, in progress) are not.
 * - Type 4 splits by meaning. A cancellation is recognised and reads `false`. A
 *   refund or return usually FOLLOWS a shipment, so only the parcels can answer:
 *   none sent reads `false` (the processor's read-back draws the same line), and
 *   parcels that could not be read leave it unknown.
 * - A status the shop does not list, or a type outside 1-4, is unknown.
 *
 * `parcels` is `null` when the parcel read failed or was not made.
 */
export function readShoperDispatched(
  status: ShoperOrderStatusInfo | null,
  parcels: readonly ShoperParcel[] | null,
): boolean | null {
  if (parcels !== null && parcels.some(isShoperParcelSent)) {
    return true;
  }
  if (status === null) {
    return null;
  }
  switch (status.type) {
    case SHOPER_STATUS_TYPE.Completed:
      return true;
    case SHOPER_STATUS_TYPE.New:
    case SHOPER_STATUS_TYPE.InProgress:
      return false;
    case SHOPER_STATUS_TYPE.NotCompleted:
      if (mapShoperOrderStatus(status) === 'cancelled') {
        return false;
      }
      return parcels === null ? null : false;
    default:
      return null;
  }
}

export function normalizeTrackingNumber(value: string | undefined): string | undefined {
  return normalize(value);
}

function normalize(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
