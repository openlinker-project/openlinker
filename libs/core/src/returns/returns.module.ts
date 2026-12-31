/**
 * Returns Module (#2327, ADR-060)
 *
 * Registers the two ORM entities, the repository behind its port token, the
 * #2328 application service behind `RETURNS_SERVICE_TOKEN`, and — since #2330 —
 * the two ingestion services: `ReturnIngestionService` (pass 1, discovery +
 * fan-out) and `ReturnStatusSyncService` (pass 2, the bounded lifecycle
 * re-read).
 *
 * `RETURN_REPOSITORY_TOKEN` stays exported for the host graph, but a SIBLING
 * CONTEXT must reach this aggregate through `IReturnsService`, never the
 * repository port (`docs/architecture-overview.md § Cross-context dependencies
 * in core`). That rule has teeth here: `orders` must never import `returns`
 * back, because a return-shaped read on an orders service would close a CJS
 * module-load cycle. The edge runs one way.
 *
 * ## The context now has TWO outbound edges, not one
 *
 * `returns -> orders` remains type-only, for the `RefundReason` vocabulary off
 * the `@openlinker/core/orders/types` cycle-breaker sub-barrel — which carries
 * no `OrdersModule`, so it creates no module-graph edge in either direction.
 *
 * `returns -> identifier-mapping` is NEW with #2328 and is a real module-graph
 * edge: `ReturnsService` resolves a source-native order id to an OL internal one
 * through `IIdentifierMappingService`, so `IdentifierMappingModule` is imported
 * here. Acyclic — `IdentifierMappingModule` is the tree's infrastructure spine
 * and depends on no domain context, least of all this one.
 *
 * #2330 adds two more, both to reach the source: `returns -> integrations` (a
 * real module-graph edge — both ingestion services resolve the connection's
 * `OrderSource` adapter through `IIntegrationsService`) and `returns -> sync`
 * (likewise — the cursor seam, the job queue and the lock). Both are acyclic:
 * neither `IntegrationsModule` nor `SyncModule` imports this one.
 *
 * `returns -> orders` was type-only before #2330 and is now a real VALUE edge as
 * well, because the ingestion services import the `isReturnSourceReader` guard.
 * It creates NO module-graph edge in either direction — the guard is a plain
 * function with no DI — so `OrdersModule` is deliberately absent from `imports`
 * below, and adding it "for symmetry" would manufacture the very cycle the
 * one-way rule exists to prevent. Runtime-acyclic for the same reason it always
 * was: `orders`' only reference back to this context is an `import type`, which
 * erases at build time.
 *
 * #2333 makes the `returns -> orders` edge a real MODULE-GRAPH edge for the first
 * time, via `OrderChangesModule` — deliberately that leaf and not `OrdersModule`
 * (see the `imports` comment below). The direction is unchanged: `orders` still
 * never imports `returns` at the module graph, and its only reference back is an
 * `import type` that erases at build time.
 *
 * `returns` is therefore still NOT registered as a zero-sibling-edge leaf in
 * `libs/core/src/__tests__/barrel-purity.spec.ts`: it now has five real outbound
 * edges rather than one, so the property that table asserts is further from
 * true, not closer.
 *
 * #2374 adds the fifth, `returns -> invoicing` (`InvoiceServiceToken` for the
 * credit-note correction proposal's read of the issued-line snapshot). Acyclic
 * like the rest: `InvoicingModule` imports IntegrationsModule /
 * IdentifierMappingModule / SyncModule / SalesDocumentsModule, and none of them
 * reaches this context. The edge is READ-ONLY — nothing on that path issues a
 * document, which `__tests__/proposal-never-issues.spec.ts` asserts by grep.
 *
 * @module libs/core/src/returns
 */
import { SalesSpacesModule } from '@openlinker/core/sales-spaces';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { InventoryModule } from '@openlinker/core/inventory';
import { InvoicingModule } from '@openlinker/core/invoicing';
import { OrderChangesModule } from '@openlinker/core/orders';
import { ProductsModule } from '@openlinker/core/products';
import { SyncModule } from '@openlinker/core/sync';
import { ReturnIngestionService } from './application/services/return-ingestion.service';
import { ReturnReattributionService } from './application/services/return-reattribution.service';
import { ReturnStatusSyncService } from './application/services/return-status-sync.service';
import { ReturnAuthorizeService } from './application/services/return-authorize.service';
import { ReturnCorrectionProposalService } from './application/services/return-correction-proposal.service';
import { ReturnDeclineService } from './application/services/return-decline.service';
import { ReturnCustodyService } from './application/services/return-custody.service';
import { ReturnGiftDecisionService } from './application/services/return-gift-decision.service';
import { ReturnPhotoService } from './application/services/return-photo.service';
import { ReturnLinePhotoOrmEntity } from './infrastructure/persistence/entities/return-line-photo.orm-entity';
import { ReturnPhotoRepository } from './infrastructure/persistence/repositories/return-photo.repository';
import { ReturnRefundPaymentService } from './application/services/return-refund-payment.service';
import { ReturnRefundService } from './application/services/return-refund.service';
import { ReturnComplaintService } from './application/services/return-complaint.service';
import { ReturnExchangeService } from './application/services/return-exchange.service';
import { ReturnsService } from './application/services/returns.service';
import { ReturnOrmEntity } from './infrastructure/persistence/entities/return.orm-entity';
import { ReturnLineOrmEntity } from './infrastructure/persistence/entities/return-line.orm-entity';
import { ReturnLineEventOrmEntity } from './infrastructure/persistence/entities/return-line-event.orm-entity';
import { ReturnGiftDecisionOrmEntity } from './infrastructure/persistence/entities/return-gift-decision.orm-entity';
import { ReturnGiftDecisionRepository } from './infrastructure/persistence/repositories/return-gift-decision.repository';
import { ReturnRepository } from './infrastructure/persistence/repositories/return.repository';
import {
  RETURN_AUTHORIZE_SERVICE_TOKEN,
  RETURN_CORRECTION_PROPOSAL_SERVICE_TOKEN,
  RETURN_CUSTODY_SERVICE_TOKEN,
  RETURN_DECLINE_SERVICE_TOKEN,
  RETURN_REFUND_PAYMENT_SERVICE_TOKEN,
  RETURN_REFUND_SERVICE_TOKEN,
  RETURN_COMPLAINT_SERVICE_TOKEN,
  RETURN_EXCHANGE_SERVICE_TOKEN,
  RETURN_INGESTION_SERVICE_TOKEN,
  RETURN_REATTRIBUTION_SERVICE_TOKEN,
  RETURN_REPOSITORY_TOKEN,
  RETURN_STATUS_SYNC_SERVICE_TOKEN,
  RETURNS_SERVICE_TOKEN,
  RETURN_GIFT_DECISION_REPOSITORY_TOKEN,
  RETURN_GIFT_DECISION_SERVICE_TOKEN,
  RETURN_PHOTO_REPOSITORY_TOKEN,
  RETURN_PHOTO_SERVICE_TOKEN,
} from './returns.tokens';

import { AutomationModule } from '@openlinker/core/automation';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ReturnOrmEntity,
      ReturnLineOrmEntity,
      ReturnLineEventOrmEntity,
      ReturnGiftDecisionOrmEntity,
      ReturnLinePhotoOrmEntity,
    ]),
    SalesSpacesModule, // connections of another sales space are out of reach (ADR-093)
    // #2328 order attribution: `IIdentifierMappingService.getInternalId`.
    // Acyclic — IdentifierMappingModule does not import ReturnsModule.
    IdentifierMappingModule,
    // #2330 ingestion: resolves the connection's `OrderSource` adapter and
    // narrows it to a `ReturnSourceReader`. Acyclic.
    IntegrationsModule,
    // #2330 ingestion: cursor seam, job queue and per-connection lock. Acyclic.
    SyncModule,
    // #2333 `return.decline`: the ADR-044 proposal record. Note this is
    // `OrderChangesModule`, a LEAF module inside the orders context — NOT
    // `OrdersModule`, which imports seven siblings this context has no business
    // knowing and whose graph would make a future `orders -> returns` edge a
    // real cycle rather than a documented rule. Acyclic: `OrderChangesModule`
    // imports nothing but its own `TypeOrmModule.forFeature`.
    OrderChangesModule,
    // #2370 restock: a return line carries no product id — `resolvedOrderLineId`
    // is a by-value reference INTO the order snapshot's jsonb, and since #3171
    // it is written only at ingestion and stays `null` for an orphan or a line
    // the resolver could not settle — so the sku is resolved to a variant
    // through `IProductsService`. Acyclic — `ProductsModule` does not import
    // this one.
    ProductsModule,
    // #2374 the credit-note correction proposal: reads the invoice projection
    // (`IInvoiceService.getLatestIssuedInvoiceForOrder` + its #1297 line
    // snapshot). The FIFTH outbound edge, and acyclic — `InvoicingModule`
    // imports only IntegrationsModule / IdentifierMappingModule / SyncModule /
    // SalesDocumentsModule, none of which reaches this one. Read-only: nothing
    // on this path issues a document.
    InvoicingModule,
    // #3554: `AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN`, so a receipt fires T6
    // `return.received`. Acyclic - `AutomationModule` imports no sibling module.
    AutomationModule,
    // #3486 restock per owning master: with more than one InventoryMaster
    // connection, the owner of a line's stock is read from position provenance
    // through `IInventoryQueryService.resolveStockOwner`. The SIXTH outbound
    // edge, and acyclic — `InventoryModule` imports Products / Integrations /
    // IdentifierMapping / Sync / Events, none of which reaches this one.
    InventoryModule,
  ],
  providers: [
    // #3943 gift decisions: one table, one service, no module edge.
    ReturnGiftDecisionRepository,
    {
      provide: RETURN_GIFT_DECISION_REPOSITORY_TOKEN,
      useExisting: ReturnGiftDecisionRepository,
    },
    ReturnGiftDecisionService,
    { provide: RETURN_GIFT_DECISION_SERVICE_TOKEN, useExisting: ReturnGiftDecisionService },
    ReturnPhotoRepository,
    { provide: RETURN_PHOTO_REPOSITORY_TOKEN, useExisting: ReturnPhotoRepository },
    ReturnPhotoService,
    { provide: RETURN_PHOTO_SERVICE_TOKEN, useExisting: ReturnPhotoService },
    ReturnRepository,
    { provide: RETURN_REPOSITORY_TOKEN, useExisting: ReturnRepository },
    ReturnsService,
    { provide: RETURNS_SERVICE_TOKEN, useExisting: ReturnsService },
    ReturnIngestionService,
    { provide: RETURN_INGESTION_SERVICE_TOKEN, useExisting: ReturnIngestionService },
    ReturnStatusSyncService,
    { provide: RETURN_STATUS_SYNC_SERVICE_TOKEN, useExisting: ReturnStatusSyncService },
    ReturnDeclineService,
    { provide: RETURN_DECLINE_SERVICE_TOKEN, useExisting: ReturnDeclineService },
    // #2332 the orphan re-attribution reconcile. Adds NO module edge: it reaches only
    // the repository and `IIdentifierMappingService`, both already imported above.
    ReturnReattributionService,
    { provide: RETURN_REATTRIBUTION_SERVICE_TOKEN, useExisting: ReturnReattributionService },
    // #2370 the custody writes. Adds ONE module edge (`ProductsModule`, above);
    // `IntegrationsModule` and `SyncModule` were already imported.
    ReturnCustodyService,
    { provide: RETURN_CUSTODY_SERVICE_TOKEN, useExisting: ReturnCustodyService },
    // #2371 the refund trigger. Adds NO module edge: it reaches only the
    // repository, `IReturnsService`, `IIntegrationsService` and `SyncLockPort`,
    // all already imported above. It does NOT write the linked `RefundRecord` —
    // it REPORTS the intent for #2376's controller to write (the #2100
    // report-don't-persist seam), which is exactly what keeps `OrdersModule` out
    // of this graph and the `returns -> orders` edge one-way.
    ReturnRefundService,
    { provide: RETURN_REFUND_SERVICE_TOKEN, useExisting: ReturnRefundService },
    ReturnRefundPaymentService,
    { provide: RETURN_REFUND_PAYMENT_SERVICE_TOKEN, useExisting: ReturnRefundPaymentService },
    ReturnComplaintService,
    { provide: RETURN_COMPLAINT_SERVICE_TOKEN, useExisting: ReturnComplaintService },
    // #4624 E5 the exchange. Adds NO module edge: products, integrations and the
    // retry classifiers are already imported; the order read is passed by the caller.
    ReturnExchangeService,
    { provide: RETURN_EXCHANGE_SERVICE_TOKEN, useExisting: ReturnExchangeService },
    // #2372 the authorize WRITE. Adds NO module edge: it reaches only the
    // repository, `IReturnsService` and `IOrderChangeService`, all already imported
    // above — and it resolves no adapter at all, because an operator-authored
    // return has no source to ask.
    ReturnAuthorizeService,
    { provide: RETURN_AUTHORIZE_SERVICE_TOKEN, useExisting: ReturnAuthorizeService },
    // #2374 the credit-note correction PROPOSAL. Adds ONE module edge
    // (`InvoicingModule`, above). It issues nothing: it reads the invoice
    // projection, classifies, and records through `IOrderChangeService` — no
    // adapter is resolved and `issueCorrection` is never referenced.
    ReturnCorrectionProposalService,
    {
      provide: RETURN_CORRECTION_PROPOSAL_SERVICE_TOKEN,
      useExisting: ReturnCorrectionProposalService,
    },
  ],
  exports: [
    RETURN_GIFT_DECISION_SERVICE_TOKEN,
    RETURN_PHOTO_SERVICE_TOKEN,
    RETURN_REPOSITORY_TOKEN,
    RETURNS_SERVICE_TOKEN,
    RETURN_INGESTION_SERVICE_TOKEN,
    RETURN_STATUS_SYNC_SERVICE_TOKEN,
    RETURN_DECLINE_SERVICE_TOKEN,
    RETURN_REATTRIBUTION_SERVICE_TOKEN,
    RETURN_CUSTODY_SERVICE_TOKEN,
    RETURN_COMPLAINT_SERVICE_TOKEN,
    RETURN_EXCHANGE_SERVICE_TOKEN,
    RETURN_REFUND_SERVICE_TOKEN,
    RETURN_REFUND_PAYMENT_SERVICE_TOKEN,
    RETURN_AUTHORIZE_SERVICE_TOKEN,
    RETURN_CORRECTION_PROPOSAL_SERVICE_TOKEN,
  ],
})
export class ReturnsModule {}
