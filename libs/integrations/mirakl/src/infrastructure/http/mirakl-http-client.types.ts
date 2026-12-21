/**
 * Mirakl HTTP Client Types
 *
 * Transport-layer types for `MiraklHttpClient`: retry configuration, request
 * options, the response envelope, the file-upload shape used by the CSV
 * imports, and the two page envelopes Mirakl paginates with.
 *
 * @module libs/integrations/mirakl/src/infrastructure/http
 */

/** The methods the Mirakl Seller API uses. */
export type MiraklHttpMethod = 'GET' | 'POST' | 'PUT';

/** Bounded in-request retry. The sync runner is the second retry tier. */
export interface RetryConfig {
  maxRetries: number;
  initialDelayMs: number;
  backoffMultiplier: number;
  maxDelayMs: number;
}

/** Same modest budget as the Erli client: 3 retries, 500 ms to 8 s jittered. */
export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelayMs: 500,
  backoffMultiplier: 2,
  maxDelayMs: 8000,
};

/** A query value; `undefined` is dropped, an array repeats the parameter. */
export type MiraklQueryValue =
  | string
  | number
  | boolean
  | undefined
  | ReadonlyArray<string | number | boolean>;

export interface MiraklRequestOptions {
  queryParams?: Readonly<Record<string, MiraklQueryValue>>;
  /** Per-attempt timeout override (ms); defaults to 30 s. */
  timeoutMs?: number;
  /**
   * Response body ceiling override (bytes); defaults to 8 MB. Only for a
   * filtered read whose one result can itself be large (a VL11 list).
   */
  maxResponseBytes?: number;
  /**
   * Whether a 5xx or a transport failure may be retried. Defaults to `true`
   * for GET and PUT and `false` for POST; `false` is for a PUT that creates
   * something with no idempotency key (OR28 refunds). File uploads never retry
   * on those failures: a re-sent import could be applied twice.
   */
  idempotent?: boolean;
}

export interface MiraklHttpResponse<T> {
  status: number;
  data: T;
}

/**
 * One file sent as `multipart/form-data`: a CSV import (STO01, PRI01, P41,
 * OF01) or an order document (OR74, binary, with a JSON description field).
 */
export interface MiraklFileUpload {
  /** Form field name Mirakl expects: `file` for imports, `files` for OR74. */
  fieldName: string;
  fileName: string;
  contentType: string;
  content: string | Uint8Array;
  /**
   * Extra form fields sent next to the file (OR74 `order_documents`). A plain
   * string is sent as a `text/plain` part; OR74's `order_documents` field is a
   * JSON part, so it needs `{ value, contentType }` to set the part's own
   * Content-Type.
   */
  fields?: Readonly<
    Record<string, string | { readonly value: string; readonly contentType: string }>
  >;
}

/** Offset-paginated list (OR11, OF21, P31): items under a resource key. */
export type MiraklOffsetPage = Readonly<Record<string, unknown>> & {
  readonly total_count?: number;
};

/** Seek-paginated list (OF02, RT11, PRI02). */
export interface MiraklSeekPage<T> {
  readonly data?: readonly T[];
  readonly next_page_token?: string | null;
}
