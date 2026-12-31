/**
 * Fake InPost offer API (tests)
 *
 * Holds offers and answers as Stage did (#4658): a batch item for an offer that
 * does not exist still ends as `SUCCESS`, one invalid item refuses the whole
 * batch, and a sale lowers the stock without any trace.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { answer, API_URL, login, ORGANIZATION_ID, TOKEN_URL } from './vonhalsky-test.helper';

interface FakeOffer {
  readonly id: string;
  status: string;
  externalId?: string;
  product?: { ean?: string };
  stock: { quantity: number; unit?: string };
  price: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
}

export interface FakeOfferEvent {
  readonly id: string;
  readonly offer: { readonly id: string; readonly externalId?: string };
  readonly offerEventType: string;
  readonly occurredAt: string;
}

export interface RecordedCall {
  readonly method: string;
  /** Without the organization prefix, for example `/offers/stocks`. */
  readonly path: string;
  readonly body: unknown;
}

const OFFERS_ROOT = `${API_URL}/v1/organizations/${ORGANIZATION_ID}`;

export class FakeInPostOffers {
  readonly calls: RecordedCall[] = [];
  readonly offers = new Map<string, FakeOffer>();
  /** Newest first, as InPost lists them. */
  readonly events: FakeOfferEvent[] = [];
  /** InPost answers a page of events with at most this many. */
  eventPageCap = 1_000;
  /** Batch writes to these offers are accepted and then lost. */
  readonly ignored = new Set<string>();
  /** Batch items that InPost calls invalid. */
  readonly invalid = new Set<string>();
  /** InPost refuses to show these offers. */
  readonly unreadable = new Set<string>();
  commandStatus = 'SUCCESS';
  /** InPost refuses every read of a command. */
  brokenCommands = false;
  /** Answers the next write with this and changes nothing. */
  nextWrite: Response | Error | null = null;

  add(id: string, overrides: Partial<Omit<FakeOffer, 'id'>> = {}): this {
    this.offers.set(id, {
      id,
      status: 'PUBLISHED',
      stock: { quantity: 5, unit: 'PAIR' },
      price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '23%' },
      metadata: {},
      ...overrides,
    });
    return this;
  }

  /** Adds an event as the newest one. */
  addEvent(offerId: string, offerEventType: string, occurredAt: string, externalId?: string): FakeOfferEvent {
    const event = {
      id: `event-${this.events.length + 1}`,
      offer: { id: offerId, ...(externalId === undefined ? {} : { externalId }) },
      offerEventType,
      occurredAt,
    };
    this.events.unshift(event);
    return event;
  }

  offer(id: string): FakeOffer {
    const offer = this.offers.get(id);
    if (!offer) throw new Error(`No offer ${id}`);
    return offer;
  }

  /** A buyer buys. InPost lowers the stock by itself. */
  sell(id: string, units: number): void {
    this.offer(id).stock.quantity -= units;
  }

  callsTo(method: string, path?: string): RecordedCall[] {
    return this.calls.filter((call) => call.method === method && (path === undefined || call.path === path));
  }

  readonly fetch = (url: string, init: RequestInit): Promise<Response> => {
    if (url === TOKEN_URL) {
      return Promise.resolve(login());
    }
    const { pathname, search, searchParams } = new URL(url);
    const path = `${API_URL.slice(0, API_URL.indexOf('/inpsa'))}${pathname}`.slice(OFFERS_ROOT.length);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, path: `${path}${search}`, body });
    if (method === 'PATCH' && this.nextWrite !== null) {
      const next = this.nextWrite;
      this.nextWrite = null;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }
    if (method === 'PATCH') {
      if (path === '/offers/stocks') return Promise.resolve(this.patchStocks(body));
      if (path === '/offers/prices') return Promise.resolve(this.patchPrices(body));
      return Promise.resolve(this.patchOffer(path, body));
    }
    if (path === '/offers/events') {
      return Promise.resolve(
        this.listEvents(Number(searchParams.get('limit')), searchParams.get('untilId')),
      );
    }
    if (path === '/offers') {
      return Promise.resolve(this.list(Number(searchParams.get('offset')), Number(searchParams.get('limit'))));
    }
    if (path.startsWith('/offers/commands/')) {
      return Promise.resolve(
        this.brokenCommands
          ? answer(400, { errorCode: 'BAD_REQUEST' })
          : answer(200, { status: this.commandStatus, errors: [{ message: 'Not allowed' }] }),
      );
    }
    const id = path.slice('/offers/'.length);
    if (this.unreadable.has(id)) {
      return Promise.resolve(answer(400, { errorCode: 'BAD_REQUEST' }));
    }
    const offer = this.offers.get(id);
    return Promise.resolve(offer ? answer(200, toRow(offer)) : answer(404, { errorCode: 'NOT_FOUND' }));
  };

  private list(offset: number, limit: number): Response {
    const all = [...this.offers.values()];
    return answer(200, {
      data: all.slice(offset, offset + limit).map(toRow),
      page: { limit, offset, total: all.length },
    });
  }

  /** `untilId` leaves out that event and every newer one. */
  private listEvents(limit: number, untilId: string | null): Response {
    const start = untilId === null ? 0 : this.events.findIndex(({ id }) => id === untilId) + 1;
    const rows = start === 0 && untilId !== null ? [] : this.events.slice(start);
    return answer(200, { data: rows.slice(0, Math.min(limit, this.eventPageCap)) });
  }

  private patchStocks(body: unknown): Response {
    const items = body as Array<{ offerId: string; stock: { quantity: number; unit: string } }>;
    const wrong = items.findIndex(({ offerId }) => this.invalid.has(offerId));
    if (wrong >= 0) {
      return answer(400, {
        errorCode: 'CONSTRAINT_VIOLATION',
        details: [{ field: `[${wrong}].stock.unit`, detail: 'nie może mieć wartości null' }],
      });
    }
    for (const { offerId, stock } of items) {
      const offer = this.offers.get(offerId);
      if (offer && !this.ignored.has(offerId)) offer.stock = stock;
    }
    return answer(
      200,
      items.map(({ offerId }) => ({ offerId, commandId: `command-${offerId}`, status: 'PENDING' })),
    );
  }

  private patchPrices(body: unknown): Response {
    const items = body as Array<{ offerId: string; price: { amount: number; currency: string } }>;
    const wrong = items.findIndex(({ offerId }) => this.invalid.has(offerId));
    if (wrong >= 0) {
      return answer(400, {
        errorCode: 'CONSTRAINT_VIOLATION',
        details: [{ field: `[${wrong}].price.amount`, detail: 'niepoprawna wartość' }],
      });
    }
    for (const { offerId, price } of items) {
      const offer = this.offers.get(offerId);
      if (offer && !this.ignored.has(offerId)) offer.price = { ...offer.price, grossPrice: price };
    }
    return answer(
      200,
      items.map(({ offerId }) => ({ offerId, commandId: `price-command-${offerId}`, status: 'PENDING' })),
    );
  }

  private patchOffer(path: string, body: unknown): Response {
    const id = path.slice('/offers/'.length);
    const offer = this.offers.get(id);
    if (!offer) return answer(404, { errorCode: 'NOT_FOUND' });
    if (this.invalid.has(id)) return answer(400, { errorCode: 'CONSTRAINT_VIOLATION' });
    Object.assign(offer, body);
    return answer(200, toRow(offer));
  }
}

function toRow({ metadata, ...offer }: FakeOffer): unknown {
  return { offer, metadata };
}
