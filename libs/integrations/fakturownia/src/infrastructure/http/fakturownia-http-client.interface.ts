/**
 * Fakturownia HTTP Client Contract
 *
 * What the capability adapter codes against, so its specs use an in-memory fake.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/http
 */
export interface FakturowniaBinaryResponse {
  data: Uint8Array;
  contentType: string;
}

export interface IFakturowniaHttpClient {
  get<T>(path: string, query?: Record<string, string>): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  /** Bytes of a file, or `null` when Fakturownia redirects: the file does not exist yet. */
  getBinary(path: string, query?: Record<string, string>): Promise<FakturowniaBinaryResponse | null>;
}
