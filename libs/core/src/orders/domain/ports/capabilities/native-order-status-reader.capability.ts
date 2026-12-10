/**
 * Native Order Status Reader Capability
 *
 * Optional sub-capability of `OrderSourcePort` (#4465): a source lists the
 * platform's OWN order statuses, keyed by the platform-native id, in the same
 * shape `DestinationOptionsReader.listOrderStatuses` returns. It exists because
 * `SourceOptionsReader.listOrderStatuses` answers in the neutral vocabulary an
 * incoming order is read in, so its values cannot be written back as a status
 * id. A connection that only sources orders has no destination adapter to ask,
 * yet the operator still picks a native status for the source-side writeback.
 *
 * Guard-only (advertised-without-dispatch): absent from `CoreCapabilityValues`
 * and every manifest, resolved by narrowing the dispatched `OrderSource` adapter.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 * @see {@link DestinationOptionsReader} for the destination-side list it mirrors
 */

import type { MappingOption } from '../../types/mapping-option.types';
import type { OrderSourcePort } from '../order-source.port';

export interface NativeOrderStatusReader {
  /** Every order status the platform defines; `value` is the platform-native id. */
  listNativeOrderStatuses(): Promise<MappingOption[]>;
}

export function isNativeOrderStatusReader(
  adapter: OrderSourcePort,
): adapter is OrderSourcePort & NativeOrderStatusReader {
  return typeof (adapter as Partial<NativeOrderStatusReader>).listNativeOrderStatuses === 'function';
}
