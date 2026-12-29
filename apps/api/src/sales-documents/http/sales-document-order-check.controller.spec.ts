/**
 * SalesDocumentOrderCheckController - unit spec (#4489)
 *
 * @module apps/api/src/sales-documents/http
 */
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ISalesDocumentViewService, SalesDocumentOrderCheckPage } from '@openlinker/core/orders';
import { SalesDocumentOrderCheckQueryDto } from './dto/sales-document-order-check-query.dto';
import {
  SalesDocumentOrderCheckController,
  decodeOrderCheckCursor,
  encodeOrderCheckCursor,
} from './sales-document-order-check.controller';

const SINCE = new Date('2026-11-07T10:00:00.000Z');

function page(overrides: Partial<SalesDocumentOrderCheckPage> = {}): SalesDocumentOrderCheckPage {
  return {
    items: [],
    summary: { waiting: 0, issued: 0, outcomes: [], outcomesCapped: false },
    nextCursor: null,
    windowDays: 30,
    since: SINCE,
    ...overrides,
  };
}

describe('SalesDocumentOrderCheckController', () => {
  let view: jest.Mocked<Pick<ISalesDocumentViewService, 'checkOrders'>>;
  let controller: SalesDocumentOrderCheckController;

  beforeEach(() => {
    view = { checkOrders: jest.fn().mockResolvedValue(page()) };
    controller = new SalesDocumentOrderCheckController(view as unknown as ISalesDocumentViewService);
  });

  it('should pass every filter through, amounts as numbers, with the default page size', async () => {
    await controller.checkOrders({
      tab: 'issued',
      country: 'PL',
      connectionId: 'conn-allegro',
      q: '1043',
      tax: 'unknown',
      wants: 'yes',
      amountFrom: '100',
      amountBelow: '450.50',
      currency: 'PLN',
      payment: 'cash_on_delivery',
      sourceUnknown: true,
    });

    expect(view.checkOrders).toHaveBeenCalledWith(
      {
        tab: 'issued',
        country: 'PL',
        connectionId: 'conn-allegro',
        sourceUnknown: true,
        q: '1043',
        tax: 'unknown',
        wants: 'yes',
        amountFrom: 100,
        amountBelow: 450.5,
        currency: 'PLN',
        payment: 'cash_on_delivery',
      },
      { limit: 30, cursor: undefined },
    );
  });

  it('should round-trip the keyset cursor', async () => {
    const at = '2026-12-01T08:00:00.123456Z';
    view.checkOrders.mockResolvedValue(page({ nextCursor: { at, id: 'ol_order_7' } }));

    const first = await controller.checkOrders({});
    expect(first.nextCursor).not.toBeNull();

    await controller.checkOrders({ cursor: first.nextCursor ?? undefined, limit: 10 });

    expect(view.checkOrders).toHaveBeenLastCalledWith(expect.anything(), {
      limit: 10,
      cursor: { at, id: 'ol_order_7' },
    });
  });

  it('should refuse a malformed cursor rather than restarting from the first page', async () => {
    await expect(controller.checkOrders({ cursor: 'not-a-cursor' })).rejects.toBeInstanceOf(BadRequestException);
    expect(() => decodeOrderCheckCursor(Buffer.from('{"at":"nope","id":"x"}').toString('base64url'))).toThrow(
      BadRequestException,
    );
    expect(view.checkOrders).not.toHaveBeenCalled();
  });

  it('should project items with string money, omitted unknown facts, the trace and the issued document', async () => {
    view.checkOrders.mockResolvedValue(
      page({
        items: [
          {
            orderId: 'ol_order_1',
            orderNumber: '1043',
            buyer: 'Anna Kowalska',
            placedAt: new Date('2026-12-01T08:00:00.000Z'),
            facts: { country: 'PL', totalGross: 129.9, currency: 'PLN', buyerHasTaxId: false },
            trace: {
              decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'conn-epar', ruleId: 'rule-1' },
              tier: 'rule',
              restOfWorldSkipped: true,
              rules: [
                {
                  ruleId: 'rule-1',
                  scope: 'country',
                  inForce: true,
                  matched: true,
                  conditions: [{ index: 0, field: 'buyerHasTaxId', result: 'yes' }],
                },
              ],
            },
            issued: { number: 'PAR/1', kind: 'fiscal-receipt', connectionId: 'conn-epar' },
          },
        ],
        summary: {
          waiting: 4,
          issued: 1,
          outcomes: [{ decision: { kind: 'unresolved', reason: 'no-matching-rule' }, count: 4 }],
          outcomesCapped: false,
        },
      }),
    );

    const result = await controller.checkOrders({ tab: 'all' });

    expect(result.items[0]).toEqual({
      orderId: 'ol_order_1',
      orderNumber: '1043',
      buyer: 'Anna Kowalska',
      facts: {
        country: 'PL',
        sourceConnectionId: null,
        buyerHasTaxId: false,
        totalGross: '129.9',
        currency: 'PLN',
        paymentMethod: null,
        placedAt: '2026-12-01T08:00:00.000Z',
      },
      trace: expect.objectContaining({
        decision: expect.objectContaining({ kind: 'route', connectionId: 'conn-epar' }),
        tier: 'rule',
      }),
      issued: { number: 'PAR/1', kind: 'fiscal-receipt', connectionId: 'conn-epar' },
    });
    expect(result.items[0].facts).not.toHaveProperty('buyerWantsInvoice');
    expect(result.summary).toEqual({
      waiting: 4,
      issued: 1,
      outcomes: [{ decision: { kind: 'unresolved', reason: 'no-matching-rule' }, count: 4 }],
      outcomesCapped: false,
    });
    expect(result.since).toBe(SINCE.toISOString());
    expect(result.nextCursor).toBeNull();
  });

  it('should encode a cursor the decoder reads back, microseconds intact', () => {
    const cursor = { at: '2026-12-02T00:00:00.000789Z', id: 'ol_order_3' };

    expect(decodeOrderCheckCursor(encodeOrderCheckCursor(cursor))).toEqual(cursor);
  });

  it('should refuse a cursor whose instant is not the exact UTC form', () => {
    const raw = Buffer.from(JSON.stringify({ at: 'yesterday', id: 'ol_order_3' }), 'utf8').toString('base64url');

    expect(() => decodeOrderCheckCursor(raw)).toThrow(BadRequestException);
  });

  it('should refuse a connectionId that is not a UUID (400, never a database 500)', async () => {
    const bad = await validate(plainToInstance(SalesDocumentOrderCheckQueryDto, { connectionId: 'abc' }));
    const good = await validate(
      plainToInstance(SalesDocumentOrderCheckQueryDto, { connectionId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }),
    );

    expect(bad.map((error) => error.property)).toEqual(['connectionId']);
    expect(good).toEqual([]);
  });
});
