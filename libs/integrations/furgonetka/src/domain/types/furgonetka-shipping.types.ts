/**
 * Furgonetka Shipping Wire Types
 *
 * The request and response shapes the shipping adapter reads and writes,
 * trimmed to the fields it uses. Measured on the sandbox (2026-12-06/07); the
 * raw replies live in `infrastructure/adapters/__fixtures__/`. Note that
 * `package_id` comes back as a string from `/packages` but as a number inside
 * command replies and webhook bodies, so the adapter always `String()`s it.
 *
 * @module libs/integrations/furgonetka/src/domain/types
 */

/** A party on `POST /packages` (`pickup` = sender, `receiver`). */
export interface FurgonetkaPartyRequest {
  /** Required by Furgonetka only when `company` is empty. */
  readonly name?: string;
  readonly company?: string;
  readonly street?: string;
  readonly postcode?: string;
  readonly city?: string;
  readonly country_code?: string;
  readonly email: string;
  readonly phone: string;
  /** Pickup point code in the service's network (`KRA80M`, `PL64044`). */
  readonly point?: string;
}

export interface FurgonetkaParcelRequest {
  /** Centimetres. */
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** Kilograms. */
  readonly weight?: number;
  /** Declared value in PLN; omitted when the caller declares none. */
  readonly value?: number;
  readonly description: string;
}

export interface FurgonetkaCodRequest {
  readonly amount: number;
  readonly express: boolean;
  readonly iban: string;
  readonly name: string;
}

/** `POST /packages` body. */
export interface FurgonetkaCreatePackageRequest {
  readonly service_id: number;
  readonly type: 'package';
  readonly pickup: FurgonetkaPartyRequest;
  readonly receiver: FurgonetkaPartyRequest;
  readonly parcels: readonly FurgonetkaParcelRequest[];
  readonly user_reference_number: string;
  /**
   * COD must sit here: Furgonetka silently ignores a top-level `cod` and ships
   * the parcel without collecting (sandbox, 2026-12-07).
   */
  readonly additional_services?: { readonly cod: FurgonetkaCodRequest };
}

export interface FurgonetkaParcel {
  /** The carrier waybill; null until the package is ordered. */
  readonly package_no?: string | null;
  readonly tracking_url?: string | null;
}

/** `GET /packages/{id}` (and each item of the `/packages` list). */
export interface FurgonetkaPackage {
  readonly package_id: string | number;
  /** `waiting` (in the cart), `ordered`, `cancelled`, ... Stays `ordered` after delivery. */
  readonly state?: string;
  /** Furgonetka carrier code: `dpd`, `inpost`, `poczta`, ... */
  readonly service?: string;
  readonly service_id?: number;
  readonly user_reference_number?: string | null;
  readonly parcels?: readonly FurgonetkaParcel[];
}

export interface FurgonetkaPackagesListResponse {
  readonly packages?: readonly FurgonetkaPackage[];
}

/** One `GET /account/services` entry. */
export interface FurgonetkaAccountService {
  readonly id: number;
  readonly service: string;
  readonly name?: string;
}

export interface FurgonetkaAccountServicesResponse {
  readonly services?: readonly FurgonetkaAccountService[];
}

/** An error inside a command reply; unlike HTTP errors it often has no `code`. */
export interface FurgonetkaCommandError {
  readonly path?: string;
  readonly message?: string;
  readonly code?: string;
}

/** `GET /order-commands/{uuid}`, `GET /cancel-command/{uuid}` and `GET /pickup-commands/{uuid}`. */
export interface FurgonetkaCommand {
  /** `queueing`, `running`, then one of `successful`, `partial_success`, `error`, `cancelled`. */
  readonly status: string;
  readonly errors?: readonly FurgonetkaCommandError[];
  readonly successfully_ordered_packages?: readonly (string | number)[];
}

export interface FurgonetkaTrackingEvent {
  /** `ordered`, `collected`, `collect-problem`, `transit`, `delivery`, `delivery-problem`, `delivered`, `returned`, `canceled`. */
  readonly state: string;
  readonly status?: string;
  /** ISO 8601 with offset. */
  readonly datetime?: string;
}

/** `GET /packages/{id}/tracking`, newest event first. */
export interface FurgonetkaTrackingResponse {
  readonly tracking?: readonly FurgonetkaTrackingEvent[];
}

export interface FurgonetkaPointHours {
  readonly start_hour?: string;
  readonly end_hour?: string;
}

export interface FurgonetkaPoint {
  readonly code: string;
  readonly name?: string;
  readonly active?: boolean;
  readonly type?: string;
  readonly service?: string;
  readonly service_type?: string;
  readonly opening_hours?: Readonly<Record<string, FurgonetkaPointHours | null>> | null;
  readonly coordinates?: { readonly latitude?: number; readonly longitude?: number } | null;
  readonly address?: {
    readonly street?: string | null;
    readonly house_number?: string | null;
    readonly postcode?: string | null;
    readonly city?: string | null;
    readonly country_code?: string | null;
  } | null;
}

/** `POST /points/map` body. */
export interface FurgonetkaPointsMapRequest {
  readonly location: { readonly search_phrase: string; readonly points_max_distance: number };
  readonly filters: {
    readonly services?: readonly string[];
    readonly country_codes: readonly string[];
    readonly limit: number;
  };
}

export interface FurgonetkaPointsMapResponse {
  readonly points?: readonly FurgonetkaPoint[];
}

/**
 * One slot of `POST /packages/pickup-date-proposals`. Shapes from the official
 * OpenAPI (`PickupDateAvailability`); not yet probed on the sandbox.
 */
export interface FurgonetkaPickupDateProposal {
  readonly date?: string | null;
  readonly min_time?: string;
  readonly max_time?: string;
  readonly available?: boolean;
  /** md5 of the date and range; sent back on the booking. */
  readonly hash?: string;
}

export interface FurgonetkaPickupDateProposalsResponse {
  readonly packages?: readonly {
    readonly package_id?: string | number;
    readonly proposals?: readonly FurgonetkaPickupDateProposal[];
  }[];
}

/** `PUT /pickup-commands/{uuid}` `pickup_date`; only `date` is required. */
export interface FurgonetkaPickupDate {
  readonly date: string;
  readonly min_time?: string;
  readonly max_time?: string;
  readonly hash?: string;
}

/** `GET /pickup-commands/{uuid}` (`PickupCommandGetOut`). */
export interface FurgonetkaPickupCommand extends FurgonetkaCommand {
  readonly pickup_details?: readonly {
    /** The carrier's pickup number (`NR123`). */
    readonly pickup_id?: string;
    readonly package_ids?: readonly number[];
  }[];
}
