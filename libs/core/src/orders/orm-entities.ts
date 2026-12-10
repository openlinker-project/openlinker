/**
 * Orders — ORM Entities sub-barrel.
 *
 * Host-only seam. See `libs/core/src/products/orm-entities.ts` for the
 * full rationale and consumption rules (#594).
 *
 * Add new ORM entities here only when an external consumer needs them.
 *
 * @module libs/core/src/orders/orm-entities
 */
export { OrderRecordOrmEntity } from './infrastructure/persistence/entities/order-record.orm-entity';
// Consumer: apps/api/test/integration/orders/refund-record-crud.int-spec.ts (#2036).
export { RefundRecordOrmEntity } from './infrastructure/persistence/entities/refund-record.orm-entity';
// Consumer: apps/api/test/integration/order-changes-schema.int-spec.ts (#2333).
export { OrderChangeOrmEntity } from './infrastructure/persistence/entities/order-change.orm-entity';
// Consumer: apps/api/test/integration/orders/top-products-ranking.int-spec.ts (#1988) —
// direct fixture seeding of order_line_items alongside order_records.
export { OrderLineItemOrmEntity } from './infrastructure/persistence/entities/order-line-item.orm-entity';
// Consumer: apps/api/test/integration/orders/order-early-cancellation-signal.int-spec.ts (#2069) —
// asserts the signal row is written and consumed against the real table.
export { OrderCancellationSignalOrmEntity } from './infrastructure/persistence/entities/order-cancellation-signal.orm-entity';
export { OrderUnmatchedLineAcceptanceOrmEntity } from './infrastructure/persistence/entities/order-unmatched-line-acceptance.orm-entity';
// Consumer: apps/api/test/integration/sales-documents/sales-document-batch-run.int-spec.ts (#3583).
export {
  SalesDocumentBatchRunOrmEntity,
  SalesDocumentBatchRunItemOrmEntity,
} from './infrastructure/persistence/entities/sales-document-batch-run.orm-entity';
