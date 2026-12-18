/**
 * Mirakl order source - order-sync-start contract (#4265)
 *
 * The adapter answers `headCursor()` (the "from now" start a new connection
 * gets by default) but has no `cursorForDate` or `listOrdersInWindow`. The
 * scenario is an in-memory OR11 that filters by the update window, read through
 * a clock the scenario moves forward when a newer order arrives.
 *
 * @module libs/integrations/mirakl/src/infrastructure/adapters/__tests__
 */
import { runOrderSourceStartContract } from '@openlinker/core/orders/testing';
import type { OrderSourceStartSubject } from '@openlinker/core/orders/testing';
import { buildMiraklAdapterManifest } from '../../../mirakl-plugin';
import { empikOperatorProfile } from '../../../operators/empik.profile';
import type { MiraklOrder } from '../../../domain/types/mirakl-order.types';
import type { IMiraklHttpClient } from '../../http/mirakl-http-client.interface';
import type { MiraklRequestOptions } from '../../http/mirakl-http-client.types';
import { MiraklOrderSourceAdapter } from '../mirakl-order-source.adapter';
import { buildMiraklOrder } from './mirakl-order.fixture';

const MINUTE = 60_000;

function buildSubject(): OrderSourceStartSubject {
  let clock = new Date('2026-11-23T12:00:00.000Z');
  let orders: MiraklOrder[] = [];
  let broken = false;

  const get = (_path: string, options?: MiraklRequestOptions): Promise<unknown> => {
    if (broken) {
      return Promise.reject(new Error('ECONNRESET'));
    }
    const query = options?.queryParams ?? {};
    const from = Date.parse(String(query.start_update_date ?? ''));
    const to = Date.parse(String(query.end_update_date ?? ''));
    const inWindow = orders.filter((order) => {
      const updated = Date.parse(order.last_updated_date ?? '');
      return (Number.isNaN(from) || updated >= from) && (Number.isNaN(to) || updated <= to);
    });
    const offset = Number(query.offset ?? 0);
    const max = Number(query.max ?? 100);
    return Promise.resolve({
      status: 200,
      data: { orders: inWindow.slice(offset, offset + max), total_count: inWindow.length },
    });
  };

  const orderAt = (orderId: string, msAgo: number): MiraklOrder =>
    buildMiraklOrder({
      order_id: orderId,
      last_updated_date: new Date(clock.getTime() - msAgo).toISOString(),
    });

  return {
    adapter: new MiraklOrderSourceAdapter(
      'conn-1',
      { get } as unknown as IMiraklHttpClient,
      'off',
      { now: () => clock }
    ),
    manifest: buildMiraklAdapterManifest(empikOperatorProfile),
    scenario: {
      emptyShop: (): void => {
        orders = [];
      },
      shopWithOrders: (): Promise<{ existingIds: string[] }> => {
        orders = [orderAt('old-1', 60 * MINUTE), orderAt('old-2', 90 * MINUTE)];
        return Promise.resolve({ existingIds: ['old-1', 'old-2'] });
      },
      placeNewerOrder: (): Promise<string> => {
        clock = new Date(clock.getTime() + 10 * MINUTE);
        orders.push(orderAt('new-1', 5 * MINUTE));
        return Promise.resolve('new-1');
      },
      breakTransport: (): void => {
        broken = true;
      },
      fixTransport: (): void => {
        broken = false;
      },
    },
  };
}

runOrderSourceStartContract(buildSubject, { subject: 'MiraklOrderSourceAdapter' });
