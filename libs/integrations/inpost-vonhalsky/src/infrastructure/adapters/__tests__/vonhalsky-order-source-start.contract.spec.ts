/**
 * InPost Von Halsky order source - order-sync-start contract
 *
 * Runs the shared kit against an in-memory order list that answers what this
 * adapter sends: `updatedAtGte`, one sort field, `limit` and `offset`. Orders
 * lie more than the feed's overlap before the clock, so a second read of the
 * feed is empty.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import {
  runOrderSourceStartContract,
  type OrderSourceStartSubject,
} from '@openlinker/core/orders/testing';

import { lockerOrder } from '../../../__tests__/vonhalsky-order.fixture';
import { ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { vonHalskyAdapterManifest } from '../../../vonhalsky-plugin';
import type { IVonHalskyHttpClient, VonHalskyQuery } from '../../http/vonhalsky-http-client.interface';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

interface StoredOrder {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function buildSubject(): OrderSourceStartSubject {
  let clock = Date.parse('2026-12-29T12:00:00.000Z');
  let orders: StoredOrder[] = [];
  let down = false;
  let sequence = 0;

  const add = (created: number, updated = created): string => {
    sequence += 1;
    const id = `VH-${sequence}`;
    orders.push({
      id,
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(updated).toISOString(),
    });
    return id;
  };

  const get = (_path: string, query: VonHalskyQuery = {}): Promise<unknown> => {
    if (down) {
      return Promise.reject(new Error('socket hang up'));
    }
    const sort = String(query.sort);
    const field = sort.replace('-', '') as 'createdAt' | 'updatedAt';
    const since = query.updatedAtGte === undefined ? '' : String(query.updatedAtGte);
    const matched = orders
      .filter((order) => order.updatedAt >= since)
      .sort((a, b) => a[field].localeCompare(b[field]) * (sort.startsWith('-') ? -1 : 1));
    const [limit, offset] = [Number(query.limit), Number(query.offset)];
    return Promise.resolve({
      data: matched.slice(offset, offset + limit).map((order) => lockerOrder({ ...order })),
      page: { limit, offset, total: matched.length },
    });
  };

  return {
    adapter: new VonHalskyOrderSourceAdapter(
      'connection-1',
      ORGANIZATION_ID,
      { get } as unknown as IVonHalskyHttpClient,
      () => new Date(clock),
    ),
    manifest: vonHalskyAdapterManifest,
    scenario: {
      emptyShop: () => {
        orders = [];
      },
      shopWithOrders: () => {
        orders = [];
        return Promise.resolve({ existingIds: [add(clock - 3 * DAY), add(clock - 2 * DAY)] });
      },
      placeNewerOrder: () => {
        clock += 2 * HOUR;
        return Promise.resolve(add(clock - HOUR));
      },
      breakTransport: () => {
        down = true;
      },
      fixTransport: () => {
        down = false;
      },
      dateBetween: () => {
        orders = [];
        const olderIds = [add(clock - 60 * DAY), add(clock - 59 * DAY)];
        const newerIds = [add(clock - 20 * DAY), add(clock - 19 * DAY)];
        const date = new Date(clock - 40 * DAY).toISOString().slice(0, 10);
        return Promise.resolve({ date, olderIds, newerIds });
      },
      windowOrders: () => {
        orders = [];
        const base = Date.parse('2026-11-01T10:00:00.000Z');
        // Placed outside the window on both sides, and changed inside it.
        add(base - 3 * DAY, base + DAY);
        add(base + 30 * DAY);
        const ids = [0, 1, 2, 3, 4].map((day) => add(base + day * DAY, base + 10 * DAY));
        return Promise.resolve({ from: '2026-11-01', to: '2026-11-05', ids });
      },
    },
  };
}

runOrderSourceStartContract(buildSubject, { subject: 'VonHalskyOrderSourceAdapter' });
