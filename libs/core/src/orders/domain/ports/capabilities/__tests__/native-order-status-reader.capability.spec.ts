/**
 * Native order status reader capability guard - unit tests (#4465)
 *
 * @module libs/core/src/orders/domain/ports/capabilities/__tests__
 */
import type { OrderSourcePort } from '../../order-source.port';
import {
  type NativeOrderStatusReader,
  isNativeOrderStatusReader,
} from '../native-order-status-reader.capability';

describe('isNativeOrderStatusReader', () => {
  const base: OrderSourcePort = { listOrderFeed: jest.fn(), getOrder: jest.fn() };

  it('should return true when the adapter implements listNativeOrderStatuses', () => {
    const withCap: OrderSourcePort & NativeOrderStatusReader = {
      ...base,
      listNativeOrderStatuses: jest.fn(),
    };
    expect(isNativeOrderStatusReader(withCap)).toBe(true);
  });

  it('should return false for an adapter with only the source-side option lists', () => {
    // The neutral `listOrderStatuses` must not satisfy the guard: its values are not native ids.
    const sourceOptionsOnly = { ...base, listOrderStatuses: jest.fn() } as OrderSourcePort;
    expect(isNativeOrderStatusReader(sourceOptionsOnly)).toBe(false);
  });
});
