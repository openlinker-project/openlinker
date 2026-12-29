/**
 * Furgonetka HTTP Client Interface
 *
 * The REST surface the capability adapters talk to. Paths are relative to the
 * environment's API host (`/packages`, `/account/services`, ...).
 *
 * @module libs/integrations/furgonetka/src/infrastructure/http
 */

export interface FurgonetkaWriteOptions {
  /**
   * The write is safe to send twice (it carries its own idempotency key, or
   * repeating it changes nothing). Without it a 5xx or a lost answer raises
   * `FurgonetkaAmbiguousWriteException`, which the job runner never retries.
   */
  readonly idempotent?: boolean;
}

export interface FurgonetkaBinaryResponse {
  /** 200 with a document, or 204 while Furgonetka is still producing it. */
  readonly status: number;
  /** Lower-cased `Content-Type`, '' when absent. */
  readonly contentType: string;
  /** Empty on 204. */
  readonly bytes: Uint8Array;
}

export interface IFurgonetkaHttpClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<T>;
  put<T>(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<T>;
  delete(path: string): Promise<void>;
  getBinary(path: string): Promise<FurgonetkaBinaryResponse>;
  postBinary(path: string, body: unknown, options?: FurgonetkaWriteOptions): Promise<FurgonetkaBinaryResponse>;
}
