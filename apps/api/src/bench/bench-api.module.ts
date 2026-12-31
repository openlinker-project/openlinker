/**
 * Bench API Module (#2416, `W3b-3`; widened by #2418, `W3b-5`)
 *
 * The HTTP surface for the pack bench: the work list, one parcel, and the paper
 * that belongs with it.
 *
 * The composition lives here rather than in `libs/core` because every one of
 * these reads joins `fulfillment` to a sibling context — `orders` for the
 * reference and buyer name, `products` for what a packer matches against the
 * shelf label, `invoicing` for the document, `shipping` for the label — and
 * `libs/core/src/fulfillment` is a registered zero-sibling-edge leaf that may
 * not read any of them (ADR-053). The `FulfillmentAuthorityApiModule` (#2353)
 * shape. **This adds no core cross-context edge and spends no allow-list
 * entry.**
 *
 * Named `BenchApiModule` for the reason `FulfillmentApiModule` states: an
 * unqualified `BenchModule` would collide with any future core-side name and is
 * a trap for the next reader.
 *
 * @module apps/api/src/bench
 */
import { Module } from '@nestjs/common';
import { FulfillmentModule as CoreFulfillmentModule } from '@openlinker/core/fulfillment';
import { InventoryModule } from '@openlinker/core/inventory';
import { UsersApiModule } from '../users/users.module';
import { InvoicingModule } from '@openlinker/core/invoicing';
import { MappingsModule as CoreMappingsModule } from '@openlinker/core/mappings';
import { OrdersModule } from '@openlinker/core/orders';
import { ProductsModule } from '@openlinker/core/products';
import { ShippingModule } from '@openlinker/core/shipping';
import { SalesSpacesModule } from '@openlinker/core/sales-spaces';
import { SyncModule } from '@openlinker/core/sync';

import { IntegrationsModule } from '../integrations/integrations.module';
// #3525 — the SAME dispatch-relay notifier the desktop worklist's manual
// close uses, shared rather than copied. Imported for its ONE export,
// `FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN`; `FulfillmentApiModule` never
// imports this module back, so no cycle.
import { FulfillmentApiModule } from '../fulfillment/fulfillment-api.module';
import { FulfillmentAuthorityApiModule } from '../fulfillment-authority/fulfillment-authority.module';
import { BENCH_DOCUMENTS_SERVICE_TOKEN } from './application/interfaces/bench-documents.service.interface';
import { BENCH_LABEL_SERVICE_TOKEN } from './application/interfaces/bench-label.service.interface';
import { BENCH_PARCEL_SERVICE_TOKEN } from './application/interfaces/bench-parcel.service.interface';
import { BENCH_PRESENCE_SERVICE_TOKEN } from './application/interfaces/bench-presence.service.interface';
import { BENCH_WORK_SERVICE_TOKEN } from './application/interfaces/bench-work.service.interface';
import { BENCH_SCAN_SERVICE_TOKEN } from './application/interfaces/bench-scan.service.interface';
import { BenchScanService } from './application/services/bench-scan.service';
import { BenchScanController } from './http/bench-scan.controller';
import { BenchDocumentsService } from './application/services/bench-documents.service';
import { BenchExecutorResolver } from './application/services/bench-executor.resolver';
import { BenchLabelService } from './application/services/bench-label.service';
import { BenchParcelService } from './application/services/bench-parcel.service';
import { BenchPresenceService } from './application/services/bench-presence.service';
import { BenchShortfallService } from './application/services/bench-shortfall.service';
import { BenchPackingSlipService } from './application/services/bench-packing-slip.service';
import { BenchOrderHoldOverlay } from './application/services/bench-order-hold.overlay';
import { BenchAccessService } from './application/services/bench-access.service';
import { BenchChannelResolver } from './application/services/bench-channel.resolver';
import { BenchPackingPolicyResolver } from './application/services/bench-packing-policy.resolver';
import { BenchRouteResolver } from './application/services/bench-route.resolver';
import { BenchWorkService } from './application/services/bench-work.service';
import { BenchDocumentsController } from './http/bench-documents.controller';
import { BenchLabelController } from './http/bench-label.controller';
import { ShipmentLabelController } from './shipment-door/shipment-label.controller';
import { BenchParcelController } from './http/bench-parcel.controller';
import { BenchWorkController } from './http/bench-work.controller';

@Module({
  imports: [
    CoreFulfillmentModule,
    OrdersModule,
    ProductsModule,
    InvoicingModule,
    ShippingModule,
    // #3654 - the per-work lock serialising a label replacement.
    SyncModule,
    SalesSpacesModule,
    IntegrationsModule,
    InventoryModule,
    // #3958 - FULFILLMENT_ROUTING_SERVICE_TOKEN, so the label card can say who
    // ships a box through the same resolution the label purchase uses.
    CoreMappingsModule,
    // #3424 - the presence heartbeat's one seam. Read-free: the bench calls
    // `recordBenchActivity` and nothing else here.
    UsersApiModule,
    FulfillmentApiModule,
    // Routing-off is read from the same sourcing resolution as the who-decides status.
    FulfillmentAuthorityApiModule,
  ],
  controllers: [BenchWorkController, BenchParcelController, BenchDocumentsController, BenchLabelController, ShipmentLabelController, BenchScanController],
  providers: [
    // Shared by all three surfaces — story D2's "assigned to OpenLinker's own
    // packing executor" half, resolved once rather than restated per service.
    BenchExecutorResolver,
    BenchRouteResolver,
    BenchChannelResolver,
    BenchAccessService,
    BenchOrderHoldOverlay,
    BenchPackingSlipService,
    BenchShortfallService,
    BenchPackingPolicyResolver,
    BenchWorkService,
    { provide: BENCH_WORK_SERVICE_TOKEN, useExisting: BenchWorkService },
    BenchParcelService,
    { provide: BENCH_PARCEL_SERVICE_TOKEN, useExisting: BenchParcelService },
    BenchDocumentsService,
    { provide: BENCH_DOCUMENTS_SERVICE_TOKEN, useExisting: BenchDocumentsService },
    BenchLabelService,
    { provide: BENCH_LABEL_SERVICE_TOKEN, useExisting: BenchLabelService },
    BenchScanService,
    { provide: BENCH_SCAN_SERVICE_TOKEN, useExisting: BenchScanService },
    BenchPresenceService,
    { provide: BENCH_PRESENCE_SERVICE_TOKEN, useExisting: BenchPresenceService },
  ],
})
export class BenchApiModule {}
