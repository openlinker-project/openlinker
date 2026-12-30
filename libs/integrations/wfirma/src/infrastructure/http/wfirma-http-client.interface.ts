/**
 * wFirma HTTP Client Contract
 *
 * What the capability adapter codes against, so its specs use an in-memory fake.
 *
 * @module libs/integrations/wfirma/src/infrastructure/http
 */
export interface IWfirmaHttpClient {
  /** The company every call is made for. */
  readonly companyId: string;
  /**
   * One API action, e.g. `invoices/get/12`. Resolves only for `status.code = OK`.
   * `body` is what goes inside the `api` element.
   */
  call(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** An action that answers with a PDF. */
  download(path: string, body?: Record<string, unknown>): Promise<Uint8Array>;
}
