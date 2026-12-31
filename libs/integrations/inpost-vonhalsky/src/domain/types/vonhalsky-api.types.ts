/**
 * InPost Von Halsky API Types
 *
 * The answers this plugin reads. Every field is optional or unknown on
 * purpose: Stage returns values that break InPost's own specification, so
 * nothing here may be trusted without a check.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/** Token service answer, success and failure. */
export interface VonHalskyTokenResponse {
  readonly access_token?: unknown;
  readonly expires_in?: unknown;
  readonly error?: unknown;
}

/** One entry of `details[]` in an API error. The useful text sits in `detail`. */
export interface VonHalskyErrorDetail {
  readonly field: string | null;
  readonly detail: string;
}

/** Every InPost error body shape, reduced to one. */
export interface VonHalskyErrorBody {
  /** `errorCode`, or the token service's `error`. */
  readonly code: string | null;
  readonly message: string | null;
  readonly details: readonly VonHalskyErrorDetail[];
  /** True when the answer had no body at all. */
  readonly empty: boolean;
}

/** `GET /offers/commands/{commandId}`. */
export interface VonHalskyCommandResponse {
  readonly commandId?: unknown;
  readonly status?: unknown;
  readonly errors?: unknown;
}
