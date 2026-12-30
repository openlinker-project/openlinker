/**
 * Buyer Blocklist Controller Unit Tests (#3597)
 *
 * @module apps/api/src/customers/http
 */
import { HttpException } from '@nestjs/common';
import type { IBuyerBlocklistService } from '@openlinker/core/customers';
import {
  BuyerAccountUnknownError,
  BuyerBlocklistEntry,
  BuyerBlocklistEntryNotFoundError,
  DuplicateBuyerBlocklistEntryError,
  InvalidBuyerBlocklistValueError,
} from '@openlinker/core/customers';
import type { IOrderRecordService } from '@openlinker/core/orders';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { BuyerBlocklistController } from './buyer-blocklist.controller';

const USER = { id: 'u-1', username: 'anna' } as AuthenticatedUser;
const ENTRY = new BuyerBlocklistEntry(
  'e1', 'email', 'hash', 'jan@example.com', null, null, 'u-1', 'anna',
  new Date('2026-01-01T00:00:00.000Z')
);

/** The status and code a client gets; an error that is not HTTP comes back as it is. */
async function failure(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.then(
    () => new Error('expected a failure'),
    (reason: unknown) => reason
  );
  if (!(error instanceof HttpException)) return error;
  return { status: error.getStatus(), code: (error.getResponse() as { code?: string }).code };
}

describe('BuyerBlocklistController', () => {
  let blocklist: jest.Mocked<Pick<IBuyerBlocklistService, 'add' | 'remove' | 'findBuyerAccount'>>;
  let orders: { findInternalIdsByOrderNumber: jest.Mock; getOrderRecord: jest.Mock };
  let controller: BuyerBlocklistController;

  const seedOrders = (
    ...rows: { sourceConnectionId: string; customerId: string | null }[]
  ): void => {
    orders.findInternalIdsByOrderNumber.mockResolvedValue(rows.map((_, index) => `o${index}`));
    orders.getOrderRecord.mockImplementation((id: string) =>
      Promise.resolve(rows[Number(id.slice(1))] ?? null)
    );
  };

  beforeEach(() => {
    blocklist = {
      add: jest.fn().mockResolvedValue(ENTRY),
      remove: jest.fn().mockResolvedValue(undefined),
      findBuyerAccount: jest.fn().mockResolvedValue('104482913'),
    };
    orders = { findInternalIdsByOrderNumber: jest.fn(), getOrderRecord: jest.fn() };
    seedOrders();
    controller = new BuyerBlocklistController(
      blocklist as unknown as IBuyerBlocklistService,
      orders as unknown as IOrderRecordService
    );
  });

  describe('the buyer behind an order number', () => {
    const find = (orderNumber = ' 1001 '): Promise<unknown> =>
      controller.findBuyerAccount({ orderNumber });

    it('should return the account when several orders are of one buyer', async () => {
      const buyer = { sourceConnectionId: 'c1', customerId: 'cust-1' };
      seedOrders(buyer, buyer);

      await expect(find()).resolves.toEqual({ connectionId: 'c1', account: '104482913' });
      expect(orders.findInternalIdsByOrderNumber).toHaveBeenCalledWith('1001', expect.any(Number));
      expect(blocklist.findBuyerAccount).toHaveBeenCalledWith({
        connectionId: 'c1',
        internalCustomerId: 'cust-1',
      });
    });

    it('should answer 404 when no order has the number', async () => {
      expect(await failure(find())).toEqual({
        status: 404,
        code: 'BUYER_BLOCKLIST_ORDER_NOT_FOUND',
      });
    });

    it('should answer 409 when several shops have the number', async () => {
      seedOrders(
        { sourceConnectionId: 'c1', customerId: 'cust-1' },
        { sourceConnectionId: 'c2', customerId: 'cust-2' }
      );
      expect(await failure(find())).toEqual({
        status: 409,
        code: 'BUYER_BLOCKLIST_ORDER_AMBIGUOUS',
      });
    });

    it('should answer 422 when the order has no customer', async () => {
      seedOrders({ sourceConnectionId: 'c1', customerId: null });
      expect(await failure(find())).toEqual({
        status: 422,
        code: 'BUYER_BLOCKLIST_ACCOUNT_UNKNOWN',
      });
      expect(blocklist.findBuyerAccount).not.toHaveBeenCalled();
    });
  });

  describe('add', () => {
    it('should turn the order number of a buyer account into that buyer', async () => {
      seedOrders({ sourceConnectionId: 'c1', customerId: 'cust-1' });

      await controller.add({ type: 'buyer-account', value: '1001', reason: 'Unpaid' }, USER);

      expect(blocklist.add).toHaveBeenCalledWith(
        { type: 'buyer-account', connectionId: 'c1', internalCustomerId: 'cust-1' },
        'Unpaid',
        { userId: 'u-1', username: 'anna' }
      );
    });

    it('should pass a typed value and an address through', async () => {
      const address = { address1: 'Polna 4', postcode: '00-625', countryIso2: 'PL' };
      await controller.add({ type: 'phone', value: '600100222' }, USER);
      await controller.add({ type: 'address', address }, USER);

      expect(blocklist.add.mock.calls.map(([input]) => input)).toEqual([
        { type: 'phone', value: '600100222' },
        { type: 'address', address },
      ]);
      expect(orders.findInternalIdsByOrderNumber).not.toHaveBeenCalled();
    });

    it.each([
      [new DuplicateBuyerBlocklistEntryError(null), 409, 'BUYER_BLOCKLIST_ENTRY_DUPLICATE'],
      [new InvalidBuyerBlocklistValueError('phone'), 422, 'BUYER_BLOCKLIST_VALUE_INVALID'],
      [new BuyerAccountUnknownError('c1'), 422, 'BUYER_BLOCKLIST_ACCOUNT_UNKNOWN'],
    ])('should map %p to %i %s', async (error, status, code) => {
      blocklist.add.mockRejectedValue(error);
      expect(await failure(controller.add({ type: 'phone', value: '1' }, USER))).toEqual({
        status,
        code,
      });
    });

    it('should pass an unknown error through', async () => {
      const error = new Error('db down');
      blocklist.add.mockRejectedValue(error);
      expect(await failure(controller.add({ type: 'phone', value: '1' }, USER))).toBe(error);
    });
  });

  it('should answer 404 when the entry to remove does not exist', async () => {
    blocklist.remove.mockRejectedValue(new BuyerBlocklistEntryNotFoundError('e1'));
    expect(await failure(controller.remove('e1'))).toEqual({
      status: 404,
      code: 'BUYER_BLOCKLIST_ENTRY_NOT_FOUND',
    });
  });
});
