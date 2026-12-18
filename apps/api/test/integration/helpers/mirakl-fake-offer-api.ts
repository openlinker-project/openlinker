/**
 * Mirakl Fake Offer API (#4277)
 *
 * An in-memory stand-in for the Mirakl offer endpoints behind the REAL
 * `MiraklOfferManagerAdapter`, `MiraklOfferWriteReconciler` and
 * `MiraklImportTracker`. It answers:
 *
 * - `GET /api/offers` (OF21): `sku`, `max`, `offset`.
 * - `POST /api/offers/stock/imports` (STO01) and
 *   `POST /api/offers/pricing/imports` (PRI01): keep the file, answer an
 *   `import_id`.
 * - The STO01 status (`.../{id}/status`), the PRI02 list
 *   (`/api/offers/pricing/imports?import_id=`) and both error reports, from
 *   an outcome a test sets per import.
 *
 * - `GET /api/products` (P31) by `product_references`, from cards a test adds,
 *   and `POST /api/offers` (OF24, #4278): keeps the body and answers an
 *   `import_id` whose status is read at `/api/offers/imports/{id}`.
 * - `GET /api/products/offers` (P11, #4284): no cards, so a catalogue master
 *   reads no pictures.
 *
 * Everything else rejects, so an unexpected call fails the test loudly.
 *
 * @module apps/api/test/integration/helpers
 */
import { MiraklApiException } from '@openlinker/integrations-mirakl';
import type { MiraklOffer } from '@openlinker/integrations-mirakl/domain/types/mirakl-offer.types';
import type { IMiraklHttpClient } from '@openlinker/integrations-mirakl/infrastructure/http/mirakl-http-client.interface';
import type {
  MiraklFileUpload,
  MiraklHttpResponse,
  MiraklRequestOptions,
} from '@openlinker/integrations-mirakl/infrastructure/http/mirakl-http-client.types';

export interface SubmittedImport {
  readonly importId: string;
  readonly path: string;
  readonly content: string;
}

interface ImportOutcome {
  status: string;
  linesInError: number;
  errorReport?: string;
}

const STOCK_STATUS = /^\/api\/offers\/stock\/imports\/([^/]+)\/status$/;
const OFFER_IMPORT_STATUS = /^\/api\/offers\/imports\/([^/]+)$/;
const ERROR_REPORT = /^\/api\/offers\/(?:stock\/|pricing\/)?imports\/([^/]+)\/error_report$/;

export class MiraklFakeOfferApi implements IMiraklHttpClient {
  readonly imports: SubmittedImport[] = [];
  /** OF24 bodies, in order. */
  readonly offerImports: unknown[] = [];
  private readonly cards: Array<{
    product_id: string;
    product_sku: string;
    category_code: string;
  }> = [];
  private readonly offers: MiraklOffer[] = [];
  private readonly outcomes = new Map<string, ImportOutcome>();
  private nextImport = 1;

  putCard(ean: string, cardSku: string, categoryCode: string): void {
    this.cards.push({ product_id: ean, product_sku: cardSku, category_code: categoryCode });
  }

  putOffer(offer: MiraklOffer): void {
    this.offers.push(offer);
  }

  /** What Mirakl reports for an import; absent means still running. */
  setOutcome(importId: string, outcome: ImportOutcome): void {
    this.outcomes.set(importId, outcome);
  }

  reset(): void {
    this.imports.length = 0;
    this.offerImports.length = 0;
    this.cards.length = 0;
    this.offers.length = 0;
    this.outcomes.clear();
    this.nextImport = 1;
  }

  get<T>(path: string, options?: MiraklRequestOptions): Promise<MiraklHttpResponse<T>> {
    const query = options?.queryParams ?? {};
    if (path === '/api/offers') {
      const matching = this.offers.filter(
        (offer) => typeof query.sku !== 'string' || offer.shop_sku === query.sku
      );
      const offset = Number(query.offset ?? 0);
      const max = Number(query.max ?? 10);
      return ok({ offers: matching.slice(offset, offset + max), total_count: matching.length });
    }
    if (path === '/api/products') {
      const eans = String(query.product_references ?? '')
        .split(',')
        .map((reference) => reference.replace(/^EAN\|/, ''));
      return ok({ products: this.cards.filter((card) => eans.includes(card.product_id)) });
    }
    if (path === '/api/products/offers') {
      return ok({ products: [] });
    }
    const offerImport = OFFER_IMPORT_STATUS.exec(path);
    if (offerImport) {
      return ok(this.rawStatus(decodeURIComponent(offerImport[1])));
    }
    const stock = STOCK_STATUS.exec(path);
    if (stock) {
      return ok(this.rawStatus(decodeURIComponent(stock[1])));
    }
    if (path === '/api/offers/pricing/imports') {
      const id = String(query.import_id ?? '');
      return ok({ data: [{ import_id: id, ...this.rawStatus(id) }] });
    }
    return Promise.reject(new MiraklApiException(`Mirakl fake: no GET ${path}`, 404));
  }

  getText(path: string): Promise<MiraklHttpResponse<string>> {
    const match = ERROR_REPORT.exec(path);
    const report = match ? this.outcomes.get(decodeURIComponent(match[1]))?.errorReport : undefined;
    if (report === undefined) {
      return Promise.reject(new MiraklApiException(`Mirakl fake: no report at ${path}`, 404));
    }
    return Promise.resolve({ status: 200, data: report });
  }

  postFile<T>(path: string, file: MiraklFileUpload): Promise<MiraklHttpResponse<T>> {
    if (path !== '/api/offers/stock/imports' && path !== '/api/offers/pricing/imports') {
      return Promise.reject(new MiraklApiException(`Mirakl fake: no POST ${path}`, 404));
    }
    const importId = `imp-${this.nextImport++}`;
    this.imports.push({ importId, path, content: String(file.content) });
    return ok({ import_id: importId });
  }

  post<T>(path: string, body?: unknown): Promise<MiraklHttpResponse<T>> {
    if (path !== '/api/offers') {
      return Promise.reject(new MiraklApiException(`Mirakl fake: no POST ${path}`, 404));
    }
    const importId = `imp-${this.nextImport++}`;
    this.offerImports.push(body);
    return ok({ import_id: importId });
  }

  put<T>(path: string): Promise<MiraklHttpResponse<T>> {
    return Promise.reject(new MiraklApiException(`Mirakl fake: no PUT ${path}`, 404));
  }

  private rawStatus(importId: string): Record<string, unknown> {
    const outcome = this.outcomes.get(importId);
    if (!outcome) {
      return { status: 'RUNNING', has_error_report: false };
    }
    return {
      status: outcome.status,
      lines_in_error: outcome.linesInError,
      has_error_report: outcome.errorReport !== undefined,
    };
  }
}

function ok<T>(data: unknown): Promise<MiraklHttpResponse<T>> {
  return Promise.resolve({ status: 200, data: data as T });
}
