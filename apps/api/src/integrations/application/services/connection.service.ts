/**
 * Connection Service
 *
 * Application service for connection management operations. Wraps the
 * ConnectionPort from core library with validation and error handling.
 * Converts domain exceptions to HTTP exceptions where appropriate.
 *
 * @module apps/api/src/integrations/application/services
 * @implements {IConnectionService}
 * @see {@link IConnectionService} for the interface
 * @see {@link ConnectionPort} for the core port
 */
import {
  ConnectionsOfDifferentSalesSpacesError,
  SALES_SPACES_SERVICE_TOKEN,
  ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import {
  validateDeliveryOnDocumentsShape,
  validateGiftOnDocumentsShape,
} from '@openlinker/core/sales-documents';
import {
  PAYMENT_METHOD,
  PAYMENT_METHOD_MAP_CONFIG_KEY,
  findPaymentMethodMapKeyCollisions,
  isPaymentMethod,
  normalizeSourcePaymentMethodKey,
  ONE_SHOP_ORDER_DESTINATION,
  isOrderShop,
  ORDER_DESTINATION_CONFIG_KEY,
} from '@openlinker/core/orders';
import {
  BadRequestException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { ApiErrorParams, KnownApiErrorCode } from '@openlinker/shared/errors';
import { randomUUID } from 'node:crypto';
import type {
  ConnectionUpdateResult,
  IConnectionService,
} from '../interfaces/connection.service.interface';
import { resolveReceiptLineNameLimit } from './resolve-receipt-line-name-limit';
import {
  GENERIC_FIELD_CODE,
  toConfigShapeErrorBody,
  VALIDATION_FAILED,
} from './connection-shape-error-body';
import type { ConnectionConfigRule } from './connection-errors.types';
import {
  IServiceChoicesService,
  SERVICE_CHOICES_SERVICE_TOKEN,
} from '../interfaces/service-choices.service.interface';
import {
  allowedValues,
  capabilitiesUnsupported,
  connectionConfigInvalid,
  connectionNotFound,
  credentialsInputAmbiguous,
  providerRejected,
  stockLocationOverrideInvalid,
} from './connection-errors';
import { codedHttpError } from '../../../common/errors/coded-http.exception';
import { hasMasterAndPublisher, masterPublisherConflictError, publisherRole } from './connection-capability-rules';
import type {
  ConnectionCreateInput,
  ConnectionUpdateInput,
  OrderImportRequest,
  OrderSyncRestartResult,
} from '../interfaces/connection.service.types';
import type {
  Connection,
  ConnectionConfig,
  ConnectionFilters,
  ConnectionReferrer,
} from '@openlinker/core/identifier-mapping';
import {
  AutoDispatchTriggerValues,
  isAutoDispatchTrigger,
  ConnectionPort,
  CONNECTION_PORT_TOKEN,
  ConnectionNotFoundException,
  FULFILMENT_OWNED_BY_DESTINATION_CONFIG_KEY,
  isPresentButInvalidFulfilmentOwnedByDestination,
  CATALOGUE_MODE_CONFIG_KEY,
  CatalogueModeValues,
  isPresentButInvalidCatalogueMode,
  SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY,
  isPresentButInvalidSendUnmappedAttributes,
  CatalogueStreamStatusValues,
  describeInvalidCatalogueStream,
  readCatalogueStream,
  readCatalogueMode,
  describeInvalidPaymentWritebackConfig,
  PaymentWritebackModeValues,
  ConnectionInUseException,
  BUYER_EMAILS_CONFIG_KEY,
  BUYER_EMAIL_ADDRESSES_MAX,
  BUYER_EMAIL_ADDRESS_LABEL_MAX,
  buyerEmailChannelKindOf,
  MarketplaceBuyerEmailTemplateValues,
  isBuyerEmailTemplate,
  isSingleEmailAddress,
  readBuyerEmailsConfig,
  findBuyerDataRetentionConfigIssue,
  isSalesAccount,
} from '@openlinker/core/identifier-mapping';
import type {
  AdapterMetadata,
  ConnectionTestResult,
  ConnectionTestOutcome,
  WebhookProvisioningResult,
} from '@openlinker/core/integrations';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
  ICredentialsService,
  CREDENTIALS_SERVICE_TOKEN,
  ConnectionTesterRegistryService,
  CONNECTION_TESTER_REGISTRY_TOKEN,
  CREDENTIALS_RESOLVER_TOKEN,
  CredentialsResolverPort,
  WebhookProvisioningRegistryService,
  WEBHOOK_PROVISIONING_REGISTRY_TOKEN,
  ConnectionConfigShapeValidatorRegistryService,
  CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  ConnectionCredentialsShapeValidatorRegistryService,
  CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  ConnectionCredentialsRewriterRegistryService,
  CONNECTION_CREDENTIALS_REWRITER_REGISTRY_TOKEN,
  ConnectionArchiveHookRegistryService,
  CONNECTION_ARCHIVE_HOOK_REGISTRY_TOKEN,
  InvalidConnectionConfigException,
  InvalidCredentialsShapeException,
  ConnectionCredentialsRewriteException,
  resolveRequiresCredentials,
  resolveArchivable,
  resolveConnectionTestOutcome,
} from '@openlinker/core/integrations';
import {
  SYNC_LOCK_TOKEN,
  type OrderSyncStart,
  type SyncJobRequest,
  type SyncLockPort,
  buildOrdersImportRequest,
  generateOrdersImportNonce,
} from '@openlinker/core/sync';
import {
  JobEnqueuePort,
  JOB_ENQUEUE_TOKEN,
  ISyncCursorsService,
  SYNC_CURSORS_SERVICE_TOKEN,
  ISyncJobsService,
  SYNC_JOBS_SERVICE_TOKEN,
  jobTypesToDiscardOnCapabilityOff,
  ORDER_SYNC_START_CURSOR_KEY,
  OrderSyncStartModeValues,
  describeInvalidOrderSyncStartDate,
  resolveOrderSyncStartModes,
  serializeOrderSyncStart,
} from '@openlinker/core/sync';
import { parseAuthorityConfig } from '@openlinker/core/fulfillment-authority';
import { describeInvalidTriggerModels, resolveTriggerModelForKind } from '@openlinker/core/invoicing';
import { describeInvalidBatchSchedules } from '@openlinker/core/sales-documents';
import { ILocationService, LOCATION_SERVICE_TOKEN } from '@openlinker/core/inventory';
import { IDestinationTaxonomyService } from '@openlinker/core/listings';
import { DESTINATION_TAXONOMY_SERVICE_TOKEN } from '@openlinker/core/listings';
import { Inject } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { HTTP_TRANSPORT_FACTORY_TOKEN } from '@openlinker/plugin-sdk';
// Non-type-only import: HttpTransportFactoryPort is the type of a
// constructor parameter on an @Injectable() class, and
// `emitDecoratorMetadata` requires a non-erased reference (mirrors the
// RateLimitStatusService convention).
import { HttpTransportFactoryPort } from '@openlinker/shared/http';

/**
 * Machine-readable code for a `config.stockLocationOverride` 400 (#3206/#3207
 * review). The message is prose the backend is free to reword; the FE mapping
 * in `EditConnectionForm.onSubmit` must branch on THIS, not on
 * `error.message.includes(...)`, or a rewording silently reverts the
 * field-level error to the generic banner. Mirrored verbatim in
 * `apps/web/src/features/connections/lib/stock-location-override-error.ts` —
 * the `ORDER_ALREADY_ON_HOLD` / `HOLD_ALREADY_RELEASED` precedent (#2341).
 */
export const STOCK_LOCATION_OVERRIDE_INVALID_ERROR_CODE: KnownApiErrorCode =
  'STOCK_LOCATION_OVERRIDE_INVALID';

/**
 * Machine-readable code for the #2407 refusal to enable routing with no active
 * inventory location (#3457). Same shape and same reason as
 * `STOCK_LOCATION_OVERRIDE_INVALID_ERROR_CODE`: the OMS onboarding wizard maps
 * this 400 to an inline remedy and must not match on the message. Mirrored in
 * `apps/web/src/features/oms-onboarding/lib/routing-requires-location-error.ts`.
 */
export const ROUTING_REQUIRES_ACTIVE_LOCATION_ERROR_CODE: KnownApiErrorCode =
  'ROUTING_REQUIRES_ACTIVE_LOCATION';

@Injectable()
export class ConnectionService implements IConnectionService {
  /** Long enough for a restart's three writes, short enough that a crash frees the poll quickly. */
  private static readonly RESTART_LOCK_TTL_MS = 30_000;
  private readonly logger = new Logger(ConnectionService.name);
  private readonly legacyMasterPublisherWarned = new Set<string>();

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
    @Inject(CREDENTIALS_SERVICE_TOKEN)
    private readonly credentials: ICredentialsService,
    @Inject(CONNECTION_TESTER_REGISTRY_TOKEN)
    private readonly connectionTesterRegistry: ConnectionTesterRegistryService,
    @Inject(WEBHOOK_PROVISIONING_REGISTRY_TOKEN)
    private readonly webhookProvisioningRegistry: WebhookProvisioningRegistryService,
    @Inject(CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN)
    private readonly connectionConfigShapeValidatorRegistry: ConnectionConfigShapeValidatorRegistryService,
    @Inject(CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN)
    private readonly connectionCredentialsShapeValidatorRegistry: ConnectionCredentialsShapeValidatorRegistryService,
    @Inject(CONNECTION_CREDENTIALS_REWRITER_REGISTRY_TOKEN)
    private readonly connectionCredentialsRewriterRegistry: ConnectionCredentialsRewriterRegistryService,
    @Inject(CREDENTIALS_RESOLVER_TOKEN)
    private readonly credentialsResolver: CredentialsResolverPort,
    @Inject(HTTP_TRANSPORT_FACTORY_TOKEN)
    private readonly httpTransportFactory: HttpTransportFactoryPort,
    @Inject(DESTINATION_TAXONOMY_SERVICE_TOKEN)
    private readonly destinationTaxonomy: IDestinationTaxonomyService,
    @Inject(LOCATION_SERVICE_TOKEN)
    private readonly locations: ILocationService,
    @Inject(CONNECTION_ARCHIVE_HOOK_REGISTRY_TOKEN)
    private readonly connectionArchiveHookRegistry: ConnectionArchiveHookRegistryService,
    // #4228: where the one-shot order-sync start choice is stored.
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly syncCursors: ISyncCursorsService,
    // #4228: the order poll's own lock, taken by a restart so it cannot race a
    // poll that is reading the cursor it is about to delete.
    @Inject(SYNC_LOCK_TOKEN)
    private readonly lock: SyncLockPort,
    // #4460: a capability switched off takes its queued scheduled jobs with it.
    @Inject(SYNC_JOBS_SERVICE_TOKEN)
    private readonly syncJobs: ISyncJobsService,
    // #4670: whose connection it is.
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService,
    // #4674: a new connection may be the only answer to an open choice.
    @Inject(SERVICE_CHOICES_SERVICE_TOKEN)
    private readonly serviceChoices: IServiceChoicesService
  ) {}

  /**
   * Refuse an order-sync start choice the connection cannot honour (#4228).
   * Always a 400: a choice silently dropped would import the wrong history for
   * a shop that may already hold thousands of orders. The supported modes come
   * from the adapter's STATIC declaration, because an OAuth connection has no
   * credentials, and so no adapter instance, until the callback.
   */
  private assertOrderSyncStart(
    start: OrderSyncStart,
    declaredModes: AdapterMetadata['orderSyncStartModes'],
    enabledCapabilities: readonly string[],
    windowImport: boolean
  ): void {
    const field = 'orderSyncStart';
    if (!OrderSyncStartModeValues.includes(start.mode)) {
      throw connectionConfigInvalid(
        `${field}.mode`,
        'one-of',
        `${field}.mode must be one of ${OrderSyncStartModeValues.join(', ')}`,
        { allowed: allowedValues(OrderSyncStartModeValues) }
      );
    }
    if (!enabledCapabilities.includes('OrderSource')) {
      throw connectionConfigInvalid(
        field,
        'required-with',
        `${field} needs the OrderSource capability: this connection does not import orders`,
        { with: 'OrderSource' }
      );
    }
    const modes = resolveOrderSyncStartModes(declaredModes);
    if (!modes.includes(start.mode)) {
      throw connectionConfigInvalid(
        `${field}.mode`,
        'one-of',
        `${field}.mode "${start.mode}" is not supported by this adapter. Supported: ${modes.join(', ')}`,
        { allowed: allowedValues(modes) }
      );
    }
    if (start.mode !== 'now' && start.order === 'newest-first' && !windowImport) {
      throw connectionConfigInvalid(
        `${field}.order`,
        'one-of',
        `${field}.order "newest-first" is not supported by this adapter. Supported: oldest-first`,
        { allowed: allowedValues(['oldest-first']) }
      );
    }
    if (start.mode === 'from') {
      const problem = describeInvalidOrderSyncStartDate(start.from, new Date());
      if (problem !== null) {
        throw connectionConfigInvalid(`${field}.from`, 'range', problem);
      }
    }
  }

  /**
   * Refuse to switch fulfilment routing ON while no active inventory location
   * exists (#2407, REVIEW D3).
   *
   * Routing against zero locations makes every line unfulfillable, so the
   * feature reads as broken when it is merely unconfigured. The refusal names
   * the remedy instead.
   *
   * **Enablement is decided from CONFIG, never from a capability list.** A2
   * (`sourcing`) is `capability: 'config-only'` and `FulfillmentRouter` is
   * deliberately absent from `CoreCapabilityValues`, because a connection's
   * `enabledCapabilities` is stamped at create and never retro-filled (#2085).
   * The already-shipped `parseAuthorityConfig` is the reader; nothing here
   * coerces config itself, and nothing is added to any capability list.
   *
   * **A malformed config fails to MATCH rather than throwing** — that falls out
   * of reusing the coercer, whose unrecognised-shape default is the frozen
   * `UNHELD` claim. An install that never opted in is byte-identical to before.
   *
   * **Fires only on the `false -> true` transition, compared against the
   * PERSISTED config** (the `enqueueInitialTaxonomySync` rule one method down).
   * A connection that already carries the claim must not have an unrelated
   * patch refused because the location table happens to be empty — that would
   * punish an operator for a state this guard already let through.
   *
   * **This is enable-time only and is not an invariant.** `deleteLocation` and
   * `updateLocation({status:'inactive'})` can both take an already-enabled
   * connection back to zero active locations. Enforcing it there would put a
   * routing rule inside the inventory context and open a cross-context edge
   * ADR-053 forbids; the degenerate state is safe (no holder means today's
   * untouched all-destinations fan-out), so it is REPORTED by the connection's
   * routing-readiness panel rather than enforced here.
   *
   * The check short-circuits on the claim before reading the database, so a
   * connection with no A2 claim performs no extra query at all.
   */
  private async assertRouterEnablementPreconditions(
    nextConfig: unknown,
    previousConfig: unknown
  ): Promise<void> {
    const claimed = parseAuthorityConfig(nextConfig, 'sourcing').enabled;
    if (!claimed) {
      return;
    }
    const alreadyClaimed = parseAuthorityConfig(previousConfig, 'sourcing').enabled;
    if (alreadyClaimed) {
      return;
    }

    if ((await this.locations.countActiveLocations()) === 0) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        ROUTING_REQUIRES_ACTIVE_LOCATION_ERROR_CODE,
        'Fulfilment routing cannot be enabled until at least one active inventory location exists. ' +
          "Create one first — the connection's routing readiness panel offers a default, " +
          'or POST /inventory/locations.',
        undefined,
        // Kept for clients that branch on `error` (#2407).
        { error: ROUTING_REQUIRES_ACTIVE_LOCATION_ERROR_CODE }
      );
    }
  }

  /**
   * #3554 - validate `config.buyerEmails`. Shape and sender addresses are checked
   * on every write; the channel rule (a marketplace may not enable
   * `order-confirmed`) only on the TRANSITION against the persisted config, so
   * an unrelated patch is not refused for a state this guard once let through.
   * The channel comes from `buyerEmailChannelKindOf`, the same rule the send
   * gate applies, so the two cannot disagree about a connection.
   */
  private validateBuyerEmailsConfig(
    config: Record<string, unknown>,
    capabilities: readonly string[],
    persistedConfig: Record<string, unknown> | undefined
  ): void {
    const raw = config[BUYER_EMAILS_CONFIG_KEY];
    if (raw === undefined || raw === null) {
      return;
    }
    const root = `config.${BUYER_EMAILS_CONFIG_KEY}`;
    const fail = (
      field: string,
      rule: ConnectionConfigRule,
      message: string,
      bounds?: ApiErrorParams
    ): never => {
      throw connectionConfigInvalid(field, rule, `${root}: ${message}`, bounds);
    };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(root, 'object', 'must be an object');
    }
    const body = raw as Record<string, unknown>;
    if (typeof body.enabled !== 'boolean') {
      return fail(`${root}.enabled`, 'boolean', 'enabled must be true or false');
    }
    // #4472: the connection's default mailbox. Its existence is not checked here
    // (integrations does not depend on mailer); a stale id resolves to "not sent".
    if (
      body.mailboxId !== undefined &&
      body.mailboxId !== null &&
      (typeof body.mailboxId !== 'string' || body.mailboxId.length === 0)
    ) {
      return fail(`${root}.mailboxId`, 'string', 'mailboxId must be a mailbox id');
    }
    // #4472: the connection's extra sender addresses, each a mailbox and a name.
    if (body.addresses !== undefined && body.addresses !== null) {
      if (!Array.isArray(body.addresses)) {
        return fail(`${root}.addresses`, 'array', 'addresses must be a list');
      }
      if (body.addresses.length > BUYER_EMAIL_ADDRESSES_MAX) {
        return fail(`${root}.addresses`, 'max-items', `at most ${BUYER_EMAIL_ADDRESSES_MAX} addresses`, {
          max: BUYER_EMAIL_ADDRESSES_MAX,
        });
      }
      const seen = new Set<string>();
      for (const [index, entry] of (body.addresses as unknown[]).entries()) {
        const at = `${root}.addresses.${index}`;
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          return fail(at, 'object', 'each address must be an object');
        }
        const { mailboxId, label } = entry as Record<string, unknown>;
        if (typeof mailboxId !== 'string' || mailboxId.length === 0) {
          return fail(`${at}.mailboxId`, 'string', 'mailboxId must be a mailbox id');
        }
        if (seen.has(mailboxId) || mailboxId === body.mailboxId) {
          return fail(`${at}.mailboxId`, 'unique', 'each mailbox may be listed once per connection');
        }
        seen.add(mailboxId);
        if (
          typeof label !== 'string' ||
          label.trim().length === 0 ||
          label.trim().length > BUYER_EMAIL_ADDRESS_LABEL_MAX
        ) {
          return fail(`${at}.label`, 'string', `label must be 1 to ${BUYER_EMAIL_ADDRESS_LABEL_MAX} characters`, {
            max: BUYER_EMAIL_ADDRESS_LABEL_MAX,
          });
        }
      }
    }
    const templates = body.templates ?? {};
    if (typeof templates !== 'object' || templates === null || Array.isArray(templates)) {
      return fail(`${root}.templates`, 'object', 'templates must be an object');
    }
    const previous = readBuyerEmailsConfig(persistedConfig);
    const isMarketplace = buyerEmailChannelKindOf(capabilities) === 'marketplace';
    for (const [key, value] of Object.entries(templates)) {
      if (!isBuyerEmailTemplate(key)) {
        return fail(`${root}.templates.${key}`, 'known-template', `unknown template "${key}"`, {
          template: key,
        });
      }
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return fail(`${root}.templates.${key}`, 'object', `template "${key}" must be an object`);
      }
      const template = value as Record<string, unknown>;
      for (const field of ['replyTo'] as const) {
        const address = template[field];
        if (address !== undefined && address !== null && !isSingleEmailAddress(address)) {
          return fail(
            `${root}.templates.${key}.${field}`,
            'email',
            `${field} of "${key}" must be a single email address`
          );
        }
      }
      const newlyEnabled = template.enabled === true && previous.templates[key]?.enabled !== true;
      if (
        newlyEnabled &&
        isMarketplace &&
        !(MarketplaceBuyerEmailTemplateValues as readonly string[]).includes(key)
      ) {
        return fail(
          `${root}.templates.${key}.enabled`,
          'shop-only-template',
          `"${key}" is sent by a shop; a marketplace connection can enable only ` +
            `${MarketplaceBuyerEmailTemplateValues.join(', ')}. Enable it on the shop connection instead.`,
          { template: key, allowed: allowedValues(MarketplaceBuyerEmailTemplateValues) }
        );
      }
    }
  }

  /**
   * Advisory authority guard (#1498): a connection must not have both
   * `InventoryMaster` and `OfferManager` enabled — the inventory master is
   * the source of truth for stock, so it must never also be a stock
   * write-back target (the write would echo the master back at itself,
   * last-write-wins). This connection-management check is advisory; the
   * authoritative runtime guard is `IntegrationsService.getCapabilityAdapter`
   * throwing `CapabilityNotEnabledException` at execution time. A capability
   * flip between a job's enqueue and its run (the fan-out's own eligibility
   * check runs at enqueue time, not execution time) therefore fails that job
   * cleanly instead of writing back to the master.
   */
  private assertNoWriteBackAuthorityConflict(enabledCapabilities: string[]): void {
    if (
      enabledCapabilities.includes('InventoryMaster') &&
      enabledCapabilities.includes('OfferManager')
    ) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CONNECTION_CAPABILITIES_CONFLICT',
        'InventoryMaster and OfferManager cannot both be enabled on the same connection: ' +
          'the inventory master is the stock source of truth and must not be a stock ' +
          'write-back target. Disable InventoryMaster before enabling OfferManager (or vice versa).',
        { capabilities: 'InventoryMaster, OfferManager' }
      );
    }
  }

  /**
   * A connection saved before the #3985 rule can still hold both capabilities;
   * updates deliberately allow it, so make it findable in the logs (once per
   * process per connection, to keep a hot read path quiet).
   */
  private warnOnLegacyMasterPublisher(connection: Connection): void {
    const caps = connection.enabledCapabilities ?? [];
    if (!caps.includes('ProductMaster') || !caps.includes('ProductPublisher')) return;
    if (this.legacyMasterPublisherWarned.has(connection.id)) return;
    this.legacyMasterPublisherWarned.add(connection.id);
    this.logger.warn(
      `Connection ${connection.id} (${connection.name}) holds ProductMaster and ProductPublisher, ` +
        'which is no longer allowed; drop one'
    );
  }

  /**
   * Master/publisher exclusion (#3985): one connection must not be both a
   * `ProductMaster` and a destination OpenLinker publishes products to.
   * Whatever OpenLinker publishes there is read back by the same connection's
   * master sync as a brand-new master product, minting a duplicate that then
   * competes for order-line resolution. The rule is stated in capability
   * terms, never by platform.
   *
   * Two roles publish: `ProductPublisher` (a shop), and an `OfferManager` whose
   * adapter advertises `OfferCreator`, i.e. one that creates new listings on a
   * marketplace that can also be read as a catalogue (Amazon, #4182). An
   * `OfferManager` without `OfferCreator` only writes stock and price to
   * listings that already exist (WooCommerce write-back), creates nothing, and
   * is not caught.
   *
   * Fires only on the TRANSITION into the combination: a connection that
   * already holds both (created before this rule) keeps saving unrelated
   * patches, and is cured by dropping either capability. `previouslyEnabled`
   * is the persisted set on update and `null` on create.
   */
  private assertNotMasterAndPublisher(
    enabledCapabilities: string[],
    previouslyEnabled: string[] | null,
    supportedCapabilities: readonly string[]
  ): void {
    if (!hasMasterAndPublisher(enabledCapabilities, supportedCapabilities)) return;
    if (previouslyEnabled !== null && hasMasterAndPublisher(previouslyEnabled, supportedCapabilities)) return;
    const publisher = publisherRole(enabledCapabilities, supportedCapabilities);
    throw masterPublisherConflictError(publisher ?? 'ProductPublisher');
  }

  /**
   * Advisory shared-rate-limit-bucket detection (#1594). Some invoicing
   * providers (e.g. KSeF) bucket their per-hour request ceilings by the seller's
   * tax id: two OL connections configured against the SAME seller tax id on the
   * same adapter, egressing from the same deployment IP, therefore share ONE
   * provider-side rate-limit budget. A bulk run on one can then throttle the
   * other in ways that look like an unrelated flake.
   *
   * This surfaces a NON-BLOCKING warning at connection create/edit time when a
   * new/updated connection's `config.seller.nip` matches another ACTIVE
   * connection on the same adapter. Platform-neutral: it reads the generic
   * `config.seller.nip` shape (no KSeF vocabulary) and only fires for adapters
   * that carry a seller tax id. Never throws — advisory only; a lookup failure
   * yields no warning rather than failing the operation.
   */
  async findSharedRateLimitBucketWarnings(connection: Connection): Promise<string[]> {
    const nip = this.extractSellerTaxId(connection.config);
    if (!nip || !connection.adapterKey) {
      return [];
    }
    let candidates: Connection[];
    try {
      candidates = await this.connectionPort.list({ status: 'active' });
    } catch (error) {
      this.logger.warn(
        `Shared-rate-limit-bucket check skipped for connection ${connection.id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return [];
    }
    const colliding = candidates.filter(
      (c) =>
        c.id !== connection.id &&
        c.adapterKey === connection.adapterKey &&
        this.extractSellerTaxId(c.config) === nip
    );
    if (colliding.length === 0) {
      return [];
    }
    const names = colliding.map((c) => c.name).join(', ');
    this.logger.warn(
      `Connection ${connection.id} shares seller tax id ${nip} on adapter ` +
        `${connection.adapterKey} with active connection(s): ${names} — shared provider rate-limit bucket.`
    );
    return [
      `Another active connection (${names}) uses the same adapter and seller tax id (${nip}). ` +
        `They share the provider's per-seller rate-limit bucket, so heavy activity on one ` +
        `(e.g. a bulk invoice run) can throttle the other. This is a warning, not a block.`,
    ];
  }

  /**
   * Extract a normalized seller tax id from a connection config, or `null` when
   * the config carries none. Reads only the generic `seller.nip` shape so no
   * provider vocabulary leaks into this platform-agnostic service.
   */
  private extractSellerTaxId(config: unknown): string | null {
    if (!config || typeof config !== 'object') {
      return null;
    }
    const seller = (config as Record<string, unknown>).seller;
    if (!seller || typeof seller !== 'object') {
      return null;
    }
    const nip = (seller as Record<string, unknown>).nip;
    // Separators stripped (DEF-12): `526-000-12-46` and `5260001246` are the
    // same seller, and the collision check must say so. Generic - any tax id
    // printed with spaces or dashes compares the same way.
    const normalized = typeof nip === 'string' ? nip.replace(/[\s-]/g, '') : '';
    return normalized.length > 0 ? normalized : null;
  }

  /**
   * Run the plugin's config / credentials shape validators if registered.
   * The registries are keyed by adapterKey; the domain exception payload
   * is re-thrown as `BadRequestException` so the HTTP layer surfaces a
   * 400 with the flattened error list. Plugin packages don't depend on
   * `@nestjs/common` for the failure path (#586 / #587).
   */
  private async validateConfigShape(
    adapterKey: string,
    config: Record<string, unknown>,
    previous?: Record<string, unknown>
  ): Promise<void> {
    const validator = this.connectionConfigShapeValidatorRegistry.get(adapterKey);
    if (!validator) return;
    try {
      await validator.validate(config, previous !== undefined ? { previous } : undefined);
    } catch (error) {
      if (error instanceof InvalidConnectionConfigException) {
        throw new BadRequestException(toConfigShapeErrorBody(error));
      }
      throw error;
    }
  }

  /**
   * Core-owned bounds check for `config.rateLimit` (#1810). Neutral —
   * every adapter shares this validation, so no per-plugin config-shape
   * validator needs to know about it. Never defaults a value into the
   * stored config; an absent `rateLimit` (or an absent knob within it)
   * stays absent.
   */
  private validateRateLimitConfig(config: Record<string, unknown>): void {
    const rateLimit = config.rateLimit;
    if (rateLimit === undefined || rateLimit === null) return;
    if (typeof rateLimit !== 'object' || Array.isArray(rateLimit)) {
      throw connectionConfigInvalid(
        'config.rateLimit',
        'object',
        'config.rateLimit must be an object'
      );
    }

    const { requestsPerMinute, maxConcurrent } = rateLimit as Record<string, unknown>;
    if (
      requestsPerMinute !== undefined &&
      (typeof requestsPerMinute !== 'number' || requestsPerMinute < 1 || requestsPerMinute > 6000)
    ) {
      throw connectionConfigInvalid(
        'config.rateLimit.requestsPerMinute',
        'range',
        'config.rateLimit.requestsPerMinute must be a number between 1 and 6000',
        { min: 1, max: 6000 }
      );
    }
    if (
      maxConcurrent !== undefined &&
      (typeof maxConcurrent !== 'number' || maxConcurrent < 1 || maxConcurrent > 64)
    ) {
      throw connectionConfigInvalid(
        'config.rateLimit.maxConcurrent',
        'range',
        'config.rateLimit.maxConcurrent must be a number between 1 and 64',
        { min: 1, max: 64 }
      );
    }
  }

  /**
   * Refuse a non-boolean `config.fulfilmentOwnedByDestination` (#2118).
   *
   * Display-only flag, so a wrong type changes nothing on the server - but the
   * readers coerce it to `false`, and an operator who typed `"true"` would see
   * a saved setting that never hides a packing affordance. Refused here rather
   * than coerced silently, the same reported-not-enforced reasoning as
   * `validateStockAndPricingConfig`. Never defaults a value in; an absent key
   * stays absent, and `null` (a cleared knob) is accepted.
   */
  private validateFulfilmentOwnedByDestinationConfig(config: Record<string, unknown>): void {
    if (isPresentButInvalidFulfilmentOwnedByDestination(config)) {
      throw connectionConfigInvalid(
        `config.${FULFILMENT_OWNED_BY_DESTINATION_CONFIG_KEY}`,
        'boolean',
        `config.${FULFILMENT_OWNED_BY_DESTINATION_CONFIG_KEY} must be true or false`
      );
    }
  }

  /**
   * Refuse a malformed `config.paymentWriteback` (#3963) instead of storing a
   * setting the coercer would silently read as the default - an operator who
   * chose "leave it" must not get "mark paid". `null` (a cleared knob) and an
   * absent key are accepted and read as the default.
   */
  private validatePaymentWritebackConfig(config: Record<string, unknown>): void {
    const problem = describeInvalidPaymentWritebackConfig(config);
    if (problem === null) return;
    // The core check names the offending path first; the code and its params
    // are derived from that path so the frontend can render it (#3864).
    const field = `config.${problem.split(' ')[0]}`;
    if (field.endsWith('.mode')) {
      throw connectionConfigInvalid(field, 'one-of', `config.${problem}`, {
        allowed: allowedValues(PaymentWritebackModeValues),
      });
    }
    throw connectionConfigInvalid(
      field,
      field.endsWith('.paidStateId') ? 'string' : 'object',
      `config.${problem}`
    );
  }

  /**
   * Refuse an unrecognised `config.catalogueMode` (#4280).
   *
   * Neutral like `validateRateLimitConfig`: the key is read by core's order
   * ingestion for every marketplace, so no per-plugin shape validator needs to
   * know it. A mistyped value (`"None"`, `true`) reads back as the default
   * `'linked'`, i.e. it would silently fail to turn the mode on, so it is refused
   * rather than coerced. Absent and `null` (what the form writes for a cleared
   * value, #2016) are accepted.
   */
  private validateCatalogueModeConfig(config: Record<string, unknown>): void {
    if (!isPresentButInvalidCatalogueMode(config)) return;
    throw connectionConfigInvalid(
      `config.${CATALOGUE_MODE_CONFIG_KEY}`,
      'one-of',
      `config.${CATALOGUE_MODE_CONFIG_KEY} must be one of: ${CatalogueModeValues.join(', ')}`,
      { allowed: allowedValues(CatalogueModeValues) }
    );
  }

  /**
   * Refuse a `config.sendUnmappedAttributes` that is not a boolean (#4711). Any
   * other value reads as off, so an operator who wrote `"true"` would believe the
   * shop receives every attribute.
   */
  private validateSendUnmappedAttributesConfig(config: Record<string, unknown>): void {
    if (!isPresentButInvalidSendUnmappedAttributes(config)) return;
    const field = `config.${SEND_UNMAPPED_ATTRIBUTES_CONFIG_KEY}`;
    throw connectionConfigInvalid(field, 'boolean', `${field} must be true or false`);
  }

  /**
   * Refuse a `config.catalogueStream` that would quietly do nothing (#4710): an
   * unreadable value reads as off, and a stream needs a shop that may be written to
   * without a click and a master catalogue to read.
   */
  private validateCatalogueStreamConfig(
    config: Record<string, unknown>,
    metadata: AdapterMetadata
  ): void {
    const invalid = describeInvalidCatalogueStream(config);
    if (invalid !== null) {
      const field = `config.${invalid.path}`;
      throw invalid.rule === 'one-of'
        ? connectionConfigInvalid(
            field,
            'one-of',
            `${field} must be one of: ${allowedValues(CatalogueStreamStatusValues)}`,
            { allowed: allowedValues(CatalogueStreamStatusValues) }
          )
        : connectionConfigInvalid(field, invalid.rule, `${field} must be a valid ${invalid.rule}`);
    }
    if (!readCatalogueStream(config).enabled) return;
    if (metadata.acceptsCatalogueStream !== true) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CATALOGUE_STREAM_SHOP_UNSUPPORTED',
        `Adapter ${metadata.adapterKey} cannot receive the catalogue automatically`,
        { adapterKey: metadata.adapterKey }
      );
    }
    const master = config['masterCatalogConnectionId'];
    if (typeof master !== 'string' || master.length === 0) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CATALOGUE_STREAM_NEEDS_MASTER',
        'config.masterCatalogConnectionId must name the catalogue before config.catalogueStream is turned on'
      );
    }
  }

  /**
   * Core-owned bounds check for the four platform-neutral stock, pricing and
   * price-sync keys (#2610, widened by #3142/ADR-072): `config.stockSafetyBuffer`,
   * `config.stockZeroThreshold`, `config.pricingRule` and `config.priceSyncMode`.
   * Neutral, like `validateRateLimitConfig` - every adapter shares it, so no
   * per-plugin config-shape validator knows about it.
   *
   * The connection form refuses a bad value already, but the form is not the
   * only way in: the raw JSON editor sits on the same page and bypasses the
   * form's own rules, and curl and MCP bypass the browser entirely. The
   * margin bound matters most - core degrades a margin of 100% or more back to
   * the catalogue price, so without this the operator saves happily and then
   * quietly publishes an unchanged price.
   *
   * `config.pricingRule` accepts BOTH shapes `readPricingRuleConfig`
   * (`@openlinker/core/identifier-mapping`) reads: the pre-#3142 flat
   * `{type, percent, rounding}` rule, and the #3142
   * `{default, sourceOverrides}` per-source shape. Validating only the flat
   * shape here (as before #3142) would leave every field of the nested shape
   * unchecked and every one of the checks below silently short-circuiting on
   * `undefined` - which is exactly the margin-refusal gap this method exists
   * to close, reopened by the widened type. `validateOnePricingRule` is
   * applied to `default` and to every `sourceOverrides` entry so neither can
   * drift from the flat-shape rule.
   *
   * `config.priceSyncMode` has no legacy flat shape to accept - it is a new
   * key (#3142) - so a malformed value (including the flat string an operator
   * might reasonably type, e.g. `"priceSyncMode": "automatic"`) is refused
   * rather than silently read back as the safe default by
   * `readPriceSyncModeConfig`. Read-time already fails CLOSED (an unreadable
   * config coerces to `manual` everywhere), which is the right direction, but
   * failing closed with no operator feedback is the reported-≠-enforced gap
   * #2610's docblock is about - the operator believes automatic sync is on
   * and it silently never is.
   *
   * Never defaults a value in; an absent key stays absent.
   */
  private validateStockAndPricingConfig(config: Record<string, unknown>): void {
    for (const key of ['stockSafetyBuffer', 'stockZeroThreshold'] as const) {
      const value = config[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw connectionConfigInvalid(
          `config.${key}`,
          'min',
          `config.${key} must be a number of 0 or more`,
          { min: 0 }
        );
      }
    }

    this.validatePricingRuleConfig(config.pricingRule);
    this.validatePriceSyncModeConfig(config.priceSyncMode);
    this.validatePaymentMethodMapConfig(config.paymentMethodMap);
  }

  /**
   * The operator's payment-method map (#3774): `{ <source identifier>: <PaymentMethod> }`.
   *
   * Refused rather than coerced, because the read side silently DROPS bad
   * entries and the operator would believe a gateway was mapped when it was
   * not: a non-object, a blank key, a value outside the neutral vocabulary,
   * `unknown` (mapping to it decides nothing), and keys that collide after
   * normalisation (`PayU` + `payu`, where JSON key order would pick the winner).
   * Absent / null is accepted. Reached from `create` and `update` through
   * `validateStockAndPricingConfig`.
   */
  private validatePaymentMethodMapConfig(map: unknown): void {
    if (map === undefined || map === null) return;
    const field = 'config.paymentMethodMap';
    if (typeof map !== 'object' || Array.isArray(map)) {
      throw connectionConfigInvalid(field, 'object', `${field} must be an object`);
    }
    const mappable = Object.values(PAYMENT_METHOD).filter(
      (method) => method !== PAYMENT_METHOD.Unknown
    );
    for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
      if (normalizeSourcePaymentMethodKey(key) === '') {
        throw connectionConfigInvalid(field, 'string', `${field} keys must not be blank`);
      }
      if (!isPaymentMethod(value) || value === PAYMENT_METHOD.Unknown) {
        throw connectionConfigInvalid(
          `${field}.${key}`,
          'one-of',
          `${field}["${key}"] must be one of ${mappable.join(', ')}`,
          { allowed: allowedValues(mappable) }
        );
      }
    }
    const collisions = findPaymentMethodMapKeyCollisions(map as Record<string, unknown>);
    if (collisions.length > 0) {
      throw connectionConfigInvalid(
        field,
        'unique',
        `${field} has keys that differ only by case or spacing: ${collisions
          .map((group) => group.map((k) => `"${k}"`).join(' / '))
          .join('; ')}`
      );
    }
  }

  /**
   * Core-owned shape check for `config.buyerDataRetention` (#4289): the
   * per-connection override of the global buyer data retention defaults. The
   * rules live in `findBuyerDataRetentionConfigIssue` beside the reader, so the
   * write path and the sweep agree on what a usable value is. Absent or `null`
   * stays absent - it means "inherit the global defaults".
   */
  private validateBuyerDataRetentionConfig(config: Record<string, unknown>): void {
    const issue = findBuyerDataRetentionConfigIssue(config);
    if (issue === null) return;
    throw connectionConfigInvalid(issue.field, issue.rule, issue.message, issue.bounds);
  }

  /**
   * Core-owned shape check for `config.deliveryOnDocuments` (#3905, ADR-082).
   * The rules live in the pure `validateDeliveryOnDocumentsShape` so the browser
   * mirror and this write path cannot disagree. The READ side is deliberately
   * forgiving (a stored value must never break an issuance); strictness belongs
   * here, where there is an operator to tell. Absent or `null` stays absent.
   *
   * Name length is measured against the budget the active fiscalization
   * adapters declare (#3914): core holds no regime number, so the API asks.
   * The lookup runs only when the key is present, so an unrelated save pays
   * nothing for it.
   */
  private async validateDeliveryOnDocumentsConfig(config: Record<string, unknown>): Promise<void> {
    const value = config.deliveryOnDocuments;
    if (value === undefined || value === null) return;
    const limit = await resolveReceiptLineNameLimit(this.integrationsService, this.logger);
    const errors = validateDeliveryOnDocumentsShape(value, limit.maxLength);
    if (errors.length > 0) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        VALIDATION_FAILED,
        `Invalid config.deliveryOnDocuments: ${errors
          .map((issue) => `${issue.path} ${issue.message}`)
          .join('; ')}`,
        undefined,
        {
          errors,
          fields: errors.map((issue) => ({
            path: `config.${issue.path}`,
            code: GENERIC_FIELD_CODE,
          })),
        }
      );
    }
  }

  /**
   * Core-owned shape check for `config.giftOnDocuments` (#3930). Plugin config
   * validators ignore keys they do not know, so without this a typo'd form would
   * persist and silently read back as the default. Absent or `null` stays absent.
   */
  private validateGiftOnDocumentsConfig(config: Record<string, unknown>): void {
    const value = config.giftOnDocuments;
    if (value === undefined || value === null) return;
    const errors = validateGiftOnDocumentsShape(value);
    if (errors.length > 0) {
      throw new BadRequestException({
        message: `Invalid config.giftOnDocuments: ${errors
          .map((issue) => `${issue.path} ${issue.message}`)
          .join('; ')}`,
        errors,
      });
    }
  }

  private validatePricingRuleConfig(pricingRule: unknown): void {
    if (pricingRule === undefined || pricingRule === null) return;
    if (typeof pricingRule !== 'object' || Array.isArray(pricingRule)) {
      throw connectionConfigInvalid(
        'config.pricingRule',
        'object',
        'config.pricingRule must be an object'
      );
    }

    const candidate = pricingRule as Record<string, unknown>;

    // The #3142 nested shape: `{ default, sourceOverrides }`. Validate the
    // default rule plus every per-source override with the identical rule the
    // legacy flat shape uses below - `readPricingRuleConfig` treats
    // `'default' in candidate || 'sourceOverrides' in candidate` as the
    // discriminator between the two shapes (a legacy flat rule can never
    // carry either key), and this mirrors that exactly so validation can
    // never disagree with what gets read back. Testing `'default' in
    // candidate` alone let a headless `{ sourceOverrides: {...} }` container
    // (no `default` key) fall through to the legacy branch below, which
    // validates the *container* object as if it were a flat rule - every
    // field on it is `undefined`, so every check short-circuited and a 150%
    // margin override was accepted with a 200 while being silently discarded
    // on read.
    if ('default' in candidate || 'sourceOverrides' in candidate) {
      if (candidate['default'] !== undefined && candidate['default'] !== null) {
        this.validateOnePricingRule(candidate['default'], 'config.pricingRule.default');
      }
      const sourceOverrides = candidate['sourceOverrides'];
      if (sourceOverrides !== undefined && sourceOverrides !== null) {
        if (typeof sourceOverrides !== 'object' || Array.isArray(sourceOverrides)) {
          throw connectionConfigInvalid(
            'config.pricingRule.sourceOverrides',
            'object',
            'config.pricingRule.sourceOverrides must be an object'
          );
        }
        for (const [sourceConnectionId, rule] of Object.entries(
          sourceOverrides as Record<string, unknown>
        )) {
          this.validateOnePricingRule(
            rule,
            `config.pricingRule.sourceOverrides.${sourceConnectionId}`
          );
        }
      }
      return;
    }

    // Legacy flat shape (pre-#3142) — the whole value IS the rule.
    this.validateOnePricingRule(candidate, 'config.pricingRule');
  }

  private validateOnePricingRule(rule: unknown, path: string): void {
    if (typeof rule !== 'object' || rule === null || Array.isArray(rule)) {
      throw connectionConfigInvalid(path, 'object', `${path} must be an object`);
    }

    const { type, percent, rounding } = rule as Record<string, unknown>;
    const types = ['passthrough', 'markup', 'margin'];
    if (type !== undefined && (typeof type !== 'string' || !types.includes(type))) {
      throw connectionConfigInvalid(
        `${path}.type`,
        'one-of',
        `${path}.type must be one of ${types.join(', ')}`,
        { allowed: allowedValues(types) }
      );
    }
    // A rule carrying `percent`/`rounding` but no `type` is accepted here and
    // then silently dropped by `coercePricingRule` on read (it requires a
    // recognised `type` before returning anything) — so "accepted" would stop
    // implying "will actually take effect" for exactly the shape an operator
    // is most likely to type by hand (a percent with the type field omitted
    // or mistyped past the `type` check above). Refuse it instead (PR #3158
    // review, SUGGESTION 1); an entirely empty `{}` is left alone — it
    // configures nothing either way and isn't the shape this guards against.
    if (type === undefined && (percent !== undefined || rounding !== undefined)) {
      throw connectionConfigInvalid(
        `${path}.type`,
        'required-with',
        `${path}.type is required (one of ${types.join(', ')}) when percent or rounding is set`,
        { allowed: allowedValues(types), with: 'percent, rounding' }
      );
    }
    const roundings = ['none', 'nearestWhole', 'endingIn99'];
    if (rounding !== undefined && (typeof rounding !== 'string' || !roundings.includes(rounding))) {
      throw connectionConfigInvalid(
        `${path}.rounding`,
        'one-of',
        `${path}.rounding must be one of ${roundings.join(', ')}`,
        { allowed: allowedValues(roundings) }
      );
    }
    if (percent !== undefined && percent !== null) {
      if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
        throw connectionConfigInvalid(
          `${path}.percent`,
          'min',
          `${path}.percent must be a number of 0 or more`,
          { min: 0 }
        );
      }
      if (type === 'margin' && percent >= 100) {
        throw connectionConfigInvalid(
          `${path}.percent`,
          'below-100',
          `${path}.percent must be below 100 for a margin rule. To add more than the catalogue ` +
            'price, use a markup instead.',
          { max: 100 }
        );
      }
    }
  }

  private validatePriceSyncModeConfig(priceSyncMode: unknown): void {
    if (priceSyncMode === undefined || priceSyncMode === null) return;
    if (typeof priceSyncMode !== 'object' || Array.isArray(priceSyncMode)) {
      throw connectionConfigInvalid(
        'config.priceSyncMode',
        'object',
        'config.priceSyncMode must be an object of the shape { default, sourceOverrides }'
      );
    }

    const candidate = priceSyncMode as Record<string, unknown>;
    const modes = ['manual', 'automatic'];

    if (
      candidate['default'] !== undefined &&
      (typeof candidate['default'] !== 'string' || !modes.includes(candidate['default']))
    ) {
      throw connectionConfigInvalid(
        'config.priceSyncMode.default',
        'one-of',
        `config.priceSyncMode.default must be one of ${modes.join(', ')}`,
        { allowed: allowedValues(modes) }
      );
    }

    const sourceOverrides = candidate['sourceOverrides'];
    if (sourceOverrides === undefined || sourceOverrides === null) return;
    if (typeof sourceOverrides !== 'object' || Array.isArray(sourceOverrides)) {
      throw connectionConfigInvalid(
        'config.priceSyncMode.sourceOverrides',
        'object',
        'config.priceSyncMode.sourceOverrides must be an object'
      );
    }
    for (const [sourceConnectionId, mode] of Object.entries(
      sourceOverrides as Record<string, unknown>
    )) {
      if (typeof mode !== 'string' || !modes.includes(mode)) {
        throw connectionConfigInvalid(
          `config.priceSyncMode.sourceOverrides.${sourceConnectionId}`,
          'one-of',
          `config.priceSyncMode.sourceOverrides.${sourceConnectionId} must be one of ${modes.join(', ')}`,
          { allowed: allowedValues(modes) }
        );
      }
    }
  }

  /**
   * Core-owned check for the batch-issuing keys (#3582/#3583):
   * `config.salesDocument.triggerModels[kind]` and
   * `config.salesDocument.batchSchedules[kind]`. Both readers degrade a bad
   * value silently (an unrecognised trigger model falls through to the legacy
   * key; a bad time, interval or zone becomes its default), so a typo would
   * change WHEN fiscal documents go out with no operator feedback. The form
   * refuses those values, but the raw JSON editor, curl and MCP bypass it -
   * the same reported-≠-enforced gap as `validateStockAndPricingConfig`. The
   * rules live beside their readers in core, so the two cannot disagree.
   *
   * Never defaults a value in; absent keys stay absent.
   */
  private validateSalesDocumentBatchConfig(config: Record<string, unknown>): void {
    const problem = describeInvalidTriggerModels(config) ?? describeInvalidBatchSchedules(config);
    if (problem !== null) {
      throw new BadRequestException(problem);
    }
  }

  /**
   * #4507: a fiscal receipt must exist at the sale, so it is never batched.
   * Reads the model the auto-issue gate reads (`resolveTriggerModelForKind`),
   * so the legacy kind-agnostic `config.invoicing.triggerModel` cannot batch
   * receipts behind the kind-scoped key's back. The legacy key also batches
   * invoices, so it is refused only where the connection can register
   * receipts at all.
   *
   * Refused on the TRANSITION only (the #2407 rule): `config` is replaced
   * wholesale, so a connection saved before this release would otherwise
   * refuse every unrelated save until somebody found the old value.
   */
  private assertReceiptNotBatched(
    config: Record<string, unknown>,
    capabilities: readonly string[],
    existingConfig: Record<string, unknown> | undefined,
    existingCapabilities: readonly string[] | undefined
  ): void {
    const next = batchedReceiptField(config, capabilities);
    if (next === null || batchedReceiptField(existingConfig, existingCapabilities ?? []) !== null) {
      return;
    }
    throw connectionConfigInvalid(
      next,
      'not-batched-for-receipt',
      `${next} cannot be batched: a fiscal receipt must be issued at the sale`
    );
  }

  /**
   * Core-owned bounds check for `config.autoDispatch` (#3340/#2729) — the
   * per-connection opt-in to buy a shipping label the moment a routed
   * `FulfillmentWork` is accepted. Neutral, like the checks above it: every
   * adapter shares this validation, and the raw JSON editor + curl + MCP all
   * bypass the connection form's own rules, so a malformed value must be
   * refused here rather than silently coerced to "off" by
   * `readAutoDispatchConfig` with no operator feedback — the same
   * reported-≠-enforced gap `validateStockAndPricingConfig`'s docblock names.
   *
   * Never defaults a value in; an absent `autoDispatch` key stays absent.
   */
  private validateAutoDispatchConfig(config: Record<string, unknown>): void {
    const autoDispatch = config.autoDispatch;
    if (autoDispatch === undefined || autoDispatch === null) return;
    if (typeof autoDispatch !== 'object' || Array.isArray(autoDispatch)) {
      throw connectionConfigInvalid(
        'config.autoDispatch',
        'object',
        'config.autoDispatch must be an object'
      );
    }

    const { enabled, trigger, parcelTemplate, defaultWeightGrams, lengthMm, widthMm, heightMm } =
      autoDispatch as Record<string, unknown>;
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw connectionConfigInvalid(
        'config.autoDispatch.enabled',
        'boolean',
        'config.autoDispatch.enabled must be a boolean'
      );
    }
    // Reading is lenient (an unrecognised trigger reads as `on-accept`); writing
    // is strict, or a typo would persist and silently buy the label at the wrong
    // moment (#2729, D1).
    if (trigger !== undefined && trigger !== null && !isAutoDispatchTrigger(trigger)) {
      throw connectionConfigInvalid(
        'config.autoDispatch.trigger',
        'one-of',
        `config.autoDispatch.trigger must be one of: ${AutoDispatchTriggerValues.join(', ')}`,
        { allowed: allowedValues(AutoDispatchTriggerValues) }
      );
    }
    if (parcelTemplate !== undefined && typeof parcelTemplate !== 'string') {
      throw connectionConfigInvalid(
        'config.autoDispatch.parcelTemplate',
        'string',
        'config.autoDispatch.parcelTemplate must be a string'
      );
    }
    if (
      defaultWeightGrams !== undefined &&
      (typeof defaultWeightGrams !== 'number' ||
        !Number.isFinite(defaultWeightGrams) ||
        defaultWeightGrams <= 0)
    ) {
      throw connectionConfigInvalid(
        'config.autoDispatch.defaultWeightGrams',
        'greater-than-zero',
        'config.autoDispatch.defaultWeightGrams must be a number greater than 0'
      );
    }
    const dimensions = { lengthMm, widthMm, heightMm };
    for (const [field, value] of Object.entries(dimensions)) {
      if (
        value !== undefined &&
        (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      ) {
        throw connectionConfigInvalid(
          `config.autoDispatch.${field}`,
          'greater-than-zero',
          `config.autoDispatch.${field} must be a number greater than 0`
        );
      }
    }
    const setCount = Object.values(dimensions).filter((value) => value !== undefined).length;
    if (setCount !== 0 && setCount !== 3) {
      throw connectionConfigInvalid(
        'config.autoDispatch',
        'set-together',
        'config.autoDispatch.lengthMm, widthMm and heightMm must be set together',
        { with: 'lengthMm, widthMm, heightMm' }
      );
    }
  }

  /**
   * Core-owned validation for `config.stockLocationOverride` (#3206): the id
   * must resolve to a location this install actually has, AND that location
   * must be ACTIVE. Rejecting here — rather than letting the sync silently
   * write against a location that does not exist or that every downstream
   * reader filters out — is what keeps the value an operator assertion rather
   * than a typo nobody notices until stock looks wrong.
   *
   * **Why `inactive` is refused.** `status: 'inactive'` means "retired, keep
   * historical positions pointing at a row that exists" (#2316) — the
   * fulfilment router filters `status: 'active'`, and
   * `assertRouterEnablementPreconditions` a few methods above already counts
   * only active locations for exactly that reason. An override naming a
   * retired location writes a config that names a row the rest of the system
   * treats as absent: the #2407 shape of a configuration that persists happily
   * and then decides nothing.
   *
   * **Fires only when the VALUE CHANGES, compared against the PERSISTED
   * config** — the `assertRouterEnablementPreconditions` rule, and load-bearing
   * for the same reason. `ConnectionRepository.update` replaces `config`
   * wholesale, so every unrelated config patch (a rate-limit edit, and
   * `AuthorityStatusService`'s who-decides preset apply, which writes the
   * connection's whole config back) re-asserts whatever override is already
   * stored. Refusing those would let a location retired AFTER the override was
   * set make the connection un-editable — punishing an operator for a state
   * this guard already let through, and for a state whose remedy lives on a
   * different page.
   *
   * The standing degraded state (an override whose location was retired or
   * deleted later) is therefore NOT enforced here. `deleteLocation`'s
   * referential refusal counts `inventory_items` rows only and cannot see a
   * config key, so a location referenced solely by an override still deletes
   * cleanly: the config keeps naming a row that no longer exists, and nothing
   * re-checks it. Closing that needs either a widened refusal there or an
   * observable degradation at resolve time.
   *
   * That is DEFERRED AND UNTRACKED - there is no issue for it, deliberately
   * said here rather than left as a claim a reader would verify with an empty
   * search. #3207 covers the frontend field only. Whoever takes the next slice
   * of this area owns the decision; do not read this paragraph as work already
   * queued somewhere.
   *
   * Never defaults a value in; an absent key stays absent (byte-identical to
   * pre-#3206 behaviour for every connection that never sets it).
   */
  private async validateStockLocationOverride(
    config: Record<string, unknown>,
    previousConfig: unknown
  ): Promise<void> {
    const value = config.stockLocationOverride;
    if (value === undefined || value === null) return;
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw stockLocationOverrideInvalid(
        'config.stockLocationOverride must be a non-empty string',
        { reason: 'empty' }
      );
    }

    // Shape-only read of the persisted value: `Connection.config` is JSONB, so
    // anything may be in there. A previous value that is not a string can never
    // equal this one, which correctly reads as a change.
    const previous =
      previousConfig && typeof previousConfig === 'object'
        ? (previousConfig as Record<string, unknown>).stockLocationOverride
        : undefined;
    // Trimmed on both sides, because `readStockLocationOverride` trims before
    // the sync uses the value — validating the untrimmed string would check a
    // location id the sync never asks for.
    const locationId = value.trim();
    if (typeof previous === 'string' && previous.trim() === locationId) {
      return;
    }

    const location = await this.locations.getLocation(locationId);
    if (!location) {
      throw stockLocationOverrideInvalid(
        `config.stockLocationOverride names an unknown location: ${locationId}`,
        { reason: 'unknown-location', locationId }
      );
    }
    if (location.status !== 'active') {
      throw stockLocationOverrideInvalid(
        `config.stockLocationOverride names a retired location: ${locationId} (status: ${location.status}). ` +
          'Stock written to an inactive location is filtered out by fulfilment routing, so the ' +
          'override would decide nothing. Name an active location, or reactivate this one.',
        { reason: 'inactive-location', locationId }
      );
    }
  }

  /**
   * Enforce `metadata.uniqueConfigKeys` (#3391): no ACTIVE connection on this
   * PLATFORM may claim the identical value for one of the adapter's declared
   * unique config keys as another active connection already does — the
   * config-value counterpart of a database unique index, for a JSONB blob no
   * database constraint can reach. Scoped by `platformType`, never
   * `adapterKey` — `existing.adapterKey` may be `undefined` for a connection
   * created without an explicit override (it then falls back to the platform
   * default), and excluding such a connection from the collision check would
   * silently reopen the exact gap this guard exists to close.
   *
   * Read-then-act against a snapshot list: a benign TOCTOU window exists (two
   * concurrent creates could both pass and collide) — acceptable here, since
   * the failure mode this guards against is a same-machine misconfiguration
   * (an operator pointing two connections at one physical bridge process),
   * not a fiscal or security boundary.
   */
  private async assertUniqueConfigKeys(
    metadata: Pick<AdapterMetadata, 'platformType' | 'uniqueConfigKeys'>,
    config: Record<string, unknown>,
    connectionIdToExclude: string | undefined
  ): Promise<void> {
    const keys = metadata.uniqueConfigKeys;
    if (!keys || keys.length === 0) return;

    const relevantKeys = keys.filter((key) => {
      const value = config[key];
      return typeof value === 'string' && value.trim().length > 0;
    });
    if (relevantKeys.length === 0) return;

    const siblings = await this.connectionPort.list({
      platformType: metadata.platformType,
      status: 'active',
    });
    for (const sibling of siblings) {
      if (sibling.id === connectionIdToExclude) continue;
      const siblingConfig = (sibling.config ?? {}) as Record<string, unknown>;
      for (const key of relevantKeys) {
        const value = (config[key] as string).trim();
        const siblingValue = siblingConfig[key];
        if (typeof siblingValue === 'string' && siblingValue.trim() === value) {
          throw codedHttpError(
            HttpStatus.BAD_REQUEST,
            'CONNECTION_CONFIG_NOT_UNIQUE',
            `config.${key} must be unique across active ${metadata.platformType} connections — ` +
              `"${value}" is already used by connection "${sibling.name}" (${sibling.id}).`,
            {
              field: `config.${key}`,
              value,
              otherConnectionId: sibling.id,
              otherConnectionName: sibling.name,
            }
          );
        }
      }
    }
  }

  private async validateCredentialsShape(
    adapterKey: string,
    credentials: Record<string, unknown>
  ): Promise<void> {
    const validator = this.connectionCredentialsShapeValidatorRegistry.get(adapterKey);
    if (!validator) return;
    try {
      await validator.validate(credentials);
    } catch (error) {
      if (error instanceof InvalidCredentialsShapeException) {
        // One sentence and no path, so no `fields`; the body keeps the shape
        // a string-bodied BadRequestException had, plus the code (#3861).
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          message: error.message,
          error: 'Bad Request',
          code: VALIDATION_FAILED,
        });
      }
      throw error;
    }
  }

  /**
   * Run the plugin's credentials rewriter if one is registered for this
   * adapterKey (#1387, ADR-031). A rewriter transforms the raw credentials
   * payload BEFORE it is merged onto the existing stored blob and shape-
   * validated — e.g. Erli resolves `reuseAllegroConnectionId` into a concrete
   * `allegroClientId`/`allegroClientSecret` pair fetched server-side, so the
   * raw Allegro `clientSecret` never round-trips through this HTTP layer.
   * This service has zero platform-specific knowledge of what a rewriter
   * does — it's a no-op passthrough when nothing is registered.
   */
  private async rewriteCredentials(
    adapterKey: string,
    credentials: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const rewriter = this.connectionCredentialsRewriterRegistry.get(adapterKey);
    if (!rewriter) return credentials;
    try {
      return await rewriter.rewrite(credentials);
    } catch (error) {
      if (error instanceof ConnectionCredentialsRewriteException) {
        throw providerRejected(adapterKey, error.message);
      }
      throw error;
    }
  }

  async installWebhooks(
    connectionId: string,
    actorUserId?: string
  ): Promise<WebhookProvisioningResult> {
    // Resolve the connection's adapter and look up the matching webhook
    // provisioner. Routing by adapterKey (mirrors `testConnection`) keeps the
    // controller framework-pure and lets `apps/api` boot without
    // PrestaShop-specific bindings (#583).
    const connection = await this.get(connectionId);
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    const provisioner = this.webhookProvisioningRegistry.get(metadata.adapterKey);
    if (!provisioner) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PROVISIONING_UNSUPPORTED',
        `Webhook auto-provisioning is not supported for adapter ${metadata.adapterKey}`,
        { adapterKey: metadata.adapterKey }
      );
    }
    this.logger.log(
      `Installing webhooks on connection ${connectionId} (adapter: ${metadata.adapterKey})`
    );
    return provisioner.install(connectionId, actorUserId);
  }

  /**
   * Restart a connection's order sync from a new start (#4228): store the new
   * intent, drop the order cursor and its seed marker, and let the next poll seed
   * from it. Orders already imported stay; the restart only decides what the next
   * poll reads. `from`/`all` can re-read orders already stored, which is
   * idempotent, and `now` leaves a gap between the old cursor and now.
   *
   * Runs under the order poll's lock, and writes the intent BEFORE it deletes the
   * cursors: if the write fails nothing was reset, and a poll can never see a
   * cursor-less connection with no intent (which reads as a legacy connection
   * and imports the whole history).
   *
   * @throws ORDER_SYNC_BUSY (409) while a poll holds the lock.
   */
  async restartOrderSync(
    connectionId: string,
    start: OrderSyncStart
  ): Promise<OrderSyncRestartResult> {
    const connection = await this.get(connectionId);
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    this.assertOrderSyncStart(
      start,
      metadata.orderSyncStartModes,
      connection.enabledCapabilities,
      metadata.orderWindowImport === true
    );
    const lockKey = `marketplace:orders:poll:${connectionId}`;
    const token = await this.lock.acquire(lockKey, ConnectionService.RESTART_LOCK_TTL_MS);
    if (!token) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'ORDER_SYNC_BUSY',
        'The order poll of this connection is running; retry in a moment',
        { connectionId }
      );
    }
    try {
      // "New orders only" on a feed that already has a position is what the feed is doing:
      // it reads on from its last check. Resetting it to the shop's head would skip every
      // order placed since that check, so there is nothing to reset.
      if (start.mode === 'now' && (await this.syncCursors.hasOrderFeedCursor(connectionId))) {
        this.logger.log(
          `Order sync for connection ${connectionId} already imports new orders from its last check; nothing to reset`
        );
        return { applied: false, reason: 'already-following-feed' };
      }
      await this.storeOrderSyncStart(connection, start);
      const removed = await this.syncCursors.deleteOrderFeedCursors(connectionId);
      this.logger.log(
        `Restarted order sync for connection ${connectionId} (mode: ${start.mode}); removed cursors: ${removed.join(', ') || 'none'}`
      );
      return { applied: true };
    } finally {
      await this.lock.release(lockKey, token);
    }
  }

  /**
   * Import orders for a chosen range on demand (#4228): enqueues the first page
   * of a `marketplace.orders.import` chain, which the worker then walks. The run
   * id is minted here with a per-request nonce, so asking for the same range
   * twice is two runs and never a silently swallowed one.
   *
   * @throws 400 ORDER_SOURCE_NOT_ENABLED / ORDER_IMPORT_UNSUPPORTED /
   * ORDER_IMPORT_RANGE_INVALID, 409 CONNECTION_DISABLED when the connection is not active.
   */
  async startOrderImport(
    connectionId: string,
    request: OrderImportRequest
  ): Promise<{ runId: string }> {
    const connection = await this.get(connectionId);
    if (connection.status !== 'active') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CONNECTION_DISABLED',
        'The connection must be active to import orders',
        { connectionId }
      );
    }
    if (!connection.enabledCapabilities.includes('OrderSource')) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'ORDER_SOURCE_NOT_ENABLED',
        'This connection does not import orders',
        { connectionId }
      );
    }
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    if (metadata.orderWindowImport !== true) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'ORDER_IMPORT_UNSUPPORTED',
        `Adapter ${metadata.adapterKey} cannot import orders by date or in a chosen order`,
        { adapterKey: metadata.adapterKey }
      );
    }
    const from = request.from?.trim() || undefined;
    const to = request.to?.trim() || undefined;
    const fromMs = from === undefined ? null : Date.parse(from);
    const toMs = to === undefined ? null : Date.parse(to);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'ORDER_IMPORT_RANGE_INVALID',
        'from and to must be ISO dates',
        { reason: 'unparseable' }
      );
    }
    if (fromMs !== null && toMs !== null && toMs < fromMs) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'ORDER_IMPORT_RANGE_INVALID',
        'to must not be before from',
        { reason: 'to-before-from' }
      );
    }
    // The same bounds as the start date at create: an unbounded range would let
    // one request walk a source's whole history from a typo.
    for (const [field, value] of [
      ['from', from],
      ['to', to],
    ] as const) {
      if (value === undefined) continue;
      const problem = describeInvalidOrderSyncStartDate(value, new Date());
      if (problem !== null) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'ORDER_IMPORT_RANGE_INVALID',
          `${field}: ${problem}`,
          { reason: problem.includes('future') ? 'in-future' : 'too-old', field }
        );
      }
    }
    const runId = `manual:${connectionId}:${generateOrdersImportNonce()}`;
    const first = buildOrdersImportRequest(connectionId, {
      schemaVersion: 1,
      runId,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      direction: request.direction,
      cursor: null,
      page: 1,
    });
    const { isExisting } = await this.jobEnqueue.enqueueJob({
      jobType: first.type,
      connectionId,
      payload: first.payload,
      idempotencyKey: first.options.dedupeKey,
    });
    if (isExisting) {
      throw codedHttpError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'ORDER_IMPORT_NOT_QUEUED',
        'The order import was not queued; retry',
        { connectionId }
      );
    }
    this.logger.log(
      `Started order import ${runId} for connection ${connectionId} (direction: ${request.direction}, from: ${from ?? '-'}, to: ${to ?? '-'})`
    );
    return { runId };
  }

  async testConnection(
    connectionId: string,
    { recordLogin = false }: { recordLogin?: boolean } = {}
  ): Promise<ConnectionTestResult> {
    // Disabled connections are intentionally still testable: operators use the
    // probe to diagnose *why* a connection was disabled (expired credentials,
    // unreachable host, etc). The FE gates the button on status separately.
    const connection = await this.get(connectionId);
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    const tester = this.connectionTesterRegistry.get(metadata.adapterKey);
    if (!tester) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CONNECTION_TEST_UNSUPPORTED',
        `Connection testing is not supported for adapter ${metadata.adapterKey}`,
        { adapterKey: metadata.adapterKey }
      );
    }
    this.logger.log(`Testing connection ${connectionId} (adapter: ${metadata.adapterKey})`);
    const result = await tester.test(connection, this.credentialsResolver);
    this.logger.log(
      `Connection test ${result.success ? 'succeeded' : 'failed'} for ${connectionId} in ${result.latencyMs}ms` +
        (result.status !== undefined ? ` (status=${result.status})` : '')
    );
    if (recordLogin) await this.recordLogin(connection, resolveConnectionTestOutcome(result));
    return result;
  }

  /**
   * A platform that is down says nothing about the login, so only a refusal and
   * an accepted login are saved. `disabled` is the operator's decision and stays.
   */
  private async recordLogin(
    { id, status }: Connection,
    outcome: ConnectionTestOutcome
  ): Promise<void> {
    if (outcome === 'unauthorized' && status === 'active') {
      await this.connectionPort.update(id, { status: 'needs_reauth' });
    } else if (outcome === 'ok' && (status === 'needs_reauth' || status === 'error')) {
      await this.connectionPort.update(id, { status: 'active' });
    }
  }

  /**
   * Persist the operator's start choice as a one-shot intent cursor, consumed by
   * the connection's first order poll (#4228). Deliberately not best-effort: the
   * connection exists and would start "from now", which is not what was asked, so
   * the operator is told instead of being left to find out from the order list.
   */
  private async storeOrderSyncStart(connection: Connection, start: OrderSyncStart): Promise<void> {
    try {
      await this.syncCursors.advanceCursor(
        connection.id,
        ORDER_SYNC_START_CURSOR_KEY,
        serializeOrderSyncStart(start)
      );
    } catch (error) {
      this.logger.error(
        `Could not store the order sync start for connection ${connection.id}: ${(error as Error).message}`
      );
      throw codedHttpError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'ORDER_SYNC_START_NOT_SAVED',
        `The order sync start of connection ${connection.id} could not be saved, so its order sync start was not changed`,
        { connectionId: connection.id }
      );
    }
  }

  private async storeOrderSyncStartForNewOrderSource(
    connection: Connection,
    start: OrderSyncStart | undefined
  ): Promise<void> {
    const hasIntent =
      (await this.syncCursors.getCursor(connection.id, ORDER_SYNC_START_CURSOR_KEY)) !== null;
    if (hasIntent || (await this.syncCursors.hasOrderFeedCursor(connection.id))) {
      return;
    }
    await this.storeOrderSyncStart(connection, start ?? { mode: 'now' });
  }

  async create(payload: ConnectionCreateInput): Promise<Connection> {
    const { credentials, credentialsRef, orderSyncStart, setupItemId, ...rest } = payload;

    // Supplying BOTH is contradictory input at every setting, including for a
    // credential-less adapter (#2405): the `if (credentials)` branch below
    // would win, encrypting and persisting a credential row nothing ever reads
    // while silently discarding the caller's own ref, reporting
    // `credentialsBacked: true`, and handing `updateCredentials` its
    // db-backed branch. So this stays unconditional and stays here, above the
    // adapter lookup — it needs no manifest to be wrong.
    if (credentials && credentialsRef) {
      throw credentialsInputAmbiguous();
    }
    // Likewise unconditional: a raw key written into the column reads as
    // "not db-backed" to `connection-response.dto.ts` and `updateCredentials`,
    // yet is TRUTHY to every plugin factory's `if (connection.credentialsRef)`
    // guard, which would then resolve it from the environment.
    if (credentialsRef && !credentialsRef.startsWith('db:')) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CREDENTIALS_REF_INVALID',
        'credentialsRef must start with "db:" — raw keys are no longer accepted'
      );
    }

    try {
      this.logger.log(`Creating connection: ${rest.name} (platform: ${rest.platformType})`);

      const metadata = await this.integrationsService.resolveAdapterMetadata({
        platformType: rest.platformType,
        adapterKey: rest.adapterKey,
      });

      // The "neither supplied" arm is the ONLY one an adapter may relax, and
      // it can only be decided once the manifest is known — hence its position
      // below the lookup rather than beside its two siblings above (#2405,
      // ADR-055). An adapter declaring nothing keeps the guard it always had:
      // `resolveRequiresCredentials` defaults to `true`.
      //
      // Capability-wise, never `platformType === 'openlinker'`: a privileged
      // check by name would be unavailable to any third-party OMS adapter,
      // which is precisely the design ADR-055 rejects.
      if (resolveRequiresCredentials(metadata) && !credentials && !credentialsRef) {
        throw credentialsInputAmbiguous();
      }

      // Stock write-back defaults OFF for inventory-master-capable shops
      // (#1498): when the caller omits enabledCapabilities, exclude
      // OfferManager from the manifest-derived default whenever the manifest
      // also declares InventoryMaster. An inventory master must opt in to
      // being a write-back target (and doing so requires disabling
      // InventoryMaster first — see the mutual-exclusion guard below), which
      // preserves the "publish-only unless the operator asks" posture.
      // Marketplace manifests (no InventoryMaster) keep the full default set.
      //
      // A dual-lane manifest (declaring BOTH `Invoicing` and `Fiscalization`)
      // gets its own default via `AdapterMetadata.defaultEnabledCapabilities`
      // (#3350) rather than a generic "strip Invoicing" rule — that rule was
      // built for eparagony's dual-lane wizard, which collects only the
      // receipts-lane config, but fired for every OTHER dual-lane manifest
      // too (live-reproduced for Subiekt, whose guided wizard is
      // Invoicing-only and silently lost Invoicing from a fresh connection
      // with no error anywhere). An adapter that wants a narrower default
      // than "everything it supports minus the OfferManager carve-out"
      // declares it explicitly; one that doesn't gets the sane fallback.
      const defaultCapabilities =
        metadata.defaultEnabledCapabilities !== undefined
          ? metadata.defaultEnabledCapabilities.filter((c) =>
              metadata.supportedCapabilities.includes(c)
            )
          : metadata.supportedCapabilities.includes('InventoryMaster')
            ? metadata.supportedCapabilities.filter((c) => c !== 'OfferManager')
            : [...metadata.supportedCapabilities];
      // #3985: the publisher role is opt-in on a shop that is also a master,
      // so the omitted-capabilities default never trips the exclusion.
      const nonConflictingDefault =
        defaultCapabilities.includes('ProductMaster') &&
        defaultCapabilities.includes('ProductPublisher')
          ? defaultCapabilities.filter((c) => c !== 'ProductPublisher')
          : defaultCapabilities;
      const enabledCapabilities = rest.enabledCapabilities ?? nonConflictingDefault;

      const invalid = enabledCapabilities.filter(
        (c) => !metadata.supportedCapabilities.includes(c)
      );
      if (invalid.length > 0) {
        throw capabilitiesUnsupported(metadata.adapterKey, invalid);
      }
      this.assertNoWriteBackAuthorityConflict(enabledCapabilities);
      this.assertNotMasterAndPublisher(enabledCapabilities, null, metadata.supportedCapabilities);
      // #4228 - before credentials are persisted, like the config checks below.
      if (orderSyncStart !== undefined) {
        this.assertOrderSyncStart(
          orderSyncStart,
          metadata.orderSyncStartModes,
          enabledCapabilities,
          metadata.orderWindowImport === true
        );
      }

      // #4457 — a new publishing connection with exactly one catalogue to
      // read from gets it filled in, so it does not start life unable to
      // create a single offer. Before validation, so the filled key is
      // validated like any other.
      const salesSpaceId = await this.salesSpaces.resolveSalesSpaceForNewConnection({
        platformType: rest.platformType,
        salesSpaceId: rest.salesSpaceId ?? undefined,
      });
      const config = this.withOneShop(
        await this.withDefaultMasterCatalog(rest.config, enabledCapabilities, salesSpaceId),
        enabledCapabilities,
        metadata.supportedCapabilities
      );

      // #509 / #587 — validate the platform-specific config shape on create
      // (was platformType-keyed static record; now adapterKey-keyed registry
      // populated by each plugin's `register(host)`). Runs *before*
      // credentials are persisted so a 400 from validation doesn't leave an
      // orphan credential row. Absence of a registered validator is a
      // deliberate skip — plugins with no fixed shape don't register one.
      if (config !== undefined) {
        this.validateRateLimitConfig(config);
        this.validateStockAndPricingConfig(config);
        this.validateBuyerDataRetentionConfig(config);
        this.validateFulfilmentOwnedByDestinationConfig(config);
        this.validatePaymentWritebackConfig(config);
        this.validateCatalogueModeConfig(config);
        this.validateSendUnmappedAttributesConfig(config);
        this.validateCatalogueStreamConfig(config, metadata);
        this.validateAutoDispatchConfig(config);
        await this.validateDeliveryOnDocumentsConfig(config);
        this.validateGiftOnDocumentsConfig(config);
        this.validateBuyerEmailsConfig(config, enabledCapabilities, undefined);
        this.validateSalesDocumentBatchConfig(config);
        this.assertReceiptNotBatched(config, enabledCapabilities, undefined, undefined);
        await this.validateStockLocationOverride(config, undefined);
        await this.assertCatalogueOfSameSalesSpace({ id: '', name: rest.name, salesSpaceId }, config, undefined);
        await this.validateConfigShape(metadata.adapterKey, config);
        // #2407 — above the credential-persistence block below, which requires
        // that a 400 from validation never leaves an orphan credential row.
        // No previous config exists on create, so every claim is a transition.
        await this.assertRouterEnablementPreconditions(config, undefined);
        // #3391 — no existing connection id to exclude on create.
        await this.assertUniqueConfigKeys(metadata, config, undefined);
      }

      // Persist credentials if the caller supplied raw values. We write the
      // credential row *before* the connection row so the connection is never
      // persisted pointing at a missing credential. If connection creation
      // fails afterwards we best-effort delete the credential to avoid leaks.
      let resolvedCredentialsRef = credentialsRef;
      let createdCredentialRef: string | null = null;
      if (credentials) {
        const resolvedCredentials = await this.rewriteCredentials(metadata.adapterKey, credentials);
        await this.validateCredentialsShape(metadata.adapterKey, resolvedCredentials);
        const ref = randomUUID();
        await this.credentials.create({
          ref,
          platformType: rest.platformType,
          credentialsJson: resolvedCredentials,
        });
        createdCredentialRef = ref;
        resolvedCredentialsRef = `db:${ref}`;
        this.logger.log(
          `Persisted credentials for new ${rest.platformType} connection (ref: db:${ref})`
        );
      }

      let connection: Connection;
      try {
        connection = await this.connectionPort.create({
          ...rest,
          config,
          // `''`, never `undefined`: the column is `character varying NOT
          // NULL`, and a credential-less adapter legitimately reaches here
          // with nothing resolved (#2405). `''` is the shipped Subiekt
          // precedent — falsy exactly where `null` is, and safe at the two
          // unguarded `.startsWith('db:')` sites where `null` would throw
          // (`connection-response.dto.ts`, per row on every list render, and
          // `updateCredentials`).
          credentialsRef: resolvedCredentialsRef ?? '',
          enabledCapabilities,
          salesSpaceId,
        });
      } catch (error) {
        if (createdCredentialRef) {
          try {
            await this.credentials.delete(createdCredentialRef);
            this.logger.warn(
              `Rolled back orphaned credential ${createdCredentialRef} after connection create failure`
            );
          } catch (cleanupError) {
            this.logger.error(
              `Failed to roll back orphaned credential ${createdCredentialRef}: ${(cleanupError as Error).message}`
            );
          }
        }
        throw error;
      }

      this.logger.log(`Connection created successfully: ${connection.id} (${connection.name})`);
      // The intent row is also what tells the first poll this connection was
      // created AFTER the feature: an absent row means a legacy connection that
      // keeps reading its history. So every order-importing connection gets one,
      // defaulting to "now".
      if (orderSyncStart !== undefined || connection.enabledCapabilities.includes('OrderSource')) {
        await this.storeOrderSyncStart(connection, orderSyncStart ?? { mode: 'now' });
      }
      await this.enqueueInitialCatalogSync(connection);
      await this.enqueueInitialTaxonomySync(connection);
      if (setupItemId !== undefined && salesSpaceId !== null) {
        try {
          await this.salesSpaces.completeSetupItem(salesSpaceId, setupItemId, connection.id);
        } catch (error) {
          // The connection exists; failing the request would invite a second one.
          this.logger.warn(
            `Could not close setup item ${setupItemId} of sales space ${salesSpaceId}: ${(error as Error).message}`
          );
        }
      }
      await this.serviceChoices.settleOnlyCandidates(connection.id);
      return connection;
    } catch (error) {
      this.logger.error(`Failed to create connection: ${rest.name}`, error);
      throw error;
    }
  }

  /**
   * Refuse a source of products that belongs to another sales space (ADR-093): orders
   * follow the same link. Checked only when the link changes, so an unrelated
   * save is not refused for a state it did not create.
   */
  private async assertCatalogueOfSameSalesSpace(
    connection: Pick<Connection, 'id' | 'name' | 'salesSpaceId'>,
    config: ConnectionConfig,
    previous: ConnectionConfig | undefined
  ): Promise<void> {
    const named = config['masterCatalogConnectionId'];
    if (typeof named !== 'string' || named === '') return;
    if (named === previous?.['masterCatalogConnectionId']) return;
    if ((await this.salesSpaces.list()).length < 2) return;
    let shop: Connection;
    try {
      shop = await this.connectionPort.get(named);
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) return;
      throw error;
    }
    if ((shop.salesSpaceId ?? null) !== (connection.salesSpaceId ?? null)) {
      throw new ConnectionsOfDifferentSalesSpacesError(connection, shop);
    }
  }

  /**
   * A new account sends its orders to one shop (ADR-093). Accounts made before
   * that rule carry no such mark, so their orders go where they always went.
   * A shop gets no mark either: it names no other shop, so with the mark its own
   * orders would reach nobody, not even Subiekt GT, and the page has no choice to undo it.
   */
  private withOneShop(
    config: ConnectionConfig,
    enabledCapabilities: readonly string[],
    supportedCapabilities: readonly string[]
  ): ConnectionConfig {
    const present: unknown = config?.[ORDER_DESTINATION_CONFIG_KEY];
    return isSalesAccount(enabledCapabilities) &&
      !isOrderShop(enabledCapabilities, supportedCapabilities) &&
      (present === undefined || present === null)
      ? { ...config, [ORDER_DESTINATION_CONFIG_KEY]: ONE_SHOP_ORDER_DESTINATION }
      : config;
  }

  /**
   * Fill `config.masterCatalogConnectionId` for a new publishing connection
   * when the choice is not a choice: exactly one active connection holds the
   * product catalogue (#4457). Every offer build reads product data through
   * that key, and the builder has no fallback, so a connection created
   * without it fails every offer it ever creates.
   *
   * Left alone when the caller already said something (any present value,
   * including `''` = explicitly none), when the connection declares it has
   * no catalogue (`catalogueMode: 'none'`, #4281), and when there are 0 or 2+
   * candidates - picking one of two shops is the operator's call. Capability
   * driven, so it covers every marketplace and shop target, not only Allegro.
   * Best-effort: a failed lookup creates the connection unlinked, as before.
   */
  private async withDefaultMasterCatalog(
    config: ConnectionConfig,
    enabledCapabilities: readonly string[],
    salesSpaceId: string | null
  ): Promise<ConnectionConfig> {
    const publishes =
      enabledCapabilities.includes('OfferManager') ||
      enabledCapabilities.includes('ProductPublisher');
    const present = config['masterCatalogConnectionId'];
    if (!publishes || (present !== undefined && present !== null)) return config;
    if (readCatalogueMode(config) === 'none') return config;

    let candidates: Connection[];
    try {
      const severalSalesSpaces = (await this.salesSpaces.list()).length > 1;
      candidates = (await this.connectionPort.list({ status: 'active' })).filter(
        (c) =>
          c.enabledCapabilities.includes('ProductMaster') &&
          (!severalSalesSpaces || (salesSpaceId !== null && c.salesSpaceId === salesSpaceId))
      );
    } catch (error) {
      this.logger.warn(
        `Master catalogue default skipped: ${error instanceof Error ? error.message : String(error)}`
      );
      return config;
    }
    if (candidates.length !== 1) return config;

    this.logger.log(`Linking the new connection to its only catalogue: ${candidates[0].id}`);
    return { ...config, masterCatalogConnectionId: candidates[0].id };
  }

  /**
   * Best-effort initial product catalog bootstrap.
   *
   * Enqueues a single master.product.syncAll job when the connection has the
   * ProductMaster capability ENABLED - not merely supported by its adapter. An
   * adapter like Shoper supports both ProductMaster and ProductPublisher, and a
   * connection created as a publish destination only must not have the shop's
   * catalogue pulled into OpenLinker as master data. This is the same gate the
   * recurring scheduler applies (`requiredCapability` against
   * `enabledCapabilities`), so the bootstrap and the cron agree on which
   * connections are masters. The adapter-supported check stays as a guard for a
   * stored capability an upgraded adapter no longer declares.
   *
   * Like `enqueueInitialTaxonomySync`, NOT gated on status: a disabled
   * connection's adapter does not resolve, so it skips on its own.
   *
   * The idempotency key is stable per connection ID, so this is run-once: a
   * second call (a retry, a re-enable, ProductMaster switched off and on again)
   * collapses into the original job. That is the intended reading - the
   * recurring scheduler (OL_PRODUCT_SYNC_CRON) and the manual "Sync now" button
   * own ongoing re-sync, and this only makes the FIRST sync start now rather
   * than at the next cron tick.
   *
   * Failures here MUST NOT fail the connection write: the connection exists even
   * if the bootstrap enqueue fails; the scheduler picks it up at the next tick.
   */
  private async enqueueInitialCatalogSync(connection: Connection): Promise<void> {
    if (!connection.enabledCapabilities.includes('ProductMaster')) {
      return;
    }
    try {
      const { metadata } = await this.integrationsService.getAdapter(connection.id);
      if (!metadata.supportedCapabilities.includes('ProductMaster')) {
        return;
      }

      const jobRequest: SyncJobRequest = {
        jobType: 'master.product.syncAll',
        connectionId: connection.id,
        payload: { schemaVersion: 1 },
        idempotencyKey: `bootstrap:${connection.id}:product:syncAll`,
      };

      const { jobId, isExisting } = await this.jobEnqueue.enqueueJob(jobRequest);
      this.logger.log(
        `Bootstrap catalog sync ${isExisting ? 'already enqueued' : 'enqueued'} for connection ${connection.id}: ${jobId}`
      );
    } catch (error) {
      this.logger.warn(
        `Bootstrap catalog sync skipped for connection ${connection.id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Best-effort initial destination-taxonomy bootstrap (#2084).
   *
   * The category pickers read the `DestinationCategory` projection rather than
   * the live platform (ADR-037), and the only writer is an hourly scheduler
   * task — so without this a connection created at :24 shows an empty category
   * picker until :23 the next hour. That gap is what blocked #2085 from
   * delegating the shop-side read to the projection.
   *
   * Two triggers, both routed here: unconditionally at create, and on the
   * transition into `active`. Create is deliberately NOT gated on status —
   * `resolveScope` cannot resolve an adapter for a disabled connection and so
   * skips on its own, and encoding that rule twice gives it two places to drift
   * (mirrors `enqueueInitialCatalogSync`, which is also unconditional).
   *
   * Note what this does and does not promise: the sync handler runs one page
   * per job and does not self-reschedule, so this makes the walk START
   * immediately rather than up to an hour later. A shop tree is small enough to
   * finish in that first run; a marketplace tree still spans several ticks.
   *
   * Failures MUST NOT fail the connection write — the connection is genuinely
   * created/enabled even if the enqueue fails, and the hourly task is the
   * backstop.
   */
  private async enqueueInitialTaxonomySync(connection: Connection): Promise<void> {
    try {
      // Throws TaxonomySourceUnavailableException when the connection exposes
      // no taxonomy source, which doubles as the capability gate: nothing to
      // browse => nothing to bootstrap.
      const scope = await this.destinationTaxonomy.resolveScope(connection.id);

      // AC-4: a second marketplace connection joins an owner-keyed scope that
      // is already populated, and the per-scope lock only prevents a
      // CONCURRENT walk — an owner synced an hour ago has a free lock and would
      // be fully re-walked (thousands of platform calls). A synced scope always
      // has roots, so a non-empty root level is a sound "already bootstrapped".
      // A shop scope is connection-keyed and therefore always empty here.
      const roots = await this.destinationTaxonomy.browse(connection.id);
      if (roots.length > 0) {
        this.logger.debug(
          `Taxonomy bootstrap skipped for connection ${connection.id}: scope already populated (${roots.length} root categories)`
        );
        return;
      }

      const jobRequest: SyncJobRequest = {
        jobType: 'destination.taxonomy.sync',
        connectionId: connection.id,
        payload: { schemaVersion: 1, taxonomyOwner: scope.taxonomyOwner },
        // Run-once per connection, unlike the scheduler's per-tick timestamped
        // key. A re-enable after a disable therefore collapses into this key
        // and enqueues nothing — correct, because `disable()` does not delete
        // projection rows, so a re-enabled connection still has its tree.
        idempotencyKey: `bootstrap:${connection.id}:taxonomy:sync`,
      };

      const { jobId, isExisting } = await this.jobEnqueue.enqueueJob(jobRequest);
      this.logger.log(
        `Bootstrap taxonomy sync ${isExisting ? 'already enqueued' : 'enqueued'} for connection ${connection.id}: ${jobId}`
      );
    } catch (error) {
      this.logger.warn(
        `Bootstrap taxonomy sync skipped for connection ${connection.id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async list(filters?: ConnectionFilters): Promise<Connection[]> {
    try {
      this.logger.debug(
        `Listing connections${filters ? ` with filters: ${JSON.stringify(filters)}` : ''}`
      );
      const connections = await this.connectionPort.list(filters);
      this.logger.debug(`Found ${connections.length} connection(s)`);
      return connections;
    } catch (error) {
      this.logger.error('Failed to list connections', error);
      throw error;
    }
  }

  async get(connectionId: string): Promise<Connection> {
    try {
      this.logger.debug(`Getting connection: ${connectionId}`);
      const connection = await this.connectionPort.get(connectionId);
      this.logger.debug(
        `Connection retrieved: ${connection.id} (${connection.name}, status: ${connection.status})`
      );
      this.warnOnLegacyMasterPublisher(connection);
      return connection;
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) {
        this.logger.warn(`Connection not found: ${connectionId}`);
        throw connectionNotFound(connectionId, error.message);
      }
      this.logger.error(`Failed to get connection: ${connectionId}`, error);
      throw error;
    }
  }

  async update(connectionId: string, input: ConnectionUpdateInput): Promise<Connection> {
    return (await this.updateWithEffects(connectionId, input)).connection;
  }

  /**
   * `update`, plus what the save did besides the row (#4460): how many queued
   * jobs of a capability switched off were discarded. `null` when a discard was
   * attempted and failed, so a caller never reports a count that did not happen.
   */
  async updateWithEffects(
    connectionId: string,
    input: ConnectionUpdateInput
  ): Promise<ConnectionUpdateResult> {
    const { orderSyncStart, configPatch, ...patch } = input;
    try {
      if (configPatch !== undefined && patch.config !== undefined) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'CONNECTION_CONFIG_INPUT_AMBIGUOUS',
          'Send either config (the whole config) or configPatch (keys to merge), not both'
        );
      }
      this.logger.log(
        `Updating connection: ${connectionId}${patch.status ? ` (status: ${patch.status})` : ''}`
      );

      const existing = await this.connectionPort.get(connectionId);
      // #4387 - a merge is validated as the whole config it produces, so every
      // check below sees the same shape a full replacement would give it.
      if (configPatch !== undefined) {
        patch.config = { ...existing.config, ...configPatch };
      } else if (patch.config !== undefined) {
        // #3775 - the payment map is owned by PUT .../payment-methods/map (a
        // configPatch). A whole config is a settings form that may have been
        // loaded before an answer there, so it keeps the stored map, never its own.
        const config = { ...patch.config };
        delete config[PAYMENT_METHOD_MAP_CONFIG_KEY];
        const storedMap = existing.config?.[PAYMENT_METHOD_MAP_CONFIG_KEY];
        patch.config =
          storedMap === undefined ? config : { ...config, [PAYMENT_METHOD_MAP_CONFIG_KEY]: storedMap };
      }

      // #3657 — `archived` is reachable only through archive(), which also
      // removes the credential; a plain PATCH must not produce an archived row
      // that still holds one. And an archived row leaves only through
      // restore(), so it cannot be re-enabled around the step that makes an
      // operator re-enter its credentials.
      if (patch.status === 'archived') {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'CONNECTION_ARCHIVE_NOT_BY_STATUS',
          'A connection is archived with PATCH /connections/:id/archive, not by setting its status'
        );
      }
      if (existing.status === 'archived' && patch.status !== undefined) {
        throw codedHttpError(
          HttpStatus.CONFLICT,
          'CONNECTION_ARCHIVED',
          `Connection ${connectionId} is archived; restore it with PATCH /connections/:id/restore first`,
          { connectionId }
        );
      }

      if (patch.adapterKey !== undefined && patch.adapterKey !== existing.adapterKey) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'CONNECTION_ADAPTER_KEY_IMMUTABLE',
          `adapterKey is immutable after connection creation (current: ${existing.adapterKey ?? 'derived from platformType'})`,
          { current: existing.adapterKey ?? '' }
        );
      }

      // Resolve adapter metadata once for both validation branches below.
      // The capability-check and the #437 / #587 config-shape-validation
      // branch both need the connection's adapterKey; resolving once keeps
      // them in lockstep and avoids a duplicate registry lookup when a patch
      // carries both fields. We only resolve when at least one branch will
      // consume the result, so a name-only patch (`patch = { name }`) stays
      // free of an extra call.
      const needsAdapterMetadata =
        patch.enabledCapabilities !== undefined ||
        patch.config !== undefined ||
        orderSyncStart !== undefined;
      const metadata = needsAdapterMetadata
        ? await this.integrationsService.resolveAdapterMetadata({
            platformType: existing.platformType,
            adapterKey: existing.adapterKey,
          })
        : null;

      if (patch.enabledCapabilities !== undefined && metadata) {
        const invalid = patch.enabledCapabilities.filter(
          (c) => !metadata.supportedCapabilities.includes(c)
        );
        if (invalid.length > 0) {
          throw capabilitiesUnsupported(metadata.adapterKey, invalid);
        }
        this.assertNoWriteBackAuthorityConflict(patch.enabledCapabilities);
        this.assertNotMasterAndPublisher(
          patch.enabledCapabilities,
          existing.enabledCapabilities,
          metadata.supportedCapabilities
        );
      }

      if (orderSyncStart !== undefined && metadata) {
        this.assertOrderSyncStart(
          orderSyncStart,
          metadata.orderSyncStartModes,
          patch.enabledCapabilities ?? existing.enabledCapabilities,
          metadata.orderWindowImport === true
        );
      }

      // #437 / #587 — close the DTO bypass on `Connection.config`. The
      // HTTP-layer `UpdateConnectionDto.config: Record<string, unknown>`
      // erases the typed shape at the controller boundary, so the nested
      // platform-specific decorators never run. Re-validate via the
      // adapterKey-keyed registry before persistence. `existing.adapterKey`
      // may be undefined when the connection was created without an explicit
      // override, so the resolved adapterKey above falls back to the
      // platform default via `resolveAdapterMetadata`.
      // Turning Fiscalization on can make a stored legacy batched model apply
      // to receipts, with no config in the patch.
      if (patch.config === undefined && patch.enabledCapabilities !== undefined) {
        this.assertReceiptNotBatched(
          existing.config,
          patch.enabledCapabilities,
          existing.config,
          existing.enabledCapabilities
        );
      }
      if (patch.config !== undefined && metadata) {
        this.validateRateLimitConfig(patch.config);
        this.validateStockAndPricingConfig(patch.config);
        this.validateBuyerDataRetentionConfig(patch.config);
        this.validateFulfilmentOwnedByDestinationConfig(patch.config);
        this.validatePaymentWritebackConfig(patch.config);
        this.validateCatalogueModeConfig(patch.config);
        this.validateSendUnmappedAttributesConfig(patch.config);
        this.validateCatalogueStreamConfig(patch.config, metadata);
        this.validateAutoDispatchConfig(patch.config);
        await this.validateDeliveryOnDocumentsConfig(patch.config);
        this.validateGiftOnDocumentsConfig(patch.config);
        this.validateBuyerEmailsConfig(
          patch.config,
          patch.enabledCapabilities ?? existing.enabledCapabilities,
          existing.config
        );
        this.validateSalesDocumentBatchConfig(patch.config);
        this.assertReceiptNotBatched(
          patch.config,
          patch.enabledCapabilities ?? existing.enabledCapabilities,
          existing.config,
          existing.enabledCapabilities
        );
        await this.validateStockLocationOverride(patch.config, existing.config);
        await this.assertCatalogueOfSameSalesSpace(existing, patch.config, existing.config);
        await this.validateConfigShape(metadata.adapterKey, patch.config, existing.config);
        // #2407 — inside this branch, which is correct ONLY because a patch
        // omitting both `config` and `configPatch` cannot move the A2 claim. A
        // `configPatch` reaches here as the merged whole config (#4387), so the
        // claim is checked against what the merge will store.
        await this.assertRouterEnablementPreconditions(patch.config, existing.config);
        // #3391 — exclude this connection's own row from the collision check.
        await this.assertUniqueConfigKeys(metadata, patch.config, connectionId);
      }

      // The merge itself happens under the row lock in the repository, so a
      // peer's save of another key between our read and this write survives.
      const connection = await this.connectionPort.update(
        connectionId,
        configPatch !== undefined ? { ...patch, config: undefined, configPatch } : patch
      );
      this.logger.log(
        `Connection updated successfully: ${connection.id} (status: ${connection.status})`
      );

      // #2084 — a connection created disabled skips the create-time bootstrap
      // (its adapter cannot resolve), so enabling it is the moment its taxonomy
      // first becomes fetchable. Tested against the PERSISTED status, not
      // `patch.status`: a patch omitting status must not read as a transition.
      const becameActive = existing.status !== 'active' && connection.status === 'active';
      if (becameActive) {
        await this.enqueueInitialTaxonomySync(connection);
      }

      // The catalogue bootstrap follows the same transition rule, plus the one
      // it has that taxonomy does not: ProductMaster switched on for a
      // connection created without it (create skipped the bootstrap then).
      // Compared against the PERSISTED capabilities, so a patch that does not
      // touch them is never a transition.
      const productMasterEnabled =
        !existing.enabledCapabilities.includes('ProductMaster') &&
        connection.enabledCapabilities.includes('ProductMaster');
      if (becameActive || productMasterEnabled) {
        await this.enqueueInitialCatalogSync(connection);
      }

      // #4228 - OrderSource switched on for a connection created without it:
      // create wrote no intent then, and with none the first poll reads the whole
      // history (the legacy reading). Compared against the PERSISTED capabilities,
      // and never over an existing feed position, marker or intent.
      const orderSourceEnabled =
        !existing.enabledCapabilities.includes('OrderSource') &&
        connection.enabledCapabilities.includes('OrderSource');
      if (orderSourceEnabled) {
        await this.storeOrderSyncStartForNewOrderSource(connection, orderSyncStart);
      }

      const removedQueuedJobs = await this.discardJobsOfDisabledCapabilities(existing, connection);
      return { connection, removedQueuedJobs };
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) {
        this.logger.warn(`Connection not found for update: ${connectionId}`);
        throw connectionNotFound(connectionId, error.message);
      }
      this.logger.error(`Failed to update connection: ${connectionId}`, error);
      throw error;
    }
  }

  /**
   * Discard the queued scheduled jobs of every capability this save switched
   * off (#4460). Best-effort: the save has already happened, and a job left
   * behind only fails into a `dead` row as it did before, so a failure here is
   * logged and reported as `null`, never thrown.
   */
  private async discardJobsOfDisabledCapabilities(
    before: Connection,
    after: Connection
  ): Promise<number | null> {
    const disabled = before.enabledCapabilities.filter(
      (c) => !after.enabledCapabilities.includes(c)
    );
    const jobTypes = jobTypesToDiscardOnCapabilityOff(disabled, after.enabledCapabilities);
    if (jobTypes.length === 0) {
      return 0;
    }
    try {
      const removed = await this.syncJobs.discardQueuedJobs(after.id, jobTypes);
      this.logger.log(
        `Discarded ${removed} queued job(s) of disabled capabilities [${disabled.join(', ')}] on connection ${after.id}`
      );
      return removed;
    } catch (error) {
      this.logger.error(
        `Failed to discard queued jobs of disabled capabilities on connection ${after.id}`,
        error instanceof Error ? error.stack : undefined
      );
      return null;
    }
  }

  async updateCredentials(
    connectionId: string,
    credentials: Record<string, unknown>
  ): Promise<void> {
    const connection = await this.get(connectionId);
    // #3657 — archiving deleted the credential on purpose; storing a new one
    // on a row that is still archived would re-arm a connection nobody can see.
    if (connection.status === 'archived') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CONNECTION_ARCHIVED',
        `Connection ${connectionId} is archived; restore it before entering credentials`,
        { connectionId }
      );
    }
    if (connection.credentialsRef === '') {
      await this.storeFirstCredentials(connection, credentials);
      return;
    }
    if (!connection.credentialsRef.startsWith('db:')) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CREDENTIALS_ROTATION_UNSUPPORTED',
        `Connection ${connectionId} does not have a db-backed credentials reference ` +
          `(current: ${connection.credentialsRef}); in-place credential rotation is not supported`,
        { connectionId }
      );
    }
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    const resolvedCredentials = await this.rewriteCredentials(metadata.adapterKey, credentials);
    const ref = connection.credentialsRef.slice('db:'.length);
    // Merge onto the existing stored credentials rather than replacing the
    // whole blob: callers only send the fields they actually changed (e.g.
    // rotating just `apiKey`), and a full replace would silently delete any
    // other previously-stored field (e.g. Erli's optional Allegro
    // `allegroClientId`/`allegroClientSecret` pair, #1401 review).
    const existing = await this.credentials.getByRef(ref);
    const mergedCredentials = { ...existing.credentialsJson, ...resolvedCredentials };
    await this.validateCredentialsShape(metadata.adapterKey, mergedCredentials);
    await this.credentials.update(ref, { credentialsJson: mergedCredentials });
    this.logger.log(`Rotated credentials for connection ${connectionId}`);
    // #4446 - a rotation is the operator's statement that the auth problem is
    // fixed. Only the runner's `needs_reauth` flag is cleared: `disabled` is an
    // operator decision. The new credentials are not tested here; a wrong one
    // fails the next job and the runner flags the connection again.
    // OAuth re-auth calls update(status: 'active') after this, so its
    // becameActive bootstrap no longer fires on reconnect; harmless, as the
    // taxonomy/catalog bootstrap keys are run-once per connection.
    if (connection.status === 'needs_reauth') {
      await this.connectionPort.update(connectionId, { status: 'active' });
      this.logger.log(
        `Cleared needs_reauth for connection ${connectionId} after credential rotation`
      );
    }
  }

  /**
   * #3657 — a connection whose credential was removed by archive() gets one
   * back here, once it has been restored. Nothing to merge onto, so the shape
   * is validated against the payload alone (the same order `create()` uses).
   * A credential-less adapter (ADR-055, e.g. the OMS) is refused: a row nothing
   * ever reads would be encrypted and stored for no reason.
   */
  private async storeFirstCredentials(
    connection: Connection,
    credentials: Record<string, unknown>
  ): Promise<void> {
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: connection.platformType,
      adapterKey: connection.adapterKey,
    });
    if (!resolveRequiresCredentials(metadata)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'CREDENTIALS_NOT_ACCEPTED',
        `Connection ${connection.id} uses an adapter that takes no credentials`,
        { connectionId: connection.id }
      );
    }
    const resolvedCredentials = await this.rewriteCredentials(metadata.adapterKey, credentials);
    await this.validateCredentialsShape(metadata.adapterKey, resolvedCredentials);
    const ref = randomUUID();
    await this.credentials.create({
      ref,
      platformType: connection.platformType,
      credentialsJson: resolvedCredentials,
    });
    try {
      await this.connectionPort.update(connection.id, { credentialsRef: `db:${ref}` });
    } catch (error) {
      // Same best-effort cleanup as create(): never leave an unreferenced
      // encrypted row behind.
      await this.credentials.delete(ref).catch(() => undefined);
      throw error;
    }
    this.logger.log(`Stored credentials for connection ${connection.id} (ref: db:${ref})`);
  }

  async archive(connectionId: string): Promise<Connection> {
    const existing = await this.get(connectionId);
    if (existing.status === 'archived') {
      return existing;
    }
    if (existing.status !== 'disabled') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CONNECTION_NOT_DISABLED',
        `Connection ${connectionId} is ${existing.status}; disable it before archiving`,
        { status: existing.status }
      );
    }
    // Declared by the adapter, never inferred from platformType (ADR-055):
    // the OL-OMS connection holds routing authority claims and is disabled,
    // never archived. See AdapterMetadata.archivable.
    const metadata = await this.integrationsService.resolveAdapterMetadata({
      platformType: existing.platformType,
      adapterKey: existing.adapterKey,
    });
    if (!resolveArchivable(metadata)) {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CONNECTION_NOT_ARCHIVABLE',
        `Connection ${connectionId} cannot be archived (${metadata.adapterKey}); keep it disabled instead`,
        { adapterKey: metadata.adapterKey }
      );
    }
    // The pairing is a JSONB value with no FK, so only this service can refuse
    // (the LocationInUseError precedent, #2316). Archiving the target would
    // drop it from list(), and the referrers' mapping pages resolve their
    // catalog through that list - they would report a pairing that is correct
    // as "could not be found".
    const referrers = await this.findMasterCatalogReferrers(connectionId);
    if (referrers.length > 0) {
      throw new ConnectionInUseException(connectionId, 'master-catalog-referenced', referrers);
    }
    // Credential first, row second. A crash between the two leaves a disabled
    // connection pointing at a missing credential - it fails loudly on enable
    // and archiving again finishes the job. The reverse order could leave an
    // archived row still holding a live credential.
    if (existing.credentialsRef.startsWith('db:')) {
      const removed = await this.credentials.delete(existing.credentialsRef.slice('db:'.length));
      if (!removed) {
        this.logger.warn(
          `Credential row for connection ${connectionId} was already gone while archiving`
        );
      }
    }
    const connection = await this.connectionPort.update(connectionId, {
      status: 'archived',
      credentialsRef: '',
    });
    this.httpTransportFactory.evict(connectionId);
    await this.runArchiveHook(metadata.adapterKey, connection);
    this.logger.log(`Connection archived: ${connection.id} (${connection.name})`);
    return connection;
  }

  /**
   * Plugin-held state derived from the deleted credential (a minted token in
   * the shared cache, #3974) is the plugin's to drop. Best effort: the archive
   * has already happened, so a failing hook is logged, never surfaced.
   */
  private async runArchiveHook(adapterKey: string, connection: Connection): Promise<void> {
    const hook = this.connectionArchiveHookRegistry.get(adapterKey);
    if (!hook) return;
    try {
      await hook.onArchived(connection);
    } catch (error) {
      this.logger.warn(
        `Archive cleanup for connection ${connection.id} (${adapterKey}) failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * Non-archived connections whose `config.masterCatalogConnectionId` names
   * `connectionId`. `list()` already leaves archived rows out, which is the
   * point: an archived referrer is invisible too, so it blocks nothing.
   */
  private async findMasterCatalogReferrers(connectionId: string): Promise<ConnectionReferrer[]> {
    const connections = await this.connectionPort.list();
    return connections
      .filter(
        (candidate) =>
          candidate.id !== connectionId &&
          candidate.config?.['masterCatalogConnectionId'] === connectionId
      )
      .map((candidate) => ({ id: candidate.id, name: candidate.name }));
  }

  async restore(connectionId: string): Promise<Connection> {
    const existing = await this.get(connectionId);
    if (existing.status !== 'archived') {
      throw codedHttpError(
        HttpStatus.CONFLICT,
        'CONNECTION_NOT_ARCHIVED',
        `Connection ${connectionId} is ${existing.status}; only an archived connection can be restored`,
        { status: existing.status }
      );
    }
    const connection = await this.connectionPort.update(connectionId, { status: 'disabled' });
    this.logger.log(`Connection restored: ${connection.id} (${connection.name})`);
    return connection;
  }

  async disable(connectionId: string): Promise<Connection> {
    try {
      this.logger.log(`Disabling connection: ${connectionId}`);
      const connection = await this.connectionPort.disable(connectionId);
      // A disabled connection sends no more outbound traffic — drop its
      // rate-limiter/transport-cache state instead of leaking it for the
      // rest of the process lifetime. Re-enabling lazily rebuilds it (idle
      // state, no carried queue) on the next call.
      this.httpTransportFactory.evict(connectionId);
      this.logger.log(`Connection disabled successfully: ${connection.id} (${connection.name})`);
      return connection;
    } catch (error) {
      if (error instanceof ConnectionNotFoundException) {
        this.logger.warn(`Connection not found for disable: ${connectionId}`);
        throw connectionNotFound(connectionId, error.message);
      }
      this.logger.error(`Failed to disable connection: ${connectionId}`, error);
      throw error;
    }
  }
}

/**
 * The config field that makes this connection batch fiscal receipts, or `null`
 * when it does not. The kind-scoped key always counts; the legacy key only on a
 * connection that registers receipts (see `assertReceiptNotBatched`).
 */
function batchedReceiptField(
  config: Record<string, unknown> | undefined,
  capabilities: readonly string[]
): string | null {
  const resolved = resolveTriggerModelForKind(config, 'fiscal-receipt');
  if (resolved.model !== 'batched') return null;
  if (resolved.source === 'kind') return 'config.salesDocument.triggerModels.fiscal-receipt';
  return capabilities.includes('Fiscalization') ? 'config.invoicing.triggerModel' : null;
}
