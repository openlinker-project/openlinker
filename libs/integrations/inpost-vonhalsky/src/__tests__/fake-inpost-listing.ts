/**
 * Fake InPost listing API (tests)
 *
 * Creates, reopens and hides offers as Stage did (#4658): a create answers with
 * the offer id, the offer answers 404 for a while, and InPost has no check for a
 * repeated `externalId`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { answer, API_URL, login, ORGANIZATION_ID, TOKEN_URL } from './vonhalsky-test.helper';

type Json = Record<string, unknown>;

export interface ListedOffer {
  readonly id: string;
  status: string;
  externalId?: string;
  product: Json;
  stock: Json;
  price: Json;
  metadata: Json;
  /** InPost has the offer and does not show it yet. */
  hidden: boolean;
}

export interface ListingCall {
  readonly method: string;
  /** Without the organization prefix. */
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: Json | undefined;
}

const ROOT = `/inpsa/v1/organizations/${ORGANIZATION_ID}`;

export class FakeInPostListing {
  readonly calls: ListingCall[] = [];
  readonly offers: ListedOffer[] = [];
  readonly events: Json[] = [];
  categories: Json[] = [];
  commandStatus = 'SUCCESS';
  /** New offers stay hidden until `reveal`. */
  hideNewOffers = false;
  /** The create is applied, and its answer is lost. */
  loseCreateAnswer = false;
  /** By method and path. Answered once, and nothing is applied. */
  readonly next = new Map<string, Response | Error>();

  add(id: string, overrides: Partial<ListedOffer> = {}): ListedOffer {
    const offer: ListedOffer = {
      id,
      status: 'PUBLISHED',
      product: {},
      stock: { quantity: 1, unit: 'UNIT' },
      price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '23%' },
      metadata: {},
      hidden: false,
      ...overrides,
    };
    this.offers.push(offer);
    return offer;
  }

  reveal(): void {
    this.offers.forEach((offer) => (offer.hidden = false));
  }

  callsTo(method: string, path: string): ListingCall[] {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  readonly fetch = (url: string, init: RequestInit): Promise<Response> => {
    if (url === TOKEN_URL) {
      return Promise.resolve(login());
    }
    const { pathname, searchParams } = new URL(url);
    const path = pathname.startsWith(ROOT)
      ? pathname.slice(ROOT.length)
      : pathname.slice(new URL(API_URL).pathname.length);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Json) : undefined;
    this.calls.push({ method, path, query: searchParams, body });
    const scripted = this.next.get(`${method} ${path}`);
    if (scripted !== undefined) {
      this.next.delete(`${method} ${path}`);
      return scripted instanceof Error ? Promise.reject(scripted) : Promise.resolve(scripted);
    }
    return this.respond(method, path, searchParams, body);
  };

  private respond(
    method: string,
    path: string,
    query: URLSearchParams,
    body: Json | undefined,
  ): Promise<Response> {
    if (method === 'POST' && path === '/offers') {
      return this.create(body ?? {});
    }
    if (path === '/offers') {
      const visible = this.offers.filter(({ hidden }) => !hidden);
      const offset = Number(query.get('offset'));
      const limit = Number(query.get('limit'));
      return ok({
        data: visible.slice(offset, offset + limit).map(toRow),
        page: { limit, offset, total: visible.length },
      });
    }
    if (path === '/v1/categories') {
      return ok(this.categories);
    }
    if (path === '/offers/events') {
      const until = this.events.findIndex(({ id }) => id === query.get('untilId'));
      return ok({ data: this.events.slice(until + 1, until + 1 + Number(query.get('limit'))) });
    }
    if (path.startsWith('/offers/commands/')) {
      return ok({
        status: this.commandStatus,
        errors: [{ fieldName: 'product.name', message: 'Nazwa jest niedozwolona' }],
      });
    }
    const [, , id, action] = path.split('/');
    const offer = this.offers.find((candidate) => candidate.id === id && !candidate.hidden);
    if (offer === undefined) {
      return Promise.resolve(answer(404, { errorCode: 'NOT_FOUND' }));
    }
    if (action === 'reopen') {
      offer.status = 'PENDING';
      return ok({ commandId: `reopen-${id}`, status: 'PENDING' }, 202);
    }
    if (method === 'PATCH') {
      const { product, ...others } = body ?? {};
      Object.assign(offer, others);
      Object.assign(offer.product, product);
      offer.metadata = {};
    }
    return ok(toRow(offer));
  }

  private create(body: Json): Promise<Response> {
    const id = `offer-${this.offers.length + 1}`;
    this.add(id, { ...(body as Partial<ListedOffer>), status: 'PENDING', hidden: this.hideNewOffers });
    this.events.unshift({
      id: `event-${id}`,
      offer: { id, externalId: body.externalId },
      offerEventType: 'CREATED',
      occurredAt: new Date().toISOString(),
    });
    if (this.loseCreateAnswer) {
      this.loseCreateAnswer = false;
      return Promise.reject(new TypeError('socket hang up'));
    }
    return ok({ commandId: `create-${id}`, offerId: id, externalId: body.externalId }, 201);
  }
}

function ok(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(answer(status, body));
}

function toRow({ metadata, hidden: _hidden, ...offer }: ListedOffer): Json {
  return { offer, metadata };
}
