/**
 * Mapping Options Controller (#472 / #473 / #474 / #479)
 *
 * Capability-scoped routes for the carrier-mapping UI dropdowns. Each handler
 * resolves the platform adapter via `IIntegrationsService.getCapabilityAdapter`,
 * narrows it through the appropriate type guard
 * (`isDestinationOptionsReader` / `isSourceOptionsReader`), and returns the
 * live `MappingOption[]` list. Adapters that don't implement the relevant
 * sub-capability cause a `501 Not Implemented`; FE renders an empty dropdown
 * with a clear message.
 *
 * Replaces the eight legacy platform-prefixed routes (`allegro/*`,
 * `prestashop/*`) and the seven hardcoded option constants. The routes drop
 * the platform prefix from the URL because `connectionId` already
 * disambiguates the platform via `ConnectionService`.
 *
 * #479 — Partner resolution. The Allegro→PrestaShop mappings page lives at
 * `/connections/{connectionId}/mappings` and renders source options from the
 * Allegro connection plus destination options from its PrestaShop partner.
 * Source and destination capabilities live on different connections, so the
 * URL `connectionId` is mapped to the partner via `Connection.config.master
 * CatalogConnectionId` before each `getCapabilityAdapter` call.
 *
 * Categories endpoints continue to use `categoriesCacheService` directly —
 * they're already live-data and the cache is the right architecture for
 * tree-structured taxonomies; only the URL changed.
 *
 * Every route here is a read-only `@Get`, so the class-level `@Roles` is
 * relaxed to admin/operator/viewer (#1652) — a demo viewer can browse the
 * bulk-offer-wizard category tree and other mapping-option dropdowns without
 * a 403.
 *
 * @module apps/api/src/mappings/http
 */

import {
  Controller,
  Get,
  Param,
  Query,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  CONNECTION_PORT_TOKEN,
  type Connection,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import {
  isDestinationOptionsReader,
  isNativeOrderStatusReader,
  isSourceOptionsReader,
  type DestinationOptionsReader,
  type MappingOption,
  type OrderProcessorManagerPort,
  type OrderSourcePort,
  type SourceOptionsReader,
} from '@openlinker/core/orders';

import { Roles } from '../../auth/decorators/roles.decorator';
import { MappingOptionResponseDto } from './dto/mapping-option-response.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { AllegroCategoryResponseDto } from './dto/allegro-category-response.dto';
import { CategoryPathNodeResponseDto } from './dto/category-path-node-response.dto';
import { ICategoriesCacheService } from '../../categories/categories-cache.service.interface';
import {
  DESTINATION_TAXONOMY_SERVICE_TOKEN,
  IDestinationTaxonomyService,
} from '@openlinker/core/listings';
import { CATEGORIES_CACHE_SERVICE_TOKEN } from '../../categories/categories.tokens';

/**
 * Capabilities the resolved partner must advertise per side (#1738). Checked
 * against adapter metadata (a metadata-only `getAdapter` lookup) so the
 * resolution is capability-driven — no `platformType` literals — and a
 * connection that can never serve the requested side fails with a clean 400
 * instead of a downstream capability-gate error.
 */
const SOURCE_CAPABILITY = 'OrderSource';
const DESTINATION_CAPABILITY = 'OrderProcessorManager';

type ResolvedSide = 'source' | 'destination';

@Roles('admin', 'operator', 'viewer')
@ApiBearerAuth()
@ApiTags('mappings')
@Controller('connections/:connectionId/mappings/options')
export class MappingOptionsController {
  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    // Still injected for `destination/categories` only — see the Categories
    // section comment. Every marketplace read moved to the projection.
    @Inject(CATEGORIES_CACHE_SERVICE_TOKEN)
    private readonly categoriesCacheService: ICategoriesCacheService,
    @Inject(DESTINATION_TAXONOMY_SERVICE_TOKEN)
    private readonly taxonomyService: IDestinationTaxonomyService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort
  ) {}

  // ── Destination side (e.g. PrestaShop OrderProcessorManager) ────────────

  @Get('destination/carriers')
  @ApiOperation({ summary: 'List destination-platform carriers (live)' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No PrestaShop partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement DestinationOptionsReader' })
  async getDestinationCarriers(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveDestinationOptions(connectionId, 'listCarriers');
  }

  @Get('destination/order-statuses')
  @ApiOperation({ summary: 'List destination-platform order statuses (live)' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No PrestaShop partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement DestinationOptionsReader' })
  async getDestinationOrderStatuses(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveDestinationOptions(connectionId, 'listOrderStatuses');
  }

  @Get('destination/payment-methods')
  @ApiOperation({ summary: 'List destination-platform payment methods (live)' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No PrestaShop partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement DestinationOptionsReader' })
  async getDestinationPaymentMethods(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveDestinationOptions(connectionId, 'listPaymentMethods');
  }

  // ── Source side (e.g. Allegro OrderSource) ──────────────────────────────

  @Get('source/order-statuses')
  @ApiOperation({ summary: 'List source-platform order statuses' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No Allegro partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement SourceOptionsReader' })
  async getSourceOrderStatuses(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveSourceOptions(connectionId, 'listOrderStatuses');
  }

  @Get('source/native-order-statuses')
  @ApiOperation({
    summary: "List the connection's own order statuses by native id (never the paired master's)",
  })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'The connection does not have OrderSource enabled' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement NativeOrderStatusReader' })
  async getSourceNativeOrderStatuses(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.readNativeOrderStatuses(await this.connectionPort.get(connectionId));
  }

  @Get('source/delivery-methods')
  @ApiOperation({ summary: 'List source-platform delivery methods (carriers, with human labels)' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No Allegro partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement SourceOptionsReader' })
  async getSourceDeliveryMethods(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveSourceOptions(connectionId, 'listDeliveryMethods');
  }

  @Get('source/payment-methods')
  @ApiOperation({ summary: 'List source-platform payment methods' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [MappingOptionResponseDto] })
  @ApiResponse({ status: 400, description: 'No Allegro partner is paired with this connection' })
  @ApiResponse({ status: 501, description: 'Adapter does not implement SourceOptionsReader' })
  async getSourcePaymentMethods(
    @Param('connectionId') connectionId: string
  ): Promise<MappingOptionResponseDto[]> {
    return this.resolveSourceOptions(connectionId, 'listPaymentMethods');
  }

  // ── Categories ──────────────────────────────────────────────────────────
  //
  // The marketplace routes below read the neutral destination-taxonomy
  // projection (#2074, ADR-037) — never the live platform.
  //
  // `destination/categories` deliberately does NOT: it resolves ProductMaster,
  // and the projection models only marketplace-owner and shop-connection
  // scopes, not a master catalog. Its DTO also carries `depth` / `active`,
  // which the projection has no column for. Modelling that third taxonomy kind
  // is what Wave 3 needs before `CategoriesCacheService` can be deleted.
  //
  // NOTE ON VOCABULARY: here `source` is the MARKETPLACE and `destination` is
  // the master shop — the opposite of ADR-023's mapping direction. The routes
  // are keyed on the marketplace connection (#1784).

  @Get('destination/categories')
  @ApiOperation({
    summary: 'List destination-platform (master catalog) categories — live, uncached',
    description:
      'Resolves ProductMaster and calls the platform on every request. Deliberately not moved to the destination-taxonomy projection (#2074): that model covers marketplace-owner and shop-connection scopes, not a master catalog. The previous "cached" wording was wrong — there is no cache on this path.',
  })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, description: 'Array of platform categories' })
  async getDestinationCategories(@Param('connectionId') connectionId: string): Promise<unknown[]> {
    return this.categoriesCacheService.getPrestashopCategories(connectionId);
  }

  @Get('source/categories')
  @ApiOperation({
    summary: 'Browse source-platform category tree (destination-taxonomy projection)',
    description:
      'Reads the synced projection, never the live platform (ADR-037). An empty array means the taxonomy has not synced for this connection yet, not that the platform has no categories.',
  })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiQuery({
    name: 'parentId',
    required: false,
    type: String,
    description: 'Parent category ID (omit for root)',
  })
  @ApiResponse({ status: 200, type: [AllegroCategoryResponseDto] })
  // Resolves through the same DestinationTaxonomyService.resolveScope chain as
  // TaxonomyController (#2146 fixed the shared capability probe there) — a
  // nonexistent/disabled connection now reaches these codes here too, for
  // free, even though this route wasn't in #2146's file list.
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'Connection disabled' })
  @ApiResponse({
    status: 422,
    description:
      'No taxonomy source could be resolved — the connection exists and is active, but exposes no category browser',
  })
  async getSourceCategories(
    @Param('connectionId') connectionId: string,
    @Query('parentId') parentId?: string
  ): Promise<AllegroCategoryResponseDto[]> {
    const categories = await this.taxonomyService.browse(connectionId, parentId);
    return categories.map((c) =>
      AllegroCategoryResponseDto.fromDomain({
        id: c.externalId,
        name: c.name,
        parentId: c.parentId,
        // `DestinationCategory.leaf` is nullable because a SHOP node has no leaf
        // concept (ADR-024). This route is marketplace-scoped and the sync writes
        // a boolean for every marketplace node, so the fallback is unreachable —
        // it exists to satisfy the DTO's non-nullable `leaf`, not to guess.
        leaf: c.leaf ?? false,
      })
    );
  }

  @Get('source/categories/:categoryId/path')
  @ApiOperation({
    summary: 'Resolve a source-platform category id to its root-to-leaf breadcrumb (#1741)',
  })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiParam({ name: 'categoryId', type: String })
  @ApiResponse({ status: 200, type: [CategoryPathNodeResponseDto] })
  // See the note on `getSourceCategories` above — same shared resolution
  // chain, same restored codes (#2146).
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'Connection disabled' })
  @ApiResponse({
    status: 422,
    description:
      'No taxonomy source could be resolved — the connection exists and is active, but exposes no category browser',
  })
  async getSourceCategoryPath(
    @Param('connectionId') connectionId: string,
    @Param('categoryId') categoryId: string
  ): Promise<CategoryPathNodeResponseDto[]> {
    const path = await this.taxonomyService.path(connectionId, categoryId);
    return path.map((n) => CategoryPathNodeResponseDto.fromDomain(n));
  }

  // ── Private helpers (#472 §5.5 / #479) ──────────────────────────────────

  /**
   * Resolves the destination adapter, narrows via `isDestinationOptionsReader`,
   * and invokes the named method. Centralises the resolve+narrow+invoke
   * pattern that would otherwise repeat across three near-identical handlers.
   *
   * #479: the URL `connectionId` may be the Allegro source connection — in
   * that case `resolvePartnerConnectionId` returns its paired PrestaShop id,
   * which is the connection that actually carries the OrderProcessorManager
   * capability.
   */
  private async resolveDestinationOptions<K extends keyof DestinationOptionsReader>(
    connectionId: string,
    method: K
  ): Promise<MappingOptionResponseDto[]> {
    // ConnectionPort.get throws ConnectionNotFoundException for unknown ids;
    // that propagates through Nest as a 404 - existing behaviour.
    const url = await this.connectionPort.get(connectionId);
    const partnerConnectionId = await this.resolvePartnerConnectionId(url, 'destination');
    const adapter = await this.integrationsService.getCapabilityAdapter<OrderProcessorManagerPort>(
      partnerConnectionId,
      'OrderProcessorManager'
    );
    if (!isDestinationOptionsReader(adapter)) {
      throw codedHttpError(
        HttpStatus.NOT_IMPLEMENTED,
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Adapter for connection ${partnerConnectionId} does not implement DestinationOptionsReader`,
        { capability: 'DestinationOptionsReader', connectionId: partnerConnectionId }
      );
    }
    return adapter[method]();
  }

  /**
   * Source-side counterpart to `resolveDestinationOptions`. Same shape, but
   * resolves `OrderSourcePort` and narrows via `isSourceOptionsReader`.
   */
  private async resolveSourceOptions<K extends keyof SourceOptionsReader>(
    connectionId: string,
    method: K
  ): Promise<MappingOptionResponseDto[]> {
    const url = await this.connectionPort.get(connectionId);
    const partnerConnectionId = await this.resolvePartnerConnectionId(url, 'source');
    const adapter = await this.integrationsService.getCapabilityAdapter<OrderSourcePort>(
      partnerConnectionId,
      'OrderSource'
    );
    if (!isSourceOptionsReader(adapter)) {
      throw codedHttpError(
        HttpStatus.NOT_IMPLEMENTED,
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Adapter for connection ${partnerConnectionId} does not implement SourceOptionsReader`,
        { capability: 'SourceOptionsReader', connectionId: partnerConnectionId }
      );
    }
    return adapter[method]();
  }

  /**
   * Map the URL connection to the connection that actually carries the
   * requested side's capability. Pairing-first + capability-checked (#1738 —
   * previously a hard-coded Allegro→PrestaShop platform switch): the pairing
   * key is `config.masterCatalogConnectionId`, stamped on every marketplace /
   * shop connection that points at a master (Allegro, Erli, WooCommerce).
   *
   * Resolution table:
   *
   * | URL connection            | side        | Returns                                            |
   * |---------------------------|-------------|-----------------------------------------------------|
   * | has pairing key (source)  | source      | URL connection (must advertise OrderSource)         |
   * | has pairing key (source)  | destination | the paired master from the pairing key              |
   * | no pairing key (master)   | source      | the single active OrderSource paired at the URL id, |
   * |                           |             | else the URL connection when it has OrderSource on  |
   * | no pairing key (master)   | destination | URL connection (must advertise OrderProcessorManager) |
   *
   * Throws `BadRequestException` (NOT 501/404) for "no partner configured",
   * "ambiguous partner", and "capability missing" — operator-input issues, not
   * server faults; the FE alert should point at the connection-edit page.
   */
  private async resolvePartnerConnectionId(url: Connection, side: ResolvedSide): Promise<string> {
    const pairedMasterId = readMasterCatalogConnectionId(url);

    if (side === 'source') {
      if (pairedMasterId) {
        // The URL connection points at a master, so it IS the order source.
        await this.assertAdvertisesCapability(url, SOURCE_CAPABILITY);
        return url.id;
      }
      // The URL connection is a master/destination: reverse-lookup the single
      // active source paired to it. Filter by `status: 'active'` because a
      // disabled pairing isn't a real partner, and by advertised capability so
      // a paired non-source (another shop syncing the same catalog) is never
      // offered as the source.
      // TODO(#479): when `ConnectionFilters` grows a `configKeyEquals` shape,
      // push the pairing filter into the repository.
      const candidates = await this.connectionPort.list({ status: 'active' });
      const pairedHere = candidates.filter((c) => readMasterCatalogConnectionId(c) === url.id);
      const paired: Connection[] = [];
      for (const candidate of pairedHere) {
        if (await this.advertisesCapability(candidate.id, SOURCE_CAPABILITY)) {
          paired.push(candidate);
        }
      }
      if (paired.length === 0) {
        // A shop that only sources its own orders (a Shoper connection with no
        // master, #4465) has no partner to point at: it is its own source.
        if (url.enabledCapabilities.includes(SOURCE_CAPABILITY)) {
          return url.id;
        }
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'MAPPING_SOURCE_NOT_PAIRED',
          `Connection "${url.name}" (${shortId(url.id)}) has no source paired. ` +
            `Open the marketplace connection's edit page and set its catalog to this connection.`,
          { connectionId: url.id, connectionName: url.name }
        );
      }
      if (paired.length > 1) {
        const ids = paired.map((c) => c.id).join(', ');
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'MAPPING_SOURCE_PAIRING_AMBIGUOUS',
          `Connection "${url.name}" (${shortId(url.id)}) has multiple paired source connections (${ids}). ` +
            `Open the mappings page from the source connection you want to configure.`,
          { connectionId: url.id, connectionName: url.name, pairedConnectionIds: ids }
        );
      }
      const [only] = paired;
      return only.id;
    }

    // side === 'destination'
    if (pairedMasterId) {
      return pairedMasterId;
    }
    // No pairing key — the URL connection must itself be the destination.
    await this.assertAdvertisesCapability(url, DESTINATION_CAPABILITY);
    return url.id;
  }

  /**
   * The URL connection's OWN order statuses, keyed by its platform-native id
   * (#4465): what a source-side writeback writes (Shoper's
   * `defaults.dispatchedStatusId`). Deliberately ignores the pairing key: a
   * paired shop's `destination/order-statuses` answers the MASTER's list, whose
   * ids often exist in the shop with another meaning.
   */
  private async readNativeOrderStatuses(url: Connection): Promise<MappingOption[]> {
    if (!url.enabledCapabilities.includes(SOURCE_CAPABILITY)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'MAPPING_SIDE_CAPABILITY_UNSUPPORTED',
        `Connection "${url.name}" (${shortId(url.id)}) does not have ${SOURCE_CAPABILITY} enabled, ` +
          `so it has no order statuses of its own to list.`,
        { connectionId: url.id, connectionName: url.name, capability: SOURCE_CAPABILITY }
      );
    }
    const adapter = await this.integrationsService.getCapabilityAdapter<OrderSourcePort>(
      url.id,
      SOURCE_CAPABILITY
    );
    if (!isNativeOrderStatusReader(adapter)) {
      throw codedHttpError(
        HttpStatus.NOT_IMPLEMENTED,
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Adapter for connection ${url.id} does not implement NativeOrderStatusReader`,
        { capability: 'NativeOrderStatusReader', connectionId: url.id }
      );
    }
    return adapter.listNativeOrderStatuses();
  }

  /**
   * Metadata-only capability probe (`getAdapter` constructs no adapter
   * instance — same lookup `FulfillmentRoutingService` uses for candidate
   * enumeration). Returns `false` when the metadata can't be resolved (stale
   * adapterKey / removed plugin) rather than failing the whole resolution.
   */
  private async advertisesCapability(connectionId: string, capability: string): Promise<boolean> {
    try {
      const { metadata } = await this.integrationsService.getAdapter(connectionId);
      return metadata.supportedCapabilities.includes(capability);
    } catch {
      return false;
    }
  }

  /**
   * 400 with an operator-facing message when the connection can't serve the
   * side. Unlike `advertisesCapability`, lifecycle exceptions from `getAdapter`
   * (ConnectionNotFound → 404, ConnectionDisabled → 409 via the global
   * `ConnectionExceptionFilter`) propagate unchanged — only a genuinely
   * missing capability maps to 400.
   */
  private async assertAdvertisesCapability(
    connection: Connection,
    capability: string
  ): Promise<void> {
    const { metadata } = await this.integrationsService.getAdapter(connection.id);
    if (!metadata.supportedCapabilities.includes(capability)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'MAPPING_SIDE_CAPABILITY_UNSUPPORTED',
        `Connection "${connection.name}" (${shortId(connection.id)}) does not support ${capability}, ` +
          `so it cannot serve this side of the mappings page.`,
        { connectionId: connection.id, connectionName: connection.name, capability }
      );

    }
  }
}

/**
 * Pull `masterCatalogConnectionId` off a connection's `config` JSONB.
 * Returns `undefined` for any non-string / empty value so the caller can
 * treat "missing" and "garbage" identically.
 */
function readMasterCatalogConnectionId(connection: Connection): string | undefined {
  const value = connection.config?.['masterCatalogConnectionId'];
  if (typeof value !== 'string' || value.length === 0) return undefined;
  return value;
}

/** Short prefix for human-readable error messages. UUIDs alone don't help operators self-serve. */
function shortId(id: string): string {
  return `${id.slice(0, 8)}…`;
}
