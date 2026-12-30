/**
 * Auto-Issue Trigger Service — cross-capability sales-document gate
 * (ADR-026 §3 — core policy composer, OL #1120; ADR-041 decisions 3a/3b/4/7 —
 * cross-capability gate, #2156; decision 11's persisted block reason, #2100)
 *
 * Core-resident policy that turns a qualifying order transition (paid /
 * shipped) into AT MOST ONE sales-document issuance job — invoice **or**
 * fiscal receipt, never both (ADR-041 decision 3a). It:
 *  1. Lists ACTIVE connections (D8) via `ConnectionPort` that have EITHER the
 *     `Invoicing` OR the `Fiscalization` capability enabled (#2156 — before
 *     this, only `Invoicing` was listed, which structurally could never
 *     produce a fiscal-receipt candidate).
 *  2. Reduces each to a `SalesDocumentRoutingCandidate` via
 *     `readSalesDocumentRouting(connection.config)` (which `documentKind` this
 *     connection issues, and whether it is the operator-set primary), then
 *     resolves EXACTLY ONE `(documentKind, connectionId)` pair — since #2173,
 *     via a TWO-STEP precedence rather than a single resolver call:
 *       a. Build a `SalesDocumentOrderFacts` projection from the order
 *          (`toSalesDocumentOrderFacts`, delivery-country + gross total; buyer
 *          tax-id status stays `undefined` — no field for it exists on `Order`
 *          yet, ADR-041 decision 5). When the order carries no delivery
 *          country at all, skip straight to (c).
 *       b. Call the country-agnostic rule engine
 *          (`ISalesDocumentRulesService.resolveRouting`, #2170) with those
 *          facts. Any decision OTHER than `unresolved`/
 *          `'no-configuration-for-country'` is used AS-IS (including a
 *          `route`, an `aggregate`, or a different `unresolved` reason such as
 *          `'net-priced-order'` — surfaced via the SAME
 *          `SalesDocumentBlockOutcome` reporting seam below, never silently
 *          dropped).
 *       c. When the engine reports `'no-configuration-for-country'` (it
 *          already tried the `'*'` Rest of world default) - or when no order
 *          facts could be built at all - the order is HELD. Before #4488 this
 *          step fell back to the `config.invoicing.isPrimary` connection; that
 *          key is no longer read (the migration that retired it turned each
 *          install's primary into a `'*'` default).
 *     (That selection logic is INSIDE `chooseSalesDocumentDecision`; this
 *     service only calls it and feeds the decision into the dispatch pipeline
 *     below.)
 *  3. Validates the resolved connection actually supports the resolved
 *     `documentKind` before dispatch (decision 7). First structurally: the
 *     connection must be among the active candidates from (1) and carry the
 *     capability the kind needs. A rule's connection is a persisted value that
 *     can point at a connection since disabled, removed or stripped of that
 *     capability, and that is reported as `'routed-connection-unavailable'`.
 *     Then, for `'invoice'`, by asking
 *     the resolved `InvoicingPort` adapter's `getSupportedDocumentTypes()` —
 *     the resolver's own structural check (capability enabled) already ran,
 *     this is the DEEPER, adapter-level check. `'fiscal-receipt'` has no
 *     adapter-level discovery method yet (`FiscalizationPort` carries no
 *     `getSupportedDocumentTypes()` equivalent), so the structural check is
 *     the whole story for that kind today — documented, not silently skipped.
 *  4. Reads the winning connection's trigger model FOR THE RESOLVED KIND
 *     (#3582, `resolveTriggerModelForKind`): `config.salesDocument.triggerModels[kind]`,
 *     falling back to the legacy kind-agnostic `config.invoicing.triggerModel`,
 *     then `manual`. One connection can therefore batch invoices and register
 *     receipts at once, while an install that never set a kind-scoped value
 *     resolves the same model for both kinds, exactly as before the split.
 *  5. Evaluates the transition against that trigger model (level-evaluated,
 *     D3, via `evaluateGate` — separating "not yet" from "not without a
 *     human", #2100): `auto-on-paid` / `auto-on-shipped` `proceed` when their
 *     condition holds and `waiting` otherwise (D6 + one-time viability log,
 *     F7); `manual` is `blocked`; `batched` (#3583) waits until paid and is
 *     then reported as a `trigger-model-batched` block naming its connection
 *     and kind - the order's place in that connection's batch queue - except
 *     inside that connection's own run (`options.batchRun`), where it proceeds
 *     through the same enqueue as `auto-on-paid`.
 *  6. Composes the job payload from the clean in-hand `Order` and enqueues
 *     the matching job type with a deterministic key: `invoicing.issue` /
 *     `invoice:{connId}:{orderId}` for `'invoice'` (unchanged from before
 *     #2156), `fiscalization.register` / `fiscal:{connId}:{orderId}` for
 *     `'fiscal-receipt'` (#2156 — the SAME key format the fiscalization HTTP
 *     controller already uses for the identical semantic: one connection
 *     registering one order is one sale).
 *
 * Every exit REPORTS a `SalesDocumentBlockOutcome` to the caller (#2100, ADR-041
 * §54/§105: a block is never log-only), alongside — never instead of — its
 * existing log line. Reporting rather than persisting is what keeps the F3
 * one-way edge below intact: the caller already lives in the orders context and
 * owns the write.
 *
 *  - `blocked`       — unresolved routing, unsupported document kind, `manual`,
 *    `batched`. Reported only after `reportBlock` confirms the order does not
 *    already carry a document, because reasons derived from CONFIGURATION stay
 *    true after issuance and would otherwise be re-blocked onto an order the
 *    operator already invoiced/registered by hand.
 *  - `none`          — job enqueued; or the `auto-on-*` condition is simply not
 *    met yet (level-evaluated, D3 — an unpaid order is waiting, not blocked); or
 *    no sales-document candidate exists at all; or a document already exists.
 *  - `indeterminate` - a compose/enqueue error, an unreadable projection or
 *    rule set, or the unimplemented aggregate / self-routing branches. A routed
 *    connection that cannot issue is NOT one of these: it is a persisted
 *    `'routed-connection-unavailable'` block. The caller leaves
 *    the persisted reason ALONE: clearing on a deterministic error would erase a
 *    true reason and put nothing in its place, which is the silent decline §54
 *    forbids.
 *
 * The selected connection's work is isolated in a try/catch; the catch logs a
 * PII-SAFE envelope only (F9 + D11): `error.name`, connectionId, `order.id`,
 * `sourceEventId` (when present) — never the raw error / message / payload.
 * `error.message` is added ONLY for the allow-listed deterministic, PII-clean
 * errors (`InvalidBuyerProfileError`, `UnsupportedPriceTreatmentError`,
 * `InvalidFiscalLineError`, `UnsupportedFiscalPriceTreatmentError`).
 *
 * ONE-WAY EDGE (F3): depends on `CONNECTION_PORT_TOKEN` (identifier-mapping),
 * `SYNC_JOBS_SERVICE_TOKEN` (sync), `INVOICE_SERVICE_TOKEN` (SAME context —
 * InvoicingModule provides both, so no module cycle; used only for the
 * idempotent-block-suppression read in `reportBlock`), since #2156,
 * `INTEGRATIONS_SERVICE_TOKEN` (for the `getSupportedDocumentTypes()` deeper
 * check — an `integrations`-context dependency, likewise unrelated to the F3
 * property, which is specifically about `orders`), and since #2173,
 * `SALES_DOCUMENT_RULES_SERVICE_TOKEN` (`sales-documents` — a dependency-free
 * leaf concern with zero outbound core-context edges of its own, per
 * `docs/architecture-overview.md`), and since review finding 6, a plain
 * `ModuleRef` used to lazily resolve `IFiscalRegistrationService` in
 * `reportBlock` — the SAME lazy-require pattern `InvoiceService` uses, for
 * the SAME reason (a constructor-typed dependency would require
 * `FiscalizationModule`, which imports `InvoicingModule`, not the other way
 * around). It injects NO `OrdersModule` token, which is what the invariant is
 * about and what
 * `invoicing-auto-issue-boot.int-spec.ts` asserts.
 *
 * @module libs/core/src/invoicing/application/services
 * @implements {IAutoIssueTriggerService}
 */
import {
  SALES_SPACE_SCOPE_SERVICE_TOKEN,
  ISalesSpaceScopeService,
  type SalesSpaceScope,
} from '@openlinker/core/sales-spaces';
import { withAccountIssuers } from '../../domain/account-issuers';
import { keepDocumentWithinSalesSpace } from '../../domain/keep-document-within-sales-space';
import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  ConnectionNotFoundException,
  ConnectionPort,
  CONNECTION_PORT_TOKEN,
} from '@openlinker/core/identifier-mapping';
import type { Connection, ConnectionStatus } from '@openlinker/core/identifier-mapping';
import {
  ISyncJobsService,
  SYNC_JOBS_SERVICE_TOKEN,
} from '@openlinker/core/sync';
import { InvalidInvoiceLineError } from '../mappers/errors/invalid-invoice-line.error';
// Same-context relative reach into `fiscalization`'s mapper error is not
// available (cross-context), so the fiscal arm narrows by NAME rather than by
// `instanceof` - see `isFiscalLineError` below.
import { IInvoiceService } from './invoice.service.interface';
import { INVOICE_SERVICE_TOKEN } from '../../invoicing.tokens';
import type {
  IOrderHoldService,
  ORDER_HOLD_SERVICE_TOKEN as OrderHoldServiceTokenType,
  Order,
} from '@openlinker/core/orders';
// `@openlinker/core/orders/types` sub-barrel: exports dependency-free constants
// without pulling in `OrdersModule`. Using the main barrel would close a CJS
// cycle (OrdersModule imports InvoicingModule which provides this service).
import { PAYMENT_STATUS, decodeBuyerTaxIdColumn } from '@openlinker/core/orders/types';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import {
  ISalesDocumentRulesService,
  ISalesDocumentSettingsService,
  SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
  DEFAULT_GIFT_LINE_FORM,
  REQUIRED_CAPABILITY_BY_CORE_KIND,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  chooseSalesDocumentDecision,
  isCoreSalesDocumentKind,
  expandSalesDocumentRoutingCandidates,
  readSalesDocumentRouting,
} from '@openlinker/core/sales-documents';
import type {
  SalesDocumentBlock,
  SalesDocumentBlockOutcome,
  SalesDocumentDecision,
  SalesDocumentEnqueued,
  SalesDocumentGateBlockReason,
  SalesDocumentKind,
  SalesDocumentRoutingCandidate,
  SalesDocumentUnresolvedReason,
  RoutedConnectionState,
  SalesDocumentBlockParams,
  SalesDocumentPoolKind,
} from '@openlinker/core/sales-documents';
import {
  SalesDocumentUncountedUnresolvedReasonValues,
  isTaxRateEnforced,
  readDeliveryOnDocuments,
  readGiftDocumentSettings,
  BundleSplitUnknownError,
  type BundleDocumentPresentation,
  readZeroValueLineSupport,
  resolveDeliveryLine,
  shippingSplitInputs,
} from '@openlinker/core/sales-documents';
import type { GiftDocumentSettings, ResolvedDeliveryLine } from '@openlinker/core/sales-documents';
import { Logger } from '@openlinker/shared/logging';
import {
  describeMissingTaxRate,
  missingTaxRateParams,
  findOrderTaxRateGap,
} from '../../domain/types/order-tax-rate-gate.types';
// Type-only NAMED import (never a wildcard — see
// docs/architecture-overview.md#cross-context-dependencies-in-core) of just
// the one function used in the lazy require below. Erases at compile time,
// never emits a runtime require(), so it cannot reintroduce the CommonJS
// cycle that require breaks.
import type {
  toRegisterTransactionCommand as ToRegisterTransactionCommandType,
  toFiscalizationRegisterPayload as ToFiscalizationRegisterPayloadType,
  fiscalRegistrationIdempotencyKey as FiscalRegistrationIdempotencyKeyType,
} from '@openlinker/core/fiscalization';
// Same lazy-require reason as `toRegisterTransactionCommand` above and as
// `InvoiceService.resolveFiscalRegistrationService` — see either doc comment.
import type {
  FISCAL_REGISTRATION_SERVICE_TOKEN as FiscalRegistrationServiceTokenType,
  IFiscalRegistrationService,
} from '@openlinker/core/fiscalization';

import type { IAutoIssueTriggerService } from './auto-issue-trigger.service.interface';
import type { InvoicingPort } from '../../domain/ports/invoicing.port';
import type {
  AutoIssueOptions,
  InvoiceTriggerModel,
  TriggerGateOutcome,
} from '../../domain/types/invoice-trigger.types';
import {
  BLOCK_REASON_BY_TRIGGER_MODEL,
  isInBatchRun,
  resolveTriggerModelForKind,
} from '../../domain/types/invoice-trigger.types';
import { normalizeShippingLineName } from '../../domain/types/shipping-line-label.types';
import { invoiceIdempotencyKey } from '../../domain/types/invoice-idempotency-key.types';
import { toIssueInvoiceCommand } from '../mappers/order-to-issue-invoice-command.mapper';
import { toSalesDocumentOrderFacts } from '../mappers/order-to-sales-document-order-facts.mapper';
import type {
  InvoicingIssuePayloadV1,
  FiscalizationRegisterPayloadV1,
} from '@openlinker/core/sync';

/**
 * Retry budget for issuance jobs (F1/F8/D9). Mirrors `RUNNER_RETRY_BUDGET = 3`:
 * the smallest budget that honors the retry AC (>=2 so a bridge-unreachable
 * blip genuinely retries) while keeping the D7 double-issue window deliberately
 * small (each transport-in-doubt retry re-crosses the provider boundary against
 * the `issued`-only gate).
 */
export const AUTO_ISSUE_RETRY_BUDGET = 3;

/** Capability names a connection must enable to be a routing candidate at all. */
const INVOICING_CAPABILITY = 'Invoicing';
const FISCALIZATION_CAPABILITY = 'Fiscalization';

/**
 * Operator-facing state of a connection that is not `active`, phrased to
 * follow "which" in the `'routed-connection-unavailable'` detail. Keyed on
 * the full status union so a new status is a compile error here, not an
 * unexplained raw value on an operator screen.
 */
const CONNECTION_STATE_PHRASE: Readonly<Record<Exclude<ConnectionStatus, 'active'>, string>> = {
  disabled: 'is disabled',
  error: 'is in an error state',
  needs_reauth: 'needs to be signed in again',
  archived: 'is archived',
};

/** The same states as codes for `SalesDocumentBlockParams.connectionState` (#3866). */
const CONNECTION_STATE_CODE: Readonly<Record<Exclude<ConnectionStatus, 'active'>, RoutedConnectionState>> = {
  disabled: 'disabled',
  error: 'error',
  needs_reauth: 'needs-reauth',
  archived: 'archived',
};

/** Why the routed connection cannot issue: a code for the frontend and the English phrase for `detail`. */
interface RoutedConnectionStateDescription {
  readonly code: RoutedConnectionState;
  readonly phrase: string;
  readonly missingCapabilities?: readonly string[];
}

/**
 * The capability `documentKind` needs that `connection` does not have
 * enabled, or `null` when nothing is missing. Reads the same map the fallback
 * resolver and the rule save-time guard read, so the three cannot disagree
 * about which capability a kind needs. An open-world kind needs one of the
 * two sales-document capabilities, which is all `connections` was filtered on.
 */
function missingRequiredCapability(
  connection: Connection,
  documentKind: SalesDocumentKind | null,
): readonly string[] | null {
  if (documentKind !== null && isCoreSalesDocumentKind(documentKind)) {
    const required = REQUIRED_CAPABILITY_BY_CORE_KIND[documentKind];
    return connection.enabledCapabilities.includes(required) ? null : [required];
  }
  const canIssueAny =
    connection.enabledCapabilities.includes(INVOICING_CAPABILITY) ||
    connection.enabledCapabilities.includes(FISCALIZATION_CAPABILITY);
  // Either one would do, so both are named; the detail joins them with "or".
  return canIssueAny ? null : [INVOICING_CAPABILITY, FISCALIZATION_CAPABILITY];
}

/** The document a routing decision names, as a noun for the block detail. */
function describeDocumentNoun(documentKind: SalesDocumentKind | null): string {
  if (documentKind === 'invoice') return 'invoice';
  if (documentKind === 'fiscal-receipt') return 'receipt';
  if (documentKind === null) return 'document';
  return `'${documentKind}' document`;
}

/**
 * Error names whose `message` is deterministic and PII-clean (each cites only
 * `order.id` / `connectionId`), so they MAY be added to the per-connection log
 * envelope. Any other error logs `error.name` only (F9/D11).
 */
const PII_SAFE_ERROR_NAMES: ReadonlySet<string> = new Set([
  'InvalidBuyerProfileError',
  'InvalidInvoiceLineError',
  'UnsupportedPriceTreatmentError',
  'InvalidFiscalLineError',
  'UnsupportedFiscalPriceTreatmentError',
  'BundleSplitUnknownError',
]);

/** `none`, carrying what was enqueued (#3583) and the routing rule as before (#3186). */
function withEnqueued(
  matchedRuleId: string | undefined,
  enqueued: SalesDocumentEnqueued,
): SalesDocumentBlockOutcome {
  return matchedRuleId !== undefined
    ? { kind: 'none', matchedRuleId, enqueued }
    : { kind: 'none', enqueued };
}

@Injectable()
export class AutoIssueTriggerService implements IAutoIssueTriggerService {
  private readonly logger = new Logger(AutoIssueTriggerService.name);

  /**
   * F7/D6 one-time viability log: connection ids for which an `auto-on-shipped`
   * trigger model has already been evaluated against a non-`shipped` order and
   * warned. `auto-on-shipped` is only honored where the source surfaces
   * `'shipped'` inbound; a connection configured for it on a source that never
   * emits `'shipped'` would otherwise silently never issue. We warn ONCE per
   * connection (not per order) so the misconfiguration is operator-visible
   * without flooding the log on every poll.
   */
  private readonly shippedViabilityWarned = new Set<string>();

  /**
   * Connections warned once about an `auto-on-paid` order whose source reports
   * no payment status at all. Same shape and same reason as
   * {@link shippedViabilityWarned}: the condition is connection-level, so one
   * warning carries it and per-order logging would bury it.
   */
  private readonly paidViabilityWarned = new Set<string>();

  /**
   * One-time diagnosis: connection ids already warned about being the chosen
   * winner while carrying a `manual` trigger model on an install that has
   * OTHER sales-document candidates. Routing resolves the winning connection
   * BEFORE its trigger model is read, so a `manual` winner silently turns
   * auto-issue off for the WHOLE install even though a sibling candidate is
   * `auto-on-paid`. That is the operator's call to make, but without this line
   * it is indistinguishable from "the trigger never fired". Warned ONCE per
   * connection, not per order.
   */
  private readonly manualWinnerWarned = new Set<string>();

  /**
   * Latch for the once-per-process "nobody declared a document kind" warning.
   * Not keyed by connection, unlike {@link manualWinnerWarned}: the condition is a
   * property of the WHOLE install (no connection declares a kind), so there is no
   * one connection it is about.
   */
  private unconfiguredRoutingWarned = false;

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(SYNC_JOBS_SERVICE_TOKEN)
    private readonly syncJobs: ISyncJobsService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    // #2100: read-only, SAME-CONTEXT dependency (both are provided by
    // InvoicingModule), so it neither forms a module cycle nor touches the F3
    // one-way edge — that invariant is specifically about OrdersModule tokens.
    // Used only to answer "does a document already exist for this order?" before
    // reporting a block; see `reportBlock`. Cost note: `parseTriggerModel` defaults
    // to `manual`, which IS a block path, so on an install whose winning
    // connection has no `config.invoicing` every ingestion pays one extra indexed
    // SELECT. That is the price of not re-blocking already-invoiced orders; the
    // conditional UPDATE in `updateSalesDocumentBlock` gives back more than it.
    @Inject(INVOICE_SERVICE_TOKEN)
    private readonly invoices: IInvoiceService,
    // #2173: the country-agnostic rule engine - the only router since #4488
    // retired the single-primary fallback (file-level docstring point 2). A
    // `sales-documents`-context dependency (zero outbound core-context edges
    // of its own), so this neither forms a module cycle nor touches the F3
    // one-way edge above.
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly salesDocumentRules: ISalesDocumentRulesService,
    // #3941: the OpenLinker-wide gift form, the lowest of the three levels.
    @Inject(SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN)
    private readonly salesDocumentSettings: ISalesDocumentSettingsService,
    // Resolved lazily via `resolveFiscalRegistrationService` (review finding
    // 6) — never a constructor-typed `IFiscalRegistrationService`, which
    // would require `FiscalizationModule` and close the
    // `invoicing <-> fiscalization` cycle from the WRONG direction (see
    // `docs/architecture-overview.md`'s dependency map: `FiscalizationModule`
    // imports `InvoicingModule`, never the reverse).
    private readonly moduleRef: ModuleRef,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  /**
   * Lazily resolve `IFiscalRegistrationService`, structurally mirroring
   * `InvoiceService.resolveFiscalRegistrationService` (see that method's own
   * doc comment for why the require is deferred to call time). Returns
   * `null` when `FiscalizationModule` is not wired into this process — the
   * normal case on an install that only uses Invoicing.
   *
   * Deliberately SILENT on the catch, unlike its `InvoiceService` sibling
   * (review finding 1 vs. finding 6 — two different call sites, two
   * different noise budgets): `reportBlock` calls this on EVERY order
   * transition, so a warn-per-call here would log on every single
   * transition for the common "Fiscalization not wired at all" install,
   * which is exactly the log-spam anti-pattern this file's own
   * `shippedViabilityWarned` / `manualWinnerWarned` one-time-diagnostic sets
   * exist to avoid. `InvoiceService`'s copy is called once per issuance
   * attempt — a much smaller noise budget — which is why IT logs.
   */
  private resolveFiscalRegistrationService(): IFiscalRegistrationService | null {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires -- lazy require needed to break a CommonJS barrel-load cycle with `@openlinker/core/fiscalization`
      const fiscalization = require('@openlinker/core/fiscalization') as {
        FISCAL_REGISTRATION_SERVICE_TOKEN: typeof FiscalRegistrationServiceTokenType;
      };
      return this.moduleRef.get<IFiscalRegistrationService>(
        fiscalization.FISCAL_REGISTRATION_SERVICE_TOKEN,
        { strict: false },
      );
    } catch {
      return null;
    }
  }

  /**
   * Whether the order waits for a fraud review (#3597). Resolved lazily, for the
   * reason {@link resolveFiscalRegistrationService} is: `OrdersModule` imports
   * `InvoicingModule`, so a constructor dependency would close that cycle. A
   * process without the orders module has no holds to wait for.
   */
  private async isHeldForFraudReview(orderId: string): Promise<boolean> {
    let holds: IOrderHoldService;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires -- lazy require needed to break a CommonJS barrel-load cycle with `@openlinker/core/orders`
      const orders = require('@openlinker/core/orders') as {
        ORDER_HOLD_SERVICE_TOKEN: typeof OrderHoldServiceTokenType;
      };
      holds = this.moduleRef.get<IOrderHoldService>(orders.ORDER_HOLD_SERVICE_TOKEN, {
        strict: false,
      });
    } catch {
      return false;
    }
    return (await holds.getOpenHold(orderId))?.needsFraudReview === true;
  }

  /**
   * Report a block ONLY if the order does not already have a fiscal document
   * (#2100 review).
   *
   * Without this check the gate is not idempotent against its own effect: a
   * `manual` connection re-reports `trigger-model-manual` on every later
   * transition (shipped, status change, re-poll), so a block would be re-written
   * onto an order that had since been invoiced by hand. That made the aggregate
   * count wrong, filtered rows render with no badge, and the order-detail
   * timeline claim "No invoice issued" directly under the issued invoice.
   *
   * The suppression predicate is the domain's own `blocksIssuanceElsewhere`
   * (#2100 review round 3), NOT a hand-rolled status test. It is already the
   * codebase's canonical answer to "does a document plausibly exist for this
   * order" (`InvoiceService`, `OrderAlreadyInvoicedException`, the issue lock),
   * and it gets the arm a status test gets wrong: an `in-doubt` failure means we
   * do NOT know whether the provider created a document, so persisting "no fiscal
   * document was issued" against it is the fiscally dangerous direction. Only a
   * terminal `rejected` failure — the provider is known to have created nothing —
   * leaves the block standing, because there the configuration problem is still
   * real and clearing it would strip the routing reason from an order whose only
   * remaining signal is a failure that says nothing about the missing primary.
   *
   * `invoicingBlockedBadge` and `resolveSalesDocumentBlockCopy` mirror this rule
   * on the FE, so the reasons the aggregate counts are exactly the reasons a row,
   * a panel and a timeline can explain. They must move together: a block that is
   * counted but suppressed on every surface is a number with no reachable
   * explanation, which is the same silent decline §54 forbids.
   *
   * A read failure yields `indeterminate` rather than a block: with the answer
   * unknown, leaving the persisted value untouched is the only option that can
   * neither invent a reason nor erase a true one.
   *
   * Checks BOTH document kinds (review finding 6 — previously only the
   * invoice projection was read): an order that already has a blocking
   * fiscal-receipt registration must suppress a re-block for the same reason
   * an already-invoiced order does, or a fiscal-receipt candidate blocked for
   * an unrelated reason (e.g. `trigger-model-manual`) on an order that
   * already has a receipt would still report the block instead of `none`.
   * `IFiscalRegistrationService` is resolved lazily (see
   * `resolveFiscalRegistrationService`) since `fiscalization` is not always
   * wired into this process; when it isn't, this half of the check is simply
   * skipped rather than treated as a read failure.
   */
  private async reportBlock(
    block: SalesDocumentBlock,
    orderId: string,
    matchedRuleId?: string,
  ): Promise<SalesDocumentBlockOutcome> {
    try {
      const documented = await this.alreadyDocumented(orderId, matchedRuleId);
      if (documented !== null) return documented;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Could not read the invoice/fiscal-registration projection while reporting a ` +
          `sales-document block; leaving the persisted reason untouched: error=${name} ` +
          `orderId=${orderId} reason=${block.reason}`,
      );
      return { kind: 'indeterminate' };
    }
    return matchedRuleId !== undefined
      ? { kind: 'blocked', block, matchedRuleId }
      : { kind: 'blocked', block };
  }

  /**
   * `{ kind: 'none', alreadyDocumented: true }` when the order already carries
   * a document that blocks another one (either kind), else null. Throws on a
   * read failure; each caller decides what that means. `alreadyDocumented`
   * (#3583) tells a batch run WHY nothing happened, so it records "already has
   * a document" instead of a silent skip.
   */
  private async alreadyDocumented(
    orderId: string,
    matchedRuleId?: string,
  ): Promise<SalesDocumentBlockOutcome | null> {
    const documented: SalesDocumentBlockOutcome =
      matchedRuleId !== undefined
        ? { kind: 'none', matchedRuleId, alreadyDocumented: true }
        : { kind: 'none', alreadyDocumented: true };
    const existing = await this.invoices.getLatestInvoiceForOrder(orderId);
    if (existing !== null && existing.blocksIssuanceElsewhere) return documented;
    const fiscalRegistrationService = this.resolveFiscalRegistrationService();
    if (fiscalRegistrationService !== null) {
      const registrations = await fiscalRegistrationService.getByOrderId(orderId);
      if (registrations.some((record) => record.blocksFurtherRegistration)) return documented;
    }
    return null;
  }

  async onOrderTransition(
    order: Order,
    sourceConnectionId: string,
    sourceEventId?: string,
    taxRateEra?: string | null,
    buyerTaxId?: string | null,
    bundleDocument?: BundleDocumentPresentation,
    options?: AutoIssueOptions,
  ): Promise<SalesDocumentBlockOutcome> {
    // D8: only ACTIVE connections receive issuance jobs. The scheduler's
    // `status: 'active'` filter already excludes disabled/error/needs_reauth
    // connections. #2156: a candidate needs EITHER capability, not just
    // Invoicing — a connection with only `Fiscalization` enabled must be
    // discoverable too, or a fiscal-receipt candidate could never exist.
    const issuers = (
      await this.connectionPort.list({ status: 'active' })
    ).filter(
      (connection) =>
        connection.enabledCapabilities.includes(INVOICING_CAPABILITY) ||
        connection.enabledCapabilities.includes(FISCALIZATION_CAPABILITY),
    );

    // ADR-093: only an issuer of the order's own sales space.
    const scope = await this.salesSpaceScope.forConnection(sourceConnectionId);
    const connections = issuers.filter((connection) => scope.allows(connection));

    if (connections.length === 0) {
      // Usually NOT a block: no connection can issue a sales document at all,
      // so there is nothing for an operator to unblock on THIS order, and
      // reporting a reason would badge every order on an install that simply
      // does not do invoicing or fiscalization. The one exception is a rule
      // that still routes this order somewhere - see the method.
      //
      // Cost, for a profiler reader: this adds ONE rule-engine read per order
      // transition on an install with no capable connection (four
      // country-scoped lookups run in parallel, sized by the operator's own
      // rule count rather than by order volume). Accepted because the rules are the only place
      // that can say this order should still get a document, and skipping the
      // read would bring back the silent decline ADR-041 §54 forbids.
      return this.reportWhenNothingCanIssue(
        order,
        sourceConnectionId,
        sourceEventId,
        scope,
        issuers,
      );
    }

    // #3597: a document cannot be taken back, so it waits for the fraud review.
    // Checked here because every automatic path (ingestion, batch run, rule
    // re-evaluation, automation) goes through this method.
    try {
      if (await this.isHeldForFraudReview(order.id)) {
        return await this.reportBlock({ reason: 'fraud-review-hold' }, order.id);
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Could not read the hold of order ${order.id}; issuing nothing this time: error=${name}`,
      );
      return { kind: 'indeterminate' };
    }

    // `selfRoutesDocumentKind` is hardcoded `false`: per #2158's own doc
    // comment, no adapter in this repo implements `SelfRoutingDocumentKind`
    // yet ("#2158 ships the mechanism, not a first consumer"). Resolving each
    // candidate's adapter here purely to ask a question that can only ever
    // answer `false` today would be a per-order-transition I/O cost with no
    // observable effect; wiring the real per-connection resolution is
    // deferred until a self-routing adapter actually exists to exercise it.
    //
    // `expandSalesDocumentRoutingCandidates` (#3195) is the flatMap: a
    // connection configured `documentKind: 'both'` becomes TWO candidate
    // rows (one `'invoice'`, one `'fiscal-receipt'`) sharing this
    // `connectionId`; every other connection expands to exactly the one row
    // this site produced before #3195, byte-identical.
    const candidates: SalesDocumentRoutingCandidate[] = connections.flatMap((connection) => {
      const routing = readSalesDocumentRouting(connection.config);
      return expandSalesDocumentRoutingCandidates({
        connectionId: connection.id,
        documentKind: routing.documentKind,
        // #4488: routing no longer reads `config.invoicing.isPrimary`.
        isPrimary: false,
        enabledCapabilities: connection.enabledCapabilities,
        selfRoutesDocumentKind: false,
      });
    });

    const eligibleCount = candidates.filter((candidate) => candidate.documentKind !== null).length;

    const routed = await this.resolveSalesDocumentDecision(order, sourceConnectionId, scope, candidates);
    const decision = routed && this.withinSalesSpace(routed, scope, issuers);
    if (decision === null) {
      // Connections that CAN issue exist - the zero-connections arm above
      // already returned - but not one of them declares
      // `config.salesDocument.documentKind`, so there was no candidate to
      // route to.
      //
      // This used to `return { kind: 'none' }` with nothing persisted, and
      // that silence was the defect (#3365). An order reached its destination,
      // carried no document, and every operator surface agreed nothing was
      // wrong: no badge, no counter, no failed job, one log line nobody reads.
      // A Subiekt connection created through the guided wizard was in exactly
      // this state from the moment it was created.
      //
      // It is a genuine block rather than a "nothing to do", by the same test
      // the zero-connections arm passes in the opposite direction: there IS an
      // operator action that fixes it, on this order, today - name the kind on
      // Settings -> Sales documents.
      return this.reportUnresolved(
        'no-connection-declares-document-kind',
        candidates,
        order,
        sourceEventId,
      );
    }

    switch (decision.kind) {
      case 'unresolved':
        return this.reportUnresolved(decision.reason, candidates, order, sourceEventId);
      case 'aggregate':
        // Reserved outcome (ADR-041 decision 8) — the aggregation window's
        // mechanics are explicitly deferred, and no caller of
        // resolveSalesDocumentRouting can produce this decision today.
        // Defensive-only: if this ever fires it is a forward-compat gap, not
        // a normal outcome, so issue nothing rather than guess. NOT a block
        // (there is no operator-actionable misconfiguration to name) and NOT
        // a clear either (a defect, not a legitimate "nothing to do").
        this.logger.error(
          `Auto-issue skipped: 'aggregate' routing outcome is not implemented; issuing nothing. ` +
            `orderId=${order.id} connectionId=${decision.connectionId} ` +
            `sourceEventId=${sourceEventId ?? 'n/a'}`,
        );
        return { kind: 'indeterminate' };
      case 'route':
        return this.dispatchRoute(
          decision,
          connections,
          eligibleCount,
          order,
          sourceConnectionId,
          sourceEventId,
          taxRateEra,
          buyerTaxId,
          bundleDocument,
          options,
        );
    }
  }

  /**
   * Resolve EXACTLY ONE `SalesDocumentDecision` (or `null` for "nothing to
   * route with at all") via the #2173 two-step precedence:
   *
   *  1. Build order facts (`toSalesDocumentOrderFacts`; an order with no
   *     delivery country reads as `'*'`, Rest of world) and call the
   *     country-agnostic rule engine
   *     (`ISalesDocumentRulesService.resolveRouting`, #2170). ANY decision
   *     other than `unresolved`/`'no-configuration-for-country'` is returned
   *     AS-IS — a `route`, an `aggregate`, or a different `unresolved` reason
   *     (e.g. `'net-priced-order'`) all flow into the SAME
   *     dispatch switch in `onOrderTransition`, which is what makes the
   *     "surface it, never silently fall back" rule automatic rather than a
   *     second thing to remember.
   *  2. When the engine reports `'no-configuration-for-country'`, the order is
   *     held - the primary-connection fallback was retired by #4488.
   */
  private async resolveSalesDocumentDecision(
    order: Order,
    sourceConnectionId: string,
    scope: SalesSpaceScope,
    candidates: readonly SalesDocumentRoutingCandidate[],
  ): Promise<SalesDocumentDecision | null> {
    const ruleDecision = await this.salesDocumentRules.resolveRouting(
      withAccountIssuers(toSalesDocumentOrderFacts(order, sourceConnectionId), scope),
    );

    // The precedence itself lives in `sales-documents` (#2516) because the
    // per-order sales-document projection (ADR-065) states which document an
    // order that has none yet is routed to, and a surface that answered
    // differently from this gate would promise something the system will not
    // do. One function, two callers - never two copies of the rule.
    return chooseSalesDocumentDecision({ ruleDecision, candidates });
  }

  /**
   * `unresolved` routing outcome (#2156, closing the #2100 persistence gap
   * this dispatcher previously left log-only): persists
   * `'unresolved-routing'` as the gate-block reason with the routing's own
   * `SalesDocumentUnresolvedReason` traveling alongside it as the
   * `unresolvedReason` (ADR-041 §107 — the gate records that it blocked on an
   * unresolved routing decision; the routing reason itself is a routing-
   * vocabulary fact, so it cannot be the gate reason directly).
   *
   * The resolver reports only the REASON, never a breakdown (it is a pure
   * function of the candidate list, not a formatter) — so `detail` is
   * composed here, from the same eligible-candidate list the resolver saw.
   * Wording is carried over verbatim from the pre-#2156, invoice-only gate
   * (#2100): "none marked primary" vs "more than one marked primary" is a
   * materially different operator instruction (add a primary vs remove one),
   * so collapsing both into one generic phrase would make the persisted
   * detail less actionable than before this dispatcher went cross-kind.
   */
  private async reportUnresolved(
    reason: SalesDocumentUnresolvedReason,
    candidates: readonly SalesDocumentRoutingCandidate[],
    order: Order,
    sourceEventId?: string,
  ): Promise<SalesDocumentBlockOutcome> {
    const eligible = candidates.filter((candidate) => candidate.documentKind !== null);
    const candidateIds = eligible.map((candidate) => candidate.connectionId);

    // #3365 review: `'no-connection-declares-document-kind'` is what an install
    // that never opted into sales-document routing looks like - #2156 does not
    // back-fill `config.salesDocument.documentKind` - so logging it at ERROR on
    // every order told a healthy install that something was broken, once per
    // order, forever. It is warned ONCE (the `warnOnceIfManualWinnerDisablesInstall`
    // shape, for the same reason), while a genuine misconfiguration such as
    // `'ambiguous-connection-no-primary'` keeps its per-order error.
    if (SalesDocumentUncountedUnresolvedReasonValues.includes(reason)) {
      if (!this.unconfiguredRoutingWarned) {
        this.unconfiguredRoutingWarned = true;
        this.logger.warn(
          `Auto-issue is not running: no connection declares config.salesDocument.documentKind, ` +
            `so there is nothing to route to (${candidates.length} capable connection(s)). This is ` +
            `the normal state of an install that has not configured sales documents - orders still ` +
            `carry the per-order reason, and this is logged once rather than per order. Set the ` +
            `document kind on Settings -> Sales documents to turn issuing on.`,
        );
      }
    } else {
      this.logger.error(
        `Auto-issue skipped: sales-document routing unresolved (reason=${reason}) — issuing nothing ` +
          `rather than issuing on an ambiguous or unsupported pick. orderId=${order.id} ` +
          `candidateConnectionIds=${candidateIds.join(',')} sourceEventId=${sourceEventId ?? 'n/a'}. ` +
          `Configure a rule or a country default on Settings -> Sales documents.`,
      );
    }

    // PII-free detail: a count and the neutral routing reason only. It reaches
    // an operator screen verbatim, so it must never carry buyer data.
    const detail = this.describeUnresolvedDetail(reason, eligible, candidates);
    const params = this.describeUnresolvedParams(reason, eligible, candidates);

    return this.reportBlock(
      { reason: 'unresolved-routing', unresolvedReason: reason, detail, params },
      order.id,
    );
  }

  /**
   * PII-free elaboration of an `unresolved` decision, for the persisted
   * `SalesDocumentBlock.detail`. `'ambiguous-connection-no-primary'`
   * distinguishes "no primary was set" from "more than one was" — the
   * operator fix is opposite in each case — by recounting primaries among the
   * same eligible candidates the resolver itself considered.
   *
   * The noun is kind-derived from the eligible pool itself (all-`'invoice'`,
   * all-`'fiscal-receipt'`, or a genuine mix), not hardcoded to "invoicing" —
   * this detail is cross-kind since #2156, and a two-Fiscalization-connection
   * ambiguity must not read as if it were about invoicing. The all-invoice
   * wording is unchanged from the pre-#2156 gate for backward-compatible
   * operator copy.
   */
  private describeUnresolvedDetail(
    reason: SalesDocumentUnresolvedReason,
    eligible: readonly SalesDocumentRoutingCandidate[],
    candidates: readonly SalesDocumentRoutingCandidate[],
  ): string {
    if (reason === 'no-connection-declares-document-kind') {
      // `eligible` is empty by construction here, so the count that means
      // anything to an operator is the pool they can go and fix.
      const noun = candidates.length === 1 ? 'connection' : 'connections';
      return `${candidates.length} capable ${noun}, none declaring a document kind`;
    }
    if (reason === 'ambiguous-connection-no-primary') {
      // #4488: only the engine produces this now - one country default per
      // kind and no rule to choose between them. `isPrimary` is not read.
      const noun = this.describeEligiblePoolNoun(eligible);
      return `${eligible.length} ${noun}, an invoice and a receipt default with no rule to choose`;
    }
    return `${eligible.length} sales-document candidates, reason=${reason}`;
  }

  /**
   * The values {@link describeUnresolvedDetail} states, for the frontend to
   * phrase in the operator's language (#3866). Same counts, same pool.
   */
  private describeUnresolvedParams(
    reason: SalesDocumentUnresolvedReason,
    eligible: readonly SalesDocumentRoutingCandidate[],
    candidates: readonly SalesDocumentRoutingCandidate[],
  ): SalesDocumentBlockParams {
    if (reason === 'no-connection-declares-document-kind') {
      return { candidateCount: candidates.length };
    }
    if (reason === 'ambiguous-connection-no-primary') {
      return {
        eligibleCount: eligible.length,
        poolKind: this.describeEligiblePoolKind(eligible),
      };
    }
    return { eligibleCount: eligible.length };
  }

  /** {@link describeEligiblePoolNoun} as a code. */
  private describeEligiblePoolKind(
    eligible: readonly SalesDocumentRoutingCandidate[],
  ): SalesDocumentPoolKind {
    const kinds = new Set(eligible.map((candidate) => candidate.documentKind));
    if (kinds.size === 1) {
      const [kind] = kinds;
      if (kind === 'invoice' || kind === 'fiscal-receipt') return kind;
    }
    return 'mixed';
  }

  /**
   * Kind-derived noun for {@link describeUnresolvedDetail}'s "N {noun}, …"
   * phrasing: `'invoicing connections'` when every eligible candidate resolves
   * `'invoice'` (unchanged from the pre-#2156 gate), `'fiscal-registration
   * connections'` when every one resolves `'fiscal-receipt'`, and
   * `'sales-document connections'` for a genuine mix or an open-world kind.
   */
  private describeEligiblePoolNoun(eligible: readonly SalesDocumentRoutingCandidate[]): string {
    const kinds = new Set(eligible.map((candidate) => candidate.documentKind));
    if (kinds.size === 1) {
      const [kind] = kinds;
      if (kind === 'invoice') return 'invoicing connections';
      if (kind === 'fiscal-receipt') return 'fiscal-registration connections';
    }
    return 'sales-document connections';
  }

  /**
   * The zero-candidate exit. An install with no active connection able to issue
   * gets `none`, exactly as before - unless the rule engine still routes this
   * order to a connection. That happens when the operator disabled (or
   * removed, or stripped the capability from) the only connection their rules
   * name: the rules still say these orders get a document, and none ever will,
   * which is the silent decline ADR-041 §54 forbids. Only a `route` answer
   * counts here; every other answer keeps the old `none`, because with nothing
   * able to issue there is no other routing outcome an operator could act on.
   *
   * Costs one rule-engine read per transition on such an install.
   */
  private async reportWhenNothingCanIssue(
    order: Order,
    sourceConnectionId: string,
    sourceEventId: string | undefined,
    scope: SalesSpaceScope,
    issuers: readonly Connection[],
  ): Promise<SalesDocumentBlockOutcome> {
    const orderFacts = withAccountIssuers(
      toSalesDocumentOrderFacts(order, sourceConnectionId),
      scope,
    );

    let ruleDecision: SalesDocumentDecision;
    try {
      ruleDecision = await this.salesDocumentRules.resolveRouting(orderFacts);
    } catch (error) {
      // Leave any persisted reason alone: a failed read cannot tell us the
      // rule that produced it has gone, so clearing it would be a guess.
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Could not read sales-document rules while no connection can issue; leaving the ` +
          `persisted reason untouched: error=${name} orderId=${order.id}`,
      );
      return { kind: 'indeterminate' };
    }

    if (ruleDecision.kind !== 'route') {
      return { kind: 'none' };
    }
    const decision = this.withinSalesSpace(ruleDecision, scope, issuers);
    return decision.kind === 'unresolved'
      ? this.reportUnresolved(decision.reason, [], order, sourceEventId)
      : this.reportRoutedConnectionUnavailable(ruleDecision, order, sourceEventId);
  }

  private withinSalesSpace(
    decision: SalesDocumentDecision,
    scope: SalesSpaceScope,
    issuers: readonly Connection[],
  ): SalesDocumentDecision {
    const issuer =
      decision.kind === 'route'
        ? issuers.find((connection) => connection.id === decision.connectionId)
        : undefined;
    return keepDocumentWithinSalesSpace(decision, scope, issuer);
  }

  /**
   * Report `'routed-connection-unavailable'`: routing named a connection that
   * cannot issue the decided kind. `candidate` is the connection when it is
   * active and capable of SOME sales document but not this one; when it is
   * absent from the active candidates altogether it is read back so the detail
   * can say why (disabled, gone, missing the capability).
   *
   * The block itself does not depend on that read: the connection is already
   * known not to be able to issue, so a failed read only makes the detail
   * vaguer. The detail carries ids and connection state only - it reaches an
   * operator screen verbatim.
   */
  private async reportRoutedConnectionUnavailable(
    decision: Extract<SalesDocumentDecision, { kind: 'route' }>,
    order: Order,
    sourceEventId?: string,
    candidate?: Connection,
  ): Promise<SalesDocumentBlockOutcome> {
    const described = await this.describeRoutedConnectionState(decision, candidate);
    const state = described.phrase;
    const router =
      decision.ruleId !== undefined ? `Rule ${decision.ruleId} routes` : 'Routing sends';
    const detail =
      `${router} this order's ${describeDocumentNoun(decision.documentKind)} to connection ` +
      `${decision.connectionId}, which ${state}`;
    const params: SalesDocumentBlockParams = {
      connectionId: decision.connectionId,
      connectionState: described.code,
      ...(decision.ruleId !== undefined ? { ruleId: decision.ruleId } : {}),
      ...(decision.documentKind !== null ? { documentKind: decision.documentKind } : {}),
      ...(described.missingCapabilities ? { missingCapabilities: described.missingCapabilities } : {}),
    };

    this.logger.error(
      `Auto-issue skipped: sales-document routing names connection ${decision.connectionId}, ` +
        `which ${state}; issuing nothing. Enable it or point the rule at another connection. ` +
        `orderId=${order.id} ruleId=${decision.ruleId ?? 'n/a'} ` +
        `sourceEventId=${sourceEventId ?? 'n/a'}`,
    );

    return this.reportBlock(
      {
        reason: 'unresolved-routing',
        unresolvedReason: 'routed-connection-unavailable',
        detail,
        params,
      },
      order.id,
      decision.ruleId,
    );
  }

  /**
   * Why the routed connection cannot issue: a code, and the English phrase
   * (to follow "which") that `detail` and the log carry.
   */
  private async describeRoutedConnectionState(
    decision: Extract<SalesDocumentDecision, { kind: 'route' }>,
    candidate?: Connection,
  ): Promise<RoutedConnectionStateDescription> {
    let connection: Connection | undefined = candidate;
    if (connection === undefined) {
      try {
        connection = await this.connectionPort.get(decision.connectionId);
      } catch (error) {
        if (error instanceof ConnectionNotFoundException) {
          return { code: 'not-found', phrase: 'no longer exists' };
        }
        return { code: 'unreadable', phrase: 'is not an active connection that can issue it' };
      }
    }

    if (connection.status !== 'active') {
      return {
        code: CONNECTION_STATE_CODE[connection.status],
        phrase: CONNECTION_STATE_PHRASE[connection.status],
      };
    }
    const missing = missingRequiredCapability(connection, decision.documentKind);
    if (missing !== null) {
      return {
        code: 'missing-capability',
        phrase: `does not have ${missing.join(' or ')} enabled`,
        missingCapabilities: missing,
      };
    }
    // Active and capable on a re-read, yet absent from the list read moments
    // earlier: the connection changed in between. The block is still the truth
    // for this evaluation, and the next transition re-decides.
    return { code: 'changed', phrase: 'was not available when this order was checked' };
  }

  /**
   * Dispatch a resolved `route` decision: confirm the routed connection can
   * issue the decided kind right now, then branch on `documentKind`.
   *
   * The confirmation is not defensive. The fallback resolver only ever picks
   * from `connections`, but since #2173 the rule engine is consulted first, and
   * a rule's (or a country default's) `connectionId` is a persisted value. It
   * was checked against the connection when the rule was saved and is never
   * re-checked, so a connection disabled, removed or stripped of a capability
   * after that keeps receiving orders here.
   */
  private async dispatchRoute(
    decision: Extract<SalesDocumentDecision, { kind: 'route' }>,
    connections: readonly Connection[],
    eligibleCount: number,
    order: Order,
    sourceConnectionId: string,
    sourceEventId?: string,
    taxRateEra?: string | null,
    buyerTaxId?: string | null,
    bundleDocument?: BundleDocumentPresentation,
    issueOptions?: AutoIssueOptions,
  ): Promise<SalesDocumentBlockOutcome> {
    const connection = connections.find((candidate) => candidate.id === decision.connectionId);
    if (
      connection === undefined ||
      missingRequiredCapability(connection, decision.documentKind) !== null
    ) {
      return this.reportRoutedConnectionUnavailable(decision, order, sourceEventId, connection);
    }

    if (decision.documentKind === null) {
      // Self-routing destination (ADR-041 decision 9): reserved in the type,
      // but resolveSalesDocumentRouting's own candidate filter requires either
      // a configured `documentKind` or `selfRoutesDocumentKind: true`
      // (#2158), so a `route` decision with `documentKind: null` means the
      // resolved connection self-routes. No self-routing dispatch is
      // implemented yet on this branch (no adapter declares the capability).
      this.logger.error(
        `Auto-issue skipped: resolved a self-routing decision (documentKind: null), but no ` +
          `self-routing dispatch is implemented; issuing nothing. orderId=${order.id} ` +
          `connectionId=${decision.connectionId} sourceEventId=${sourceEventId ?? 'n/a'}`,
      );
      return { kind: 'indeterminate' };
    }

    if (decision.documentKind === 'invoice') {
      return this.dispatchInvoice(
        connection,
        eligibleCount,
        order,
        sourceConnectionId,
        sourceEventId,
        taxRateEra,
        decision.ruleId,
        buyerTaxId,
        bundleDocument,
        issueOptions,
      );
    }
    if (decision.documentKind === 'fiscal-receipt') {
      return this.dispatchFiscalReceipt(
        connection,
        eligibleCount,
        order,
        sourceConnectionId,
        sourceEventId,
        taxRateEra,
        decision.ruleId,
        buyerTaxId,
        bundleDocument,
        issueOptions,
      );
    }

    // Open-world kind (decision 10): core recognizes no dispatch for it. The
    // resolver's structural capability check already passed (an unrecognized
    // kind has no REQUIRED_CAPABILITY entry, so it is never blocked there) —
    // the DEEPER "can this connection actually produce a document of this
    // kind" check is this gate's job, and for an unrecognized kind the honest
    // answer is "not yet" rather than a guess.
    this.logger.error(
      `Auto-issue skipped: connection ${connection.id} resolved to sales-document kind ` +
        `'${decision.documentKind}', which this gate does not know how to dispatch. ` +
        `orderId=${order.id} sourceEventId=${sourceEventId ?? 'n/a'}`,
    );
    return this.reportBlock(
      {
        reason: 'unresolved-routing',
        unresolvedReason: 'unsupported-document-kind-on-connection',
        detail: `connection ${connection.id} resolved to unrecognized kind '${decision.documentKind}'`,
        params: {
          connectionId: connection.id,
          ...(decision.documentKind !== null ? { documentKind: decision.documentKind } : {}),
        },
      },
      order.id,
      decision.ruleId,
    );
  }

  /**
   * Dispatch the `'invoice'` kind (unchanged job type / idempotency key from
   * before #2156). Adds the decision-7 deeper capability check: the resolved
   * connection's `InvoicingPort` adapter must actually list `'invoice'` among
   * its `getSupportedDocumentTypes()`.
   */
  private async dispatchInvoice(
    connection: Connection,
    eligibleCount: number,
    order: Order,
    sourceConnectionId: string,
    sourceEventId?: string,
    taxRateEra?: string | null,
    matchedRuleId?: string,
    buyerTaxId?: string | null,
    bundleDocument?: BundleDocumentPresentation,
    issueOptions?: AutoIssueOptions,
  ): Promise<SalesDocumentBlockOutcome> {
    const { supported, acceptsZeroValueLine } = await this.connectionSupportsInvoiceDocumentType(
      connection.id,
    );
    if (!supported) {
      this.logger.error(
        `Auto-issue skipped: connection ${connection.id} is routed for 'invoice' but its adapter ` +
          `does not list 'invoice' among its supported document types. orderId=${order.id} ` +
          `sourceEventId=${sourceEventId ?? 'n/a'}`,
      );
      return this.reportBlock(
        {
          reason: 'unresolved-routing',
          unresolvedReason: 'unsupported-document-kind-on-connection',
          detail: `connection ${connection.id} does not list 'invoice' in getSupportedDocumentTypes()`,
          params: { connectionId: connection.id, documentKind: 'invoice' },
        },
        order.id,
        matchedRuleId,
      );
    }

    // F9/D11: the selected connection's work is isolated — a compose/enqueue
    // failure never escapes onOrderTransition (the OrderIngestionService catch
    // swallows too, but defense in depth here keeps an invoicing fault from
    // surfacing as an order-ingestion failure).
    try {
      // #3582: the model for THIS kind, falling back to the legacy key.
      const triggerModel = resolveTriggerModelForKind(connection.config, 'invoice').model;
      this.warnOnceIfManualWinnerDisablesInstall(
        triggerModel,
        connection.id,
        eligibleCount,
        'invoice',
      );

      // #2248 (ADR-063 § 6): a line with no tax rate is checked BEFORE the
      // trigger-model gate, and deliberately so. On a `manual` connection both
      // would apply, and the two say different things - `trigger-model-manual`
      // means "waiting for a human", which is a workflow state with a working
      // CTA, while this one means "no human can issue it either". Reporting the
      // weaker reason would leave an operator clicking a button that refuses.
      //
      // Two gates on the check itself (#2245 review). It is off unless the
      // deployment switched strict enforcement on - with catalogue coverage at
      // zero on deploy an ungated gate blocks every order - and it never applies
      // to a pre-rollout order, which ADR-063 § Consequences says issues exactly
      // as it always did.
      //
      // `findOrderTaxRateGap`, not `findMissingTaxRate`: the write path guards
      // the COMPOSED command, which carries a shipping line the order's items do
      // not. An order whose goods total 0 but which still charges delivery
      // passed an items-only scan, enqueued, composed a blank-rate shipping line
      // and then threw on every attempt with no reason persisted anywhere - the
      // silent decline ADR-041 §54 forbids.
      // The source connection is loaded BEFORE the gate (#3905): its
      // `deliveryOnDocuments` decides whether the shipping needs a rate split
      // at all, and the gate must ask the question the composer will.
      const sourceConnection = await this.loadSourceConnection(sourceConnectionId);
      const deliveryLine = this.resolveDeliveryLineFor(order, sourceConnection, connection);
      if (isTaxRateEnforced(taxRateEra)) {
        // GROSS inputs, the same ones both mappers split by (#3905). The gate
        // used to weigh by net `price` and `totals.shipping`, so on a
        // net-priced source it judged a split the issued document did not hold.
        const splitInputs = shippingSplitInputs(order);
        const missingRate = findOrderTaxRateGap(
          order.items.map((item, index) => ({
            productId: item.productId,
            taxRate: item.taxRate,
            gross: splitInputs.lines[index].gross,
          })),
          splitInputs.shipping,
          {
            minorUnitExponent: splitInputs.exponent,
            skipShippingSplit: deliveryLine.rate !== 'goods',
            sourceShippingTaxRate: order.totals.shippingTaxRate,
          },
        );
        if (missingRate) {
          return await this.reportBlock(
            {
              reason: 'missing-tax-rate',
              detail: describeMissingTaxRate(missingRate),
              params: missingTaxRateParams(missingRate),
            },
            order.id,
            matchedRuleId,
          );
        }
      }

      const gate = this.evaluateGate(
        order,
        triggerModel,
        connection.id,
        isInBatchRun(issueOptions?.batchRun, connection.id, 'invoice'),
        issueOptions?.explicit === true,
      );
      if (gate.kind === 'waiting') {
        return matchedRuleId !== undefined ? { kind: 'none', matchedRuleId } : { kind: 'none' };
      }
      if (gate.kind === 'blocked') {
        return await this.reportBlock(
          this.blockFromGate(gate.reason, connection.id, 'invoice'),
          order.id,
          matchedRuleId,
        );
      }
      // #4472: an automation step skips the trigger model, so the "already
      // has a document" answer a blocked candidate gets from reportBlock is
      // asked here too. Without it the step reports "sent" for an order that
      // was documented before (the job then dedups or the write path refuses).
      if (issueOptions?.explicit === true) {
        const documented = await this.alreadyDocumented(order.id, matchedRuleId);
        if (documented !== null) return documented;
      }

      // F4: compose the deterministic key ONCE and thread it into BOTH the
      // job-row idempotencyKey AND payload.idempotencyKey.
      const idempotencyKey = invoiceIdempotencyKey(connection.id, order.id);
      // #1694: resolve the source connection's neutral platformType for the
      // per-source numbering axis. Best-effort — a lookup failure leaves it
      // absent (routing falls back past the source axis), never aborting issuance.
      const sourcePlatformType = this.platformTypeOf(sourceConnection);
      const payload = this.composeInvoicePayload(
        order,
        connection.id,
        idempotencyKey,
        triggerModel,
        sourceConnectionId,
        sourceEventId,
        this.readShippingLineName(connection),
        sourcePlatformType,
        taxRateEra,
        buyerTaxId,
        deliveryLine,
        await this.resolveGiftDocumentSettings(sourceConnection?.config),
        acceptsZeroValueLine,
        bundleDocument,
      );

      await this.syncJobs.schedule({
        jobType: 'invoicing.issue',
        connectionId: connection.id,
        payload: payload as unknown as Record<string, unknown>,
        idempotencyKey,
        maxAttempts: AUTO_ISSUE_RETRY_BUDGET,
        runAfter: new Date(),
      });
      // Enqueued: report NO block, which is what clears a previously persisted
      // reason once the operator has fixed the configuration. This is the
      // level-triggered half of the clear-on-success rule. `matchedRuleId`
      // (#3186) rides along here too, level-triggered exactly like the block
      // reason: it is what lets "Why this kind?" name the rule that decided
      // this order's document, once one issues.
      return withEnqueued(matchedRuleId, {
        connectionId: connection.id,
        documentKind: 'invoice',
        idempotencyKey,
      });
    } catch (error) {
      this.logIssuanceFailure(error, connection.id, order.id, sourceEventId);
      if (error instanceof BundleSplitUnknownError) {
        return await this.reportBlock(
          { reason: 'bundle-split-unknown', detail: describeLineTotalMismatch(error) },
          order.id,
          matchedRuleId,
        );
      }
      if (error instanceof InvalidInvoiceLineError) {
        // #3365 - the order's own lines do not sum to its own total, so no
        // document could state an amount without contradicting itself. This is
        // a fact about the order's numbers and will throw identically on every
        // future transition, so it earns a persisted, visible reason instead of
        // the silence below. Note this does not weaken the `indeterminate`
        // argument in the next comment: that one defends against CLEARING a
        // true reason, and this SETS one.
        return await this.reportBlock(
          { reason: 'line-total-mismatch', detail: describeLineTotalMismatch(error) },
          order.id,
          matchedRuleId,
        );
      }
      // Anything else is `indeterminate`, NOT a clear (#2100 review). Two of the
      // four errors this class allow-lists as deterministic and PII-clean
      // (`InvalidBuyerProfileError`, `UnsupportedPriceTreatmentError`) come out
      // of command composition here and
      // will throw identically on every future transition. Clearing on them would
      // erase a true reason — say, the ambiguity the operator has just fixed — and
      // replace it with nothing at all: no invoice, no badge, no count, and no
      // `sync_jobs` row either, because nothing was enqueued. That is the exact
      // silent decline ADR-041 §54 forbids.
      return { kind: 'indeterminate' };
    }
  }

  /**
   * Dispatch the `'fiscal-receipt'` kind (#2156). No adapter-level "which
   * document kinds can this connection produce" discovery exists yet on
   * `FiscalizationPort` (unlike `InvoicingPort.getSupportedDocumentTypes()`),
   * so the resolver's structural check (`Fiscalization` capability enabled)
   * is the whole validation story for this kind today.
   *
   * Mirrors `dispatchInvoice`'s tax-rate gate, trigger-model gate and
   * block-reporting shape (#2100, #2252) so a blocked fiscal-receipt candidate
   * is exactly as operator-visible as a blocked invoice candidate — the
   * persisted reason columns are document-kind-agnostic.
   */
  private async dispatchFiscalReceipt(
    connection: Connection,
    eligibleCount: number,
    order: Order,
    sourceConnectionId: string,
    sourceEventId?: string,
    taxRateEra?: string | null,
    matchedRuleId?: string,
    buyerTaxId?: string | null,
    bundleDocument?: BundleDocumentPresentation,
    issueOptions?: AutoIssueOptions,
  ): Promise<SalesDocumentBlockOutcome> {
    try {
      // #3582: the receipt's own model, so a connection may batch invoices and
      // still register receipts at once - see file-level docstring point 4.
      const triggerModel = resolveTriggerModelForKind(connection.config, 'fiscal-receipt').model;
      this.warnOnceIfManualWinnerDisablesInstall(
        triggerModel,
        connection.id,
        eligibleCount,
        'fiscal-receipt',
      );

      // The same tax-rate gate `dispatchInvoice` runs, in the same position
      // (#2252). A receipt is not an invoice, but the reason an operator needs
      // to see is identical, and the write gate in `FiscalRegistrationService`
      // refuses either way - without this the receipt route enqueued a job that
      // could only fail, and persisted no reason for it, which is the silent
      // decline ADR-041 §54 forbids. The persisted reason columns are
      // document-kind-agnostic, so nothing else has to change to render it.
      // The source connection is loaded BEFORE the gate (#3905): its
      // `deliveryOnDocuments` decides whether the shipping needs a rate split
      // at all, and the gate must ask the question the composer will.
      const sourceConnection = await this.loadSourceConnection(sourceConnectionId);
      const deliveryLine = this.resolveDeliveryLineFor(order, sourceConnection, connection);
      if (isTaxRateEnforced(taxRateEra)) {
        // GROSS inputs, the same ones both mappers split by (#3905). The gate
        // used to weigh by net `price` and `totals.shipping`, so on a
        // net-priced source it judged a split the issued document did not hold.
        const splitInputs = shippingSplitInputs(order);
        const missingRate = findOrderTaxRateGap(
          order.items.map((item, index) => ({
            productId: item.productId,
            taxRate: item.taxRate,
            gross: splitInputs.lines[index].gross,
          })),
          splitInputs.shipping,
          {
            minorUnitExponent: splitInputs.exponent,
            skipShippingSplit: deliveryLine.rate !== 'goods',
            sourceShippingTaxRate: order.totals.shippingTaxRate,
          },
        );
        if (missingRate) {
          return await this.reportBlock(
            {
              reason: 'missing-tax-rate',
              detail: describeMissingTaxRate(missingRate),
              params: missingTaxRateParams(missingRate),
            },
            order.id,
            matchedRuleId,
          );
        }
      }

      const gate = this.evaluateGate(
        order,
        triggerModel,
        connection.id,
        isInBatchRun(issueOptions?.batchRun, connection.id, 'fiscal-receipt'),
        issueOptions?.explicit === true,
      );
      if (gate.kind === 'waiting') {
        return matchedRuleId !== undefined ? { kind: 'none', matchedRuleId } : { kind: 'none' };
      }
      if (gate.kind === 'blocked') {
        return await this.reportBlock(
          this.blockFromGate(gate.reason, connection.id, 'fiscal-receipt'),
          order.id,
          matchedRuleId,
        );
      }
      // #4472: an automation step skips the trigger model, so the "already
      // has a document" answer a blocked candidate gets from reportBlock is
      // asked here too. Without it the step reports "sent" for an order that
      // was documented before (the job then dedups or the write path refuses).
      if (issueOptions?.explicit === true) {
        const documented = await this.alreadyDocumented(order.id, matchedRuleId);
        if (documented !== null) return documented;
      }

      // ONE definition of the key, shared with every other caller that asks for
      // a registration (#2525). It used to be written out here and again at the
      // HTTP surface, so the two agreed only by inspection - and they have to
      // agree exactly, or a manual request and an automatic one register the
      // same sale twice.
      const idempotencyKey = this.fiscalRegistrationKey(connection.id, order.id);
      const payload = this.composeFiscalReceiptPayload(
        order,
        connection,
        idempotencyKey,
        sourceConnectionId,
        sourceEventId,
        taxRateEra,
        buyerTaxId,
        deliveryLine,
        await this.resolveGiftDocumentSettings(sourceConnection?.config),
        await this.readFiscalZeroValueLineSupport(connection.id),
        bundleDocument,
      );

      await this.syncJobs.schedule({
        jobType: 'fiscalization.register',
        connectionId: connection.id,
        payload: payload as unknown as Record<string, unknown>,
        idempotencyKey,
        maxAttempts: AUTO_ISSUE_RETRY_BUDGET,
        runAfter: new Date(),
      });
      // Same level-triggered `matchedRuleId` (#3186) as `dispatchInvoice`.
      return withEnqueued(matchedRuleId, {
        connectionId: connection.id,
        documentKind: 'fiscal-receipt',
        idempotencyKey,
      });
    } catch (error) {
      this.logIssuanceFailure(error, connection.id, order.id, sourceEventId);
      if (error instanceof BundleSplitUnknownError) {
        return await this.reportBlock(
          { reason: 'bundle-split-unknown', detail: describeLineTotalMismatch(error) },
          order.id,
          matchedRuleId,
        );
      }
      if (isFiscalLineError(error)) {
        // #3365 - the receipt half of the same fact. A fiscal registration may
        // not transmit lines that contradict their own total either, and the
        // condition is equally permanent, so it earns the same persisted
        // reason rather than the silence below.
        return await this.reportBlock(
          { reason: 'line-total-mismatch', detail: describeLineTotalMismatch(error) },
          order.id,
          matchedRuleId,
        );
      }
      // Same reasoning as dispatchInvoice's catch:
      // UnsupportedFiscalPriceTreatmentError is deterministic and will throw
      // identically on every future transition, so clearing on it would
      // erase a true reason and replace it with nothing at all.
      return { kind: 'indeterminate' };
    }
  }

  /**
   * The Fiscalization adapter's zero-value line declaration (#3930), so a
   * receipt is composed the way the manual route composes it. A resolution
   * failure is logged and answers `undefined`; it never blocks the receipt.
   */
  private async readFiscalZeroValueLineSupport(connectionId: string): Promise<boolean | undefined> {
    try {
      return readZeroValueLineSupport(
        await this.integrations.getCapabilityAdapter<unknown>(
          connectionId,
          FISCALIZATION_CAPABILITY,
        ),
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Could not resolve connection ${connectionId}'s Fiscalization adapter for its zero-value ` +
          `line declaration (error=${name}); a gift is composed as if undeclared.`,
      );
      return undefined;
    }
  }

  /**
   * Decision-7 deeper check for the `'invoice'` kind: resolve the connection's
   * `InvoicingPort` adapter and ask its value-level
   * `getSupportedDocumentTypes()` whether `'invoice'` is among them. Fails
   * CLOSED (returns `false`) on any adapter-resolution error — a connection
   * this gate cannot even resolve is not one it should dispatch to.
   */
  private async connectionSupportsInvoiceDocumentType(
    connectionId: string,
  ): Promise<{ supported: boolean; acceptsZeroValueLine?: boolean }> {
    try {
      const adapter = await this.integrations.getCapabilityAdapter<InvoicingPort>(
        connectionId,
        INVOICING_CAPABILITY,
      );
      // The zero-line declaration rides on the adapter already in hand (#3930).
      return {
        supported: adapter.getSupportedDocumentTypes().includes('invoice'),
        acceptsZeroValueLine: readZeroValueLineSupport(adapter),
      };
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(
        `Could not resolve connection ${connectionId}'s Invoicing adapter to verify 'invoice' ` +
          `support (error=${name}); skipping this issuance rather than risk dispatching to an ` +
          `unresolvable adapter.`,
      );
      return { supported: false };
    }
  }

  /**
   * One-time viability warning: the winning connection carries a `manual`
   * trigger model while OTHER sales-document candidates exist. Routing
   * resolves the winning connection BEFORE the trigger model is read, so a
   * winner set to `manual` silently turns auto-issue off for the entire
   * install — a sibling `auto-on-paid` candidate never gets a look. Warn ONCE
   * per connection so the deliberate choice and the misconfiguration are
   * distinguishable without flooding the log on every qualifying order.
   * PII-clean: connection id + candidate count only.
   */
  private warnOnceIfManualWinnerDisablesInstall(
    triggerModel: InvoiceTriggerModel,
    connectionId: string,
    eligibleCount: number,
    documentKind: SalesDocumentKind,
  ): void {
    if (triggerModel !== 'manual' || eligibleCount < 2) {
      return;
    }
    // Keyed per kind (#3582): a 'both' connection may be manual for one kind only.
    const warnKey = `${connectionId}:${documentKind}`;
    if (this.manualWinnerWarned.has(warnKey)) {
      return;
    }
    this.manualWinnerWarned.add(warnKey);
    this.logger.warn(
      `Winning sales-document connection ${connectionId} has triggerModel=manual for ` +
        `'${documentKind}', so NO connection auto-issues that kind on this install ` +
        `(${eligibleCount} candidates). Routing resolves ` +
        `the winner before the trigger model is read — a sibling candidate set to auto-on-paid is ` +
        `deliberately not consulted. Point the rule or default at the connection that should ` +
        `auto-issue, or leave this one the winner if manual issuing is intended.`,
    );
  }

  /**
   * PII-SAFE per-connection failure log (F9/D11): names ONLY `error.name`,
   * connectionId, `order.id`, and `sourceEventId` (when present).
   * `error.message` is appended ONLY for the allow-listed deterministic,
   * PII-clean errors — never the raw error/payload/buyer.
   */
  private logIssuanceFailure(
    error: unknown,
    connectionId: string,
    orderId: string,
    sourceEventId?: string,
  ): void {
    const name = error instanceof Error ? error.name : 'UnknownError';
    const message =
      error instanceof Error && PII_SAFE_ERROR_NAMES.has(error.name)
        ? error.message
        : undefined;

    this.logger.warn(
      `auto-issue trigger skipped connection: error=${name} connectionId=${connectionId} orderId=${orderId} sourceEventId=${sourceEventId ?? 'n/a'}${message ? ` detail=${message}` : ''}`,
    );
  }

  /**
   * Decide whether the trigger model qualifies for THIS transition
   * (level-evaluated, D3), separating "not yet" from "not without a human"
   * (#2100): `auto-on-paid` / `auto-on-shipped` `proceed` when their condition
   * holds and `waiting` otherwise; `manual` is `blocked`; `batched` (#3583)
   * waits until paid, then is `blocked` as `trigger-model-batched` (the order is
   * queued for its connection's next run) unless this call IS that run, where it
   * proceeds. For `auto-on-shipped` on a non-shipped order
   * it emits the F7/D6 one-time viability warning (keyed by `connectionId`) so a
   * source that never surfaces `'shipped'` is operator-diagnosable. Reused
   * verbatim for BOTH document kinds (#2156) — the trigger-model vocabulary is
   * document-kind-agnostic.
   */
  private evaluateGate(
    order: Order,
    triggerModel: InvoiceTriggerModel,
    connectionId: string,
    inBatchRun = false,
    explicit = false,
  ): TriggerGateOutcome {
    // #4472: an automation step is the instruction to issue now, whatever the trigger model says.
    if (explicit) return { kind: 'proceed' };
    switch (triggerModel) {
      case 'auto-on-paid': {
        // D3 level-evaluated: qualifies iff the order is currently paid. An unpaid
        // order is `waiting`, never `blocked` — the next transition re-evaluates it.
        if (order.paymentStatus === PAYMENT_STATUS.Paid) {
          return { kind: 'proceed' };
        }
        // An order whose source reports NO payment status at all is a different
        // fact from one reporting it unpaid, and the difference is invisible
        // without this (#3365 audit). A connection whose source never populates
        // the field waits for ever: no document, no warehouse release, no stock
        // movement, and nothing written anywhere - because `waiting` is
        // legitimately not a block, so no reason is persisted and no badge
        // renders.
        //
        // That is exactly the shape a shop source was in before it learnt to
        // report `paid`, and it survives for any source whose vocabulary an
        // adapter does not know: a WooCommerce store running a custom
        // order-status plugin, or a PrestaShop state id the shop does not have.
        //
        // Warned ONCE per connection, mirroring the `auto-on-shipped` viability
        // warning twelve lines below, so the silence is diagnosable without
        // per-poll spam. PII-clean: connection id and the absence itself.
        if (order.paymentStatus === undefined && !this.paidViabilityWarned.has(connectionId)) {
          this.paidViabilityWarned.add(connectionId);
          this.logger.warn(
            `auto-on-paid connection has seen an order whose source reports NO payment status: ` +
              `connectionId=${connectionId}. If this source never populates it, the connection ` +
              `will never auto-issue - and because an unpaid order is 'waiting' rather than ` +
              `blocked, nothing else will say so.`,
          );
        }
        return { kind: 'waiting' };
      }
      case 'auto-on-shipped':
        // D6: honored only where the source surfaces 'shipped' inbound.
        if (order.status === 'shipped') {
          return { kind: 'proceed' };
        }
        // F7: a non-`shipped` order on an `auto-on-shipped` connection is the
        // signal that the source may never emit `'shipped'`. Warn ONCE per
        // connection (PII-clean: connectionId + observed status only) so the
        // silent no-issue is diagnosable without per-poll log spam.
        if (!this.shippedViabilityWarned.has(connectionId)) {
          this.shippedViabilityWarned.add(connectionId);
          this.logger.warn(
            `auto-on-shipped connection has not yet seen a 'shipped' order: connectionId=${connectionId} observedStatus=${order.status}. ` +
              `If the source never surfaces 'shipped' inbound, this connection will never auto-issue (D6).`,
          );
        }
        // `waiting`, not `blocked`, even though the F7 warning above suspects the
        // source may never emit 'shipped': from THIS order's point of view the
        // condition is simply unmet, and the misconfiguration it hints at is a
        // connection-level fact the one-time warning already carries.
        return { kind: 'waiting' };
      case 'manual':
        // A deliberate operator setting, not a fault — but still a block: no
        // invoice will ever be issued for this order without a human acting.
        // ADR-041 lists it in `SalesDocumentGateBlockReasonValues`, so the fact is
        // recorded; rendering keeps it quiet (neutral tone, alongside the
        // "Issue invoice" affordance rather than in place of it).
        return { kind: 'blocked', reason: BLOCK_REASON_BY_TRIGGER_MODEL.manual };
      case 'batched':
        // #3583. Batching changes WHEN a document is issued, never whether the
        // order qualifies: it qualifies when paid, exactly as `auto-on-paid`
        // (M15 note 11), so an unpaid order is only `waiting` and is never queued.
        if (order.paymentStatus !== PAYMENT_STATUS.Paid) {
          return { kind: 'waiting' };
        }
        // Inside this connection's own run the order goes out through the SAME
        // enqueue and the SAME idempotency key as an auto-issued one. Anywhere
        // else it is queued: a `blocked` carrying the batched reason, which the
        // attention count deliberately leaves out and which the caller persists
        // with its target so the run can find it.
        return inBatchRun
          ? { kind: 'proceed' }
          : { kind: 'blocked', reason: BLOCK_REASON_BY_TRIGGER_MODEL.batched };
    }
  }

  /**
   * The block to report for a trigger-model gate outcome. A batched block names
   * the connection and kind it is queued for (#3583); the other reasons stay as
   * they were, so nothing new is persisted for them.
   */
  private blockFromGate(
    reason: SalesDocumentGateBlockReason,
    connectionId: string,
    documentKind: SalesDocumentKind,
  ): SalesDocumentBlock {
    return reason === BLOCK_REASON_BY_TRIGGER_MODEL.batched
      ? { reason, connectionId, documentKind }
      : { reason };
  }

  /**
   * Compose the SERIALIZABLE `invoicing.issue` payload (plain buyer shape, no
   * `BuyerProfile` class — #12) from the clean `Order`, threading the SAME
   * `idempotencyKey` into `payload.idempotencyKey` (F4). May surface
   * `InvalidBuyerProfileError` / `UnsupportedPriceTreatmentError` from the mapper.
   */
  private composeInvoicePayload(
    order: Order,
    invoicingConnectionId: string,
    idempotencyKey: string,
    triggerModel: InvoiceTriggerModel,
    sourceConnectionId: string,
    sourceEventId?: string,
    shippingLineName?: string,
    sourcePlatformType?: string,
    taxRateEra?: string | null,
    buyerTaxId?: string | null,
    deliveryLine?: ResolvedDeliveryLine,
    giftSettings?: GiftDocumentSettings,
    acceptsZeroValueLine?: boolean,
    bundleDocument?: BundleDocumentPresentation,
  ): InvoicingIssuePayloadV1 {
    // The mapper owns the neutral Order->command rules and may surface
    // InvalidBuyerProfileError / UnsupportedPriceTreatmentError (both PII-clean).
    // #1562: thread the operator's per-connection shipping-line label into the
    // mapper's gross shipping line. Country-agnostic (ADR-026) - core forwards
    // an opaque operator string, never a language it chose. The worker replays
    // `payload.lines` verbatim, so the label MUST be baked here, where the
    // Connection is in hand; a blank/absent value defers to the mapper's neutral
    // `SHIPPING_LINE_NAME` default.
    // #3224, ADR-073 decision 1 - the invoice half of what #3187 did for the
    // receipt. The persisted three-state column decodes to a real number, to a
    // positively-asserted "has none" (`null`), or to "not asserted"
    // (`undefined`); only the first is a tax id to send, and the other two both
    // mean the same thing to the mapper, which reads `null`/absent as B2C.
    //
    // The identifier is handed over UNTAGGED. `order_records.buyerTaxId` stores
    // a bare number, and minting a `scheme` here would make core name a
    // country's identifier system - the one thing ADR-073 decision 1 forbids,
    // and its Alternatives section rejects a per-connection default by name.
    // Whichever adapter issues the document tags it for its own market.
    const decodedBuyerTaxId = decodeBuyerTaxIdColumn(buyerTaxId);
    // Trimmed, and stamped only when something survives. `decodeBuyerTaxIdColumn`
    // maps an EMPTY column to `null`, but a whitespace-only one decodes to the
    // blank string itself - so without this an adapter would receive
    // `{ value: '   ' }` and, because an untagged identifier is read as domestic
    // (#3224), file a blank tax number on a real document. `encodeBuyerTaxIdColumn`
    // makes that column unreachable through the ordinary write path; core still
    // does not hand a downstream adapter a value it has not confirmed.
    const buyerTaxNumber =
      typeof decodedBuyerTaxId === 'string' ? decodedBuyerTaxId.trim() : '';
    const command = toIssueInvoiceCommand({
      order,
      connectionId: invoicingConnectionId,
      idempotencyKey,
      shippingLineName,
      deliveryLine,
      ...giftSettings,
      acceptsZeroValueLine,
      bundleDocument,
      taxRateEra,
      buyerTaxId: buyerTaxNumber.length > 0 ? { value: buyerTaxNumber } : null,
    });

    // #12: flatten the BuyerProfile class into the PLAIN, jsonb-safe field-set.
    const payload: InvoicingIssuePayloadV1 = {
      schemaVersion: 1,
      connectionId: invoicingConnectionId,
      orderId: command.orderId,
      idempotencyKey,
      currency: command.currency,
      lines: command.lines,
      buyer: {
        name: command.buyer.name,
        taxId: command.buyer.taxId,
        address: command.buyer.address,
        type: command.buyer.type,
        email: command.buyer.email,
        ...(command.buyer.isPublicSectorEntity !== undefined
          ? { isPublicSectorEntity: command.buyer.isPublicSectorEntity }
          : {}),
        ...(command.buyer.isTaxGroupMember !== undefined
          ? { isTaxGroupMember: command.buyer.isTaxGroupMember }
          : {}),
      },
      sourceConnectionId,
      trigger: triggerModel,
      // #3188 - the RAW three-state column, not the decoded/trimmed number the
      // command carries: the record freezes which of the two ABSENCES this
      // order is in, and trimming has already collapsed them above.
      buyerTaxIdAssertion: buyerTaxId ?? null,
    };

    if (command.documentType !== undefined) {
      payload.documentType = command.documentType;
    }
    // #1525: without this the field-by-field flatten silently drops the sale
    // date and the auto-issued document loses its P_6 counterpart.
    if (command.saleDate !== undefined) {
      payload.saleDate = command.saleDate;
    }
    if (command.saleInstant !== undefined) {
      payload.saleInstant = command.saleInstant.toISOString();
    }
    if (sourceEventId !== undefined) {
      payload.sourceEventId = sourceEventId;
    }
    // #1694: carry the resolved order-origin platformType so the worker can
    // thread it onto the command's `source` numbering axis.
    if (sourcePlatformType !== undefined && sourcePlatformType.trim().length > 0) {
      payload.source = sourcePlatformType;
    }
    // #2245 review: a pre-rollout order is exempt from the write-path tax-rate
    // guard, and the worker is where that guard runs - so the marker has to
    // survive the hop. Without it the gate would let the order through and the
    // handler would refuse it, which is worse than either answer alone.
    if (command.taxRateEra !== undefined && command.taxRateEra !== null) {
      payload.taxRateEra = command.taxRateEra;
    }

    return payload;
  }

  /**
   * Compose the SERIALIZABLE `fiscalization.register` payload (#2156) from the
   * clean `Order`, via the fiscalization context's own
   * `toRegisterTransactionCommand` mapper. May surface `InvalidFiscalLineError`
   * / `UnsupportedFiscalPriceTreatmentError` (both PII-clean, cite only the
   * order id).
   *
   * `toRegisterTransactionCommand` is required LAZILY, not via a top-level
   * import, for the same reason `InvoiceService.resolveFiscalRegistrationService`
   * does (see that file's doc comment): this file is exported from
   * `@openlinker/core/invoicing`'s barrel BEFORE `InvoicingModule` itself, so a
   * top-level `import ... from '@openlinker/core/fiscalization'` here forces
   * fiscalization's barrel to load mid-way through invoicing's own barrel load
   * — and `fiscalization.module.ts`'s own `import { InvoicingModule } from
   * '@openlinker/core/invoicing'` then lands on invoicing's still-partially
   * -populated exports, capturing `undefined` into `FiscalizationModule`'s
   * `imports` array permanently and crashing `apps/api` / `apps/worker` boot.
   * Deferring the require to call time (well after both barrels have fully
   * loaded via `app.module.ts`'s own top-level imports) breaks the cycle.
   */
  private composeFiscalReceiptPayload(
    order: Order,
    connection: Connection,
    idempotencyKey: string,
    sourceConnectionId: string,
    sourceEventId?: string,
    taxRateEra?: string | null,
    buyerTaxId?: string | null,
    deliveryLine?: ResolvedDeliveryLine,
    giftSettings?: GiftDocumentSettings,
    acceptsZeroValueLine?: boolean,
    bundleDocument?: BundleDocumentPresentation,
  ): FiscalizationRegisterPayloadV1 {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires -- lazy require needed to break a CommonJS barrel-load cycle with `@openlinker/core/fiscalization` (see the doc comment above)
    const fiscalization = require('@openlinker/core/fiscalization') as {
      toRegisterTransactionCommand: typeof ToRegisterTransactionCommandType;
      toFiscalizationRegisterPayload: typeof ToFiscalizationRegisterPayloadType;
    };
    const { toRegisterTransactionCommand, toFiscalizationRegisterPayload } = fiscalization;
    const command = toRegisterTransactionCommand({
      order,
      connectionId: connection.id,
      idempotencyKey,
      shippingLineName: this.readShippingLineName(connection),
      deliveryLine,
      ...giftSettings,
      acceptsZeroValueLine,
      bundleDocument,
      taxRateEra,
      // #3187, ADR-073 decision 1 — the persisted three-state column; the
      // mapper decodes it and stamps the command only when there is a real
      // number to send.
      buyerTaxId,
    });

    return toFiscalizationRegisterPayload(command, {
      sourceConnectionId,
      ...(sourceEventId !== undefined ? { sourceEventId } : {}),
    });
  }

  /**
   * The exactly-once key, resolved through the fiscalization context's own
   * definition rather than restated here (#2525). Lazily required for the same
   * CommonJS barrel-cycle reason `composeFiscalReceiptPayload` documents.
   */
  private fiscalRegistrationKey(connectionId: string, orderId: string): string {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires -- lazy require needed to break a CommonJS barrel-load cycle with `@openlinker/core/fiscalization`
    const { fiscalRegistrationIdempotencyKey } = require('@openlinker/core/fiscalization') as {
      fiscalRegistrationIdempotencyKey: typeof FiscalRegistrationIdempotencyKeyType;
    };
    return fiscalRegistrationIdempotencyKey(connectionId, orderId);
  }


  /**
   * Read the connection's optional operator-supplied shipping-line label
   * (#1562), narrowed via the shared {@link normalizeShippingLineName} coercion
   * so this reader and the HTTP controller's cannot drift. Reused verbatim for
   * both document kinds — see the file-level docstring point 4.
   */
  private readShippingLineName(connection: Connection): string | undefined {
    return normalizeShippingLineName(connection.config.invoicing?.shippingLineName);
  }

  /**
   * Load the order-source connection once (#1694, #3905). Best-effort: a lookup
   * failure returns `null` and the callers degrade - no per-source numbering
   * axis, and the delivery line falls back to the legacy name - rather than
   * breaking issuance.
   */
  private async loadSourceConnection(sourceConnectionId: string): Promise<Connection | null> {
    try {
      // A port that answers with nothing is the same as no connection, never a
      // value to dereference.
      return (await this.connectionPort.get(sourceConnectionId)) ?? null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Source connection lookup failed for connection ${sourceConnectionId}; ` +
          `per-source numbering axis and delivery settings not applied: ${message}`,
      );
      return null;
    }
  }

  /**
   * The connection override plus the OpenLinker-wide default (#3941). A failed
   * read of the default falls back to the code default: it must never break an
   * issuance.
   */
  private async resolveGiftDocumentSettings(config: unknown): Promise<GiftDocumentSettings> {
    try {
      const { form, unitPrice } = await this.salesDocumentSettings.getGiftDocumentForm();
      return readGiftDocumentSettings(config, form, unitPrice);
    } catch (error) {
      this.logger.warn(
        `Gift default lookup failed; the code default form applies, which may differ from the ` +
          `operator's saved setting: ${error instanceof Error ? error.message : String(error)}`,
      );
      return readGiftDocumentSettings(config, DEFAULT_GIFT_LINE_FORM);
    }
  }

  /** The source connection's neutral `platformType` for the numbering axis (#1694). */
  private platformTypeOf(sourceConnection: Connection | null): string | undefined {
    const platformType = sourceConnection?.platformType.trim();
    return platformType !== undefined && platformType.length > 0 ? platformType : undefined;
  }

  /**
   * Resolve the delivery line for this order (#3905, ADR-082): the source
   * connection's per-country settings, then the invoicing connection's legacy
   * name, then the neutral default.
   */
  private resolveDeliveryLineFor(
    order: Order,
    sourceConnection: Connection | null,
    invoicingConnection: Connection,
  ): ResolvedDeliveryLine {
    return resolveDeliveryLine(
      sourceConnection !== null ? readDeliveryOnDocuments(sourceConnection.config) : null,
      {
        countryIso2: order.shippingAddress?.country,
        methodId: order.shipping?.methodId,
        legacyName: this.readShippingLineName(invoicingConnection),
      },
    );
  }

}

/**
 * Turn a line-vs-total refusal into the PII-FREE `detail` the operator reads
 * beside the block badge (#3365).
 *
 * The message these errors carry is composed entirely from the order id, two
 * amounts and, where the adapter reported one, the discount that explains the
 * gap (`describeDiscountCause`) - ids, numbers and neutral vocabulary, which is
 * exactly what `SalesDocumentBlock.detail` permits. It carries no buyer data
 * and no provider error text; both errors are already on this class's
 * `PII_SAFE_ERROR_NAMES` allow-list for the same reason.
 *
 * Truncated because `detail` reaches a badge rather than a log, and a sentence
 * an operator cannot finish reading is not a better answer than a short one.
 */
function describeLineTotalMismatch(error: Error): string {
  const message = error.message.trim();
  return message.length > LINE_TOTAL_MISMATCH_DETAIL_MAX
    ? `${message.slice(0, LINE_TOTAL_MISMATCH_DETAIL_MAX - 1)}\u2026`
    : message;
}

const LINE_TOTAL_MISMATCH_DETAIL_MAX = 400;

/**
 * Recognise the fiscal twin of `InvalidInvoiceLineError` by NAME.
 *
 * `InvalidFiscalLineError` lives in `@openlinker/core/fiscalization`, and this
 * service already reaches that context only through a lazy `ModuleRef` so the
 * module graph stays acyclic (`fiscalization` imports `invoicing`, never the
 * reverse). A top-level `import` for an `instanceof` would reverse that edge
 * for one error class.
 *
 * Narrowing by name is weaker than `instanceof` and the weakness is bounded:
 * the worst case is that a same-named error from elsewhere is reported as a
 * line-total mismatch, which is a mislabelled block rather than a missed one -
 * and the class is already on this file's `PII_SAFE_ERROR_NAMES` allow-list by
 * the same name, so the two agree.
 */
function isFiscalLineError(error: unknown): error is Error {
  return error instanceof Error && error.name === 'InvalidFiscalLineError';
}
