/**
 * wFirma HTTP Client
 *
 * Fetch wrapper for wFirma's API with API-key headers. The host is fixed. Keys
 * and request or response bodies are never logged. The outcome is read from
 * `status.code` in the body, because wFirma can report an error with HTTP 200.
 *
 * @module libs/integrations/wfirma/src/infrastructure/http
 * @implements {IWfirmaHttpClient}
 */
import type { LoggerPort } from '@openlinker/shared/logging';
import { isProvablyUnsentTransportError, type FetchLike } from '@openlinker/shared/http';
import { WfirmaApiError, type WfirmaApiErrorOptions } from '../../domain/exceptions/wfirma-api.error';
import type { WfirmaCredentials } from '../../domain/types/wfirma-connection.types';
import type { IWfirmaHttpClient } from './wfirma-http-client.interface';

const BASE_URL = 'https://api2.wfirma.pl';
/**
 * Per request. A correction is a lookup, one or two reads, the create and one
 * more lookup, and together they must stay under core's 120 s ceiling.
 */
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_FIELDS_IN_REASON = 5;
const PDF_MAGIC = '%PDF';

const REASONS: Readonly<Record<string, string>> = {
  AUTH: 'wFirma refused the keys. Check the access key, the secret key and the application key (appKey) on the connection.',
  'AUTH FAILED LIMIT WAIT 5 MINUTES':
    'wFirma blocked sign-in for 5 minutes after too many wrong keys. Check the keys, wait 5 minutes and try again.',
  'ACCESS DENIED':
    'The wFirma user behind these keys has no permission for this action. Give the user access to invoices in wFirma.',
  'DENIED SCOPE REQUESTED':
    'The wFirma user behind these keys has no permission for this action. Give the user access to invoices in wFirma.',
  'COMPANY ID REQUIRED':
    'wFirma does not accept the company ID. Check the company ID on the connection.',
  'NOT FOUND': 'wFirma did not find this document or company.',
  'OUT OF SERVICE': 'wFirma has switched its API off for a while. Try again later.',
  'SNAPSHOT LOCK': 'wFirma is restoring this company from a backup. Try again later.',
  'TOTAL REQUESTS LIMIT EXCEEDED': 'The wFirma request limit is used up. Try again later.',
};
const KSEF_REASON =
  'wFirma did not create the document, because this wFirma user is not authorised in KSeF. In wFirma open Przychody, KSeF i integracje, authorise the user, then issue again.';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every `{field, message}` below any `errors` node: invoice, buyer or line. */
function collectErrors(node: unknown, inErrors = false): Record<string, unknown>[] {
  if (typeof node !== 'object' || node === null) return [];
  if (inErrors && isObject(node) && ('field' in node || 'message' in node)) return [node];
  return Object.entries(node).flatMap(([key, child]) =>
    collectErrors(child, inErrors || key === 'errors')
  );
}

function validationOptions(body: unknown): WfirmaApiErrorOptions {
  const errors = collectErrors(body);
  // Messages are only searched, never passed on: they can echo submitted values.
  if (errors.some(({ message }) => typeof message === 'string' && /ksef/i.test(message))) {
    return { reason: KSEF_REASON, failureCause: 'connection-setup' };
  }
  const fields = [...new Set(errors.map(({ field }) => field))]
    .filter((field): field is string => typeof field === 'string' && /^[A-Za-z0-9_.]+$/.test(field))
    .slice(0, MAX_FIELDS_IN_REASON)
    // "tax id" is the wording core recognises as a buyer tax id problem.
    .map((field) => (field === 'nip' ? 'nip (buyer tax id)' : field));
  return fields.length > 0 ? { reason: `wFirma refused these fields: ${fields.join(', ')}.` } : {};
}

export class WfirmaHttpClient implements IWfirmaHttpClient {
  constructor(
    private readonly credentials: WfirmaCredentials,
    readonly companyId: string,
    private readonly logger: LoggerPort,
    private readonly fetchImpl: FetchLike
  ) {}

  async call(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { status, bytes } = await this.send(path, body);
    return this.readAnswer(path, status, bytes);
  }

  async download(path: string, body?: Record<string, unknown>): Promise<Uint8Array> {
    const { status, bytes } = await this.send(path, body);
    if (Buffer.from(bytes.subarray(0, PDF_MAGIC.length)).toString('latin1') === PDF_MAGIC) {
      return bytes;
    }
    this.readAnswer(path, status, bytes);
    throw new WfirmaApiError(`wFirma ${path} did not return a PDF`, null, { httpStatus: status });
  }

  private readAnswer(path: string, httpStatus: number, bytes: Uint8Array): Record<string, unknown> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      parsed = undefined;
    }
    const answer = isObject(parsed) && isObject(parsed.api) ? parsed.api : parsed;
    const status = isObject(answer) && isObject(answer.status) ? answer.status.code : undefined;
    const code = typeof status === 'string' ? status.trim().toUpperCase() : this.codeFor(httpStatus);
    if (isObject(answer) && code === 'OK' && httpStatus < 400) return answer;

    this.logger.warn(`wFirma ${path} -> HTTP ${httpStatus}, ${code ?? 'no status code'}`);
    throw new WfirmaApiError(`wFirma ${path} failed: ${code ?? `HTTP ${httpStatus}`}`, code, {
      httpStatus,
      ...(code !== null && REASONS[code] ? { reason: REASONS[code] } : {}),
      ...(code === 'AUTH' || code === 'COMPANY ID REQUIRED'
        ? { failureCause: 'connection-setup' as const }
        : {}),
      ...(code === 'ERROR' ? validationOptions(answer) : {}),
    });
  }

  /** For an answer without a readable `status.code`. Everything else stays in doubt. */
  private codeFor(httpStatus: number): string | null {
    if (httpStatus === 401) return 'AUTH';
    if (httpStatus === 403) return 'ACCESS DENIED';
    if (httpStatus === 404) return 'NOT FOUND';
    if (httpStatus === 429) return 'TOTAL REQUESTS LIMIT EXCEEDED';
    return null;
  }

  /** The timeout covers the body read too. */
  private async send(
    path: string,
    body?: Record<string, unknown>
  ): Promise<{ status: number; bytes: Uint8Array }> {
    const query = new URLSearchParams({
      inputFormat: 'json',
      outputFormat: 'json',
      company_id: this.companyId,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(`${BASE_URL}/${path}?${query.toString()}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          accessKey: this.credentials.accessKey,
          secretKey: this.credentials.secretKey,
          appKey: this.credentials.appKey,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify({ api: body }) } : {}),
      });
      return { status: res.status, bytes: await this.readCapped(res, path) };
    } catch (error) {
      if (error instanceof WfirmaApiError) throw error;
      const outcome = controller.signal.aborted ? 'timed out' : 'did not complete';
      this.logger.warn(`wFirma ${path} ${outcome}`);
      throw new WfirmaApiError(`wFirma ${path} ${outcome}`, null, {
        failureMode: isProvablyUnsentTransportError(error) ? 'rejected' : 'in-doubt',
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async readCapped(res: Response, path: string): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new WfirmaApiError(`wFirma ${path} exceeds the ${MAX_RESPONSE_BYTES}-byte cap`, null, {
          httpStatus: res.status,
        });
      }
      chunks.push(value);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
}
