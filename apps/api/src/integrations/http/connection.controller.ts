/**
 * Connection Controller
 *
 * HTTP REST API endpoints for connection operations. Handles request validation,
 * delegates to application services, and formats responses.
 *
 * @module apps/api/src/integrations/http
 *
 * **`GET /` and `GET /:id` are `@Roles('admin', 'operator', 'viewer')`, not
 * `@AnyRole()` (#2413).** They expose connection configuration, which the new
 * `packer` role has no business reading — and the wider precedent already cuts
 * this way (`connection-sync-status` and `catalog-trust` are deliberately
 * `admin,operator,viewer`). Behaviourally identical for every role today.
 */
import { SALES_SPACES_SERVICE_TOKEN, ISalesSpacesService, type ConnectionSalesSpaceShare } from '@openlinker/core/sales-spaces';
import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  Inject,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { Logger } from '@openlinker/shared/logging';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/auth.types';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import { RotateWebhookSecretResponseDto } from './dto/rotate-webhook-secret-response.dto';
import { InstallWebhooksResponseDto } from './dto/install-webhooks-response.dto';
import { SetWebhookSecretDto } from './dto/set-webhook-secret.dto';
import { WebhookStatusResponseDto } from './dto/webhook-status-response.dto';
import { RateLimitStatusResponseDto } from './dto/rate-limit-status-response.dto';
import {
  IWebhookSecretService,
  WEBHOOK_SECRET_SERVICE_TOKEN,
  CallerSuppliedWebhookSecretNotSupportedException,
} from '@openlinker/core/integrations';
import {
  IWebhookStatusService,
  WEBHOOK_STATUS_SERVICE_TOKEN,
} from '../application/interfaces/webhook-status.service.interface';
import {
  IRateLimitStatusService,
  RATE_LIMIT_STATUS_SERVICE_TOKEN,
} from '../application/interfaces/rate-limit-status.service.interface';
import { CreateConnectionDto } from './dto/create-connection.dto';
import { OrderSyncStartDto, toOrderSyncStart } from './dto/order-sync-start.dto';
import {
  OrderImportDto,
  OrderImportResponseDto,
  OrderSyncRestartResponseDto,
  OrdersPlacedFromDto,
  OrdersPlacedFromResponseDto,
} from './dto/order-import.dto';
import type { OrderSyncStart } from '@openlinker/core/sync';
import { UpdateConnectionDto } from './dto/update-connection.dto';
import { UpdateConnectionCredentialsDto } from './dto/update-connection-credentials.dto';
import { ConnectionFiltersDto } from './dto/connection-filters.dto';
import { ConnectionResponseDto } from './dto/connection-response.dto';
import { ConnectionDiagnosticsResponseDto } from './dto/connection-diagnostics-response.dto';
import { ConnectionJobHistoryQueryDto } from './dto/connection-job-history-query.dto';
import { ConnectionJobHistoryResponseDto } from './dto/connection-job-history-response.dto';
import { ConnectionTestResultDto } from './dto/connection-test-result.dto';
import { ConnectionService } from '../application/services/connection.service';
import type { ConnectionUpdateInput } from '../application/interfaces/connection.service.types';
import type {
  Connection,
  ConnectionFilters,
  ConnectionRateLimit,
} from '@openlinker/core/identifier-mapping';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
  resolveVariantGroupingModel,
  resolveRequiresCredentials,
  resolveArchivable,
} from '@openlinker/core/integrations';
import type { VariantGroupingModel } from '@openlinker/core/integrations';
import {
  DEMO_MODE_SERVICE_TOKEN,
  type IDemoModeService,
} from '../../auth/demo-mode.service.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  IConnectionDiagnosticsService,
  CONNECTION_DIAGNOSTICS_SERVICE_TOKEN,
} from '../application/interfaces/connection-diagnostics.service.interface';

@ApiBearerAuth()
@ApiTags('connections')
@Controller('connections')
export class ConnectionController {
  private readonly logger = new Logger(ConnectionController.name);

  constructor(
    private readonly connectionService: ConnectionService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(WEBHOOK_SECRET_SERVICE_TOKEN)
    private readonly webhookSecretService: IWebhookSecretService,
    @Inject(WEBHOOK_STATUS_SERVICE_TOKEN)
    private readonly webhookStatusService: IWebhookStatusService,
    @Inject(RATE_LIMIT_STATUS_SERVICE_TOKEN)
    private readonly rateLimitStatusService: IRateLimitStatusService,
    @Inject(DEMO_MODE_SERVICE_TOKEN)
    private readonly demoModeService: IDemoModeService,
    @Inject(CONNECTION_DIAGNOSTICS_SERVICE_TOKEN)
    private readonly connectionDiagnosticsService: IConnectionDiagnosticsService,
    @Inject(SALES_SPACES_SERVICE_TOKEN)
    private readonly salesSpaces: ISalesSpacesService
  ) {}

  private async toResponse(
    connection: Connection,
    user?: AuthenticatedUser,
    warnings?: string[],
    // A list passes the shares it read once for every row.
    shares?: readonly ConnectionSalesSpaceShare[]
  ): Promise<ConnectionResponseDto> {
    let supported: string[] = [];
    let variantGrouping: VariantGroupingModel = resolveVariantGroupingModel(undefined);
    let defaultRateLimit: ConnectionRateLimit | null = null;
    // Unknown adapter: assume credentials are needed, the safe default of
    // resolveRequiresCredentials itself.
    let requiresCredentials = true;
    let archivable = true;
    let publicConfigKeys: readonly string[] = [];
    try {
      const metadata = await this.integrationsService.resolveAdapterMetadata({
        platformType: connection.platformType,
        adapterKey: connection.adapterKey,
      });
      supported = metadata.supportedCapabilities;
      variantGrouping = resolveVariantGroupingModel(metadata);
      defaultRateLimit = metadata.defaultRateLimit ?? null;
      requiresCredentials = resolveRequiresCredentials(metadata);
      archivable = resolveArchivable(metadata);
      publicConfigKeys = metadata.publicConfigKeys ?? [];
    } catch (error) {
      // Unknown adapter (e.g., legacy row with unmapped platformType). Leave
      // supportedCapabilities empty (and variantGrouping/defaultRateLimit at
      // their locked defaults); the FE will render an "adapter not
      // recognized" notice. We still want this to be observable in the API
      // logs so operators can spot and fix the offending row.
      this.logger.warn(
        `Could not resolve adapter metadata for connection ${connection.id} (platformType=${connection.platformType}, adapterKey=${connection.adapterKey ?? '<derived>'}): ${(error as Error).message}`
      );
      supported = [];
    }
    const dto = ConnectionResponseDto.fromDomain(
      connection,
      supported,
      variantGrouping,
      defaultRateLimit,
      user?.role,
      this.demoModeService.isDemoModeEnabled(),
      requiresCredentials,
      archivable,
      warnings,
      publicConfigKeys
    );
    dto.sharedWithSalesSpaceIds = (shares ?? (await this.salesSpaces.listShares()))
      .filter((share) => share.connectionId === connection.id)
      .map((share) => share.salesSpaceId);
    return dto;
  }

  @Roles('admin')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new connection' })
  @ApiResponse({
    status: 201,
    description: 'Connection created successfully',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async create(
    @Body() dto: CreateConnectionDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const { orderSyncStart, ...rest } = dto;
    const start = toOrderSyncStart(orderSyncStart);
    const connection = await this.connectionService.create({
      ...rest,
      ...(start ? { orderSyncStart: start } : {}),
    });
    const warnings = await this.connectionService.findSharedRateLimitBucketWarnings(connection);
    return this.toResponse(connection, user, warnings);
  }

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @ApiOperation({ summary: 'List connections with optional filters' })
  @ApiResponse({
    status: 200,
    description: 'List of connections',
    type: [ConnectionResponseDto],
  })
  async list(
    @Query() filtersDto: ConnectionFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto[]> {
    const filters: ConnectionFilters = {
      ...(filtersDto.platformType && { platformType: filtersDto.platformType }),
      ...(filtersDto.status && { status: filtersDto.status }),
      ...(filtersDto.salesSpaceId && { salesSpaceId: filtersDto.salesSpaceId }),
    };
    const [connections, shares] = await Promise.all([
      this.connectionService.list(filters),
      this.salesSpaces.listShares(),
    ]);
    return Promise.all(
      connections.map((connection) => this.toResponse(connection, user, undefined, shares))
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':id')
  @ApiOperation({ summary: 'Get connection by ID' })
  @ApiResponse({
    status: 200,
    description: 'Connection details',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async get(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const connection = await this.connectionService.get(id);
    return this.toResponse(connection, user);
  }

  @Roles('admin')
  @Patch(':id')
  @ApiOperation({ summary: 'Update an existing connection' })
  @ApiResponse({
    status: 200,
    description: 'Connection updated successfully',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateConnectionDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const orderSyncStart = toOrderSyncStart(dto.orderSyncStart);
    const patch: ConnectionUpdateInput = {
      ...(orderSyncStart ? { orderSyncStart } : {}),
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.status !== undefined && { status: dto.status }),
      ...(dto.config !== undefined && { config: dto.config }),
      ...(dto.configPatch !== undefined && { configPatch: dto.configPatch }),
      ...(dto.adapterKey !== undefined && { adapterKey: dto.adapterKey }),
      ...(dto.enabledCapabilities !== undefined && {
        enabledCapabilities: dto.enabledCapabilities,
      }),
    };
    const { connection, removedQueuedJobs } = await this.connectionService.updateWithEffects(
      id,
      patch
    );
    const warnings = await this.connectionService.findSharedRateLimitBucketWarnings(connection);
    const response = await this.toResponse(connection, user, warnings);
    response.removedQueuedJobs = removedQueuedJobs;
    return response;
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':id/diagnostics')
  @ApiOperation({ summary: 'Get connection diagnostics and activity summary' })
  @ApiResponse({
    status: 200,
    description: 'Connection diagnostics with recent sync job activity',
    type: ConnectionDiagnosticsResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getDiagnostics(@Param('id') id: string): Promise<ConnectionDiagnosticsResponseDto> {
    // Thin by design: the three-source fan-out and its per-source degradation
    // policy live in ConnectionDiagnosticsService (#3179), alongside the other
    // composed connection reads.
    const reads = await this.connectionDiagnosticsService.getDiagnostics(id);
    return ConnectionDiagnosticsResponseDto.fromDomain(
      reads.connection,
      reads.recentJobs,
      reads.recentFiscalRegistrations,
      reads.recentInvoices,
      reads.unreadableSources,
      reads.latestSuccessByJobType
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @Get(':id/diagnostics/job-history')
  @ApiOperation({ summary: "One page of the connection's job history over the last 7 days" })
  @ApiResponse({ status: 200, type: ConnectionJobHistoryResponseDto })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getJobHistory(
    @Param('id') id: string,
    @Query() query: ConnectionJobHistoryQueryDto
  ): Promise<ConnectionJobHistoryResponseDto> {
    const history = await this.connectionDiagnosticsService.getJobHistory(id, {
      result: query.result ?? 'all',
      jobType: query.jobType,
      limit: query.limit ?? 10,
      offset: query.offset ?? 0,
    });
    return ConnectionJobHistoryResponseDto.fromDomain(history);
  }

  @Roles('admin')
  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Probe the connection and return liveness result' })
  @ApiResponse({
    status: 200,
    description: 'Structured probe result (success/failure with latency)',
    type: ConnectionTestResultDto,
  })
  @ApiQuery({
    name: 'recordLogin',
    required: false,
    type: Boolean,
    description:
      'Also save the answer about the login: refused marks the connection `needs_reauth`, accepted clears that mark',
  })
  @ApiResponse({ status: 400, description: 'Adapter does not support testing' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async test(
    @Param('id') id: string,
    @Query('recordLogin') recordLogin?: string
  ): Promise<ConnectionTestResultDto> {
    const result = await this.connectionService.testConnection(id, {
      recordLogin: recordLogin === 'true',
    });
    return ConnectionTestResultDto.fromDomain(result);
  }

  @Roles('admin')
  @Put(':id/credentials')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Rotate the credentials stored for this connection',
    description:
      'Merges the payload onto the stored credentials. A connection flagged `needs_reauth` ' +
      'is set back to `active`; a `disabled` connection stays disabled. The new credentials ' +
      'are not tested here: a wrong one fails the next sync job, which flags the connection again.',
  })
  @ApiResponse({ status: 204, description: 'Credentials rotated; `needs_reauth` cleared' })
  @ApiResponse({
    status: 400,
    description:
      'Invalid credential payload, failed shape validation, or connection is not db-backed',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async updateCredentials(
    @Param('id') id: string,
    @Body() dto: UpdateConnectionCredentialsDto
  ): Promise<void> {
    await this.connectionService.updateCredentials(id, dto.credentials);
  }

  @Roles('admin')
  @Post(':id/webhooks/secret/rotate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Rotate the webhook secret for this connection' })
  @ApiResponse({
    status: 201,
    description: 'New secret generated. Returned once; never retrievable again.',
    type: RotateWebhookSecretResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async rotateWebhookSecret(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response
  ): Promise<RotateWebhookSecretResponseDto> {
    res.setHeader('Cache-Control', 'no-store');
    const connection = await this.connectionService.get(id);
    const { secret } = await this.webhookSecretService.rotate(
      connection.platformType,
      id,
      user?.id
    );
    return {
      secret,
      revealedOnce: true,
      warning:
        'Store this secret now. It cannot be retrieved again — rotate to generate a new one.',
    };
  }

  /**
   * Set a caller-supplied webhook signing secret (#1770). Used when the
   * external platform mints the secret and the operator pastes it into OL
   * (e.g. inFakt). Distinct from rotate, whose server-generated value the
   * platform would never know. The value is stored encrypted; never returned.
   */
  @Roles('admin')
  @Put(':id/webhooks/secret')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Set a caller-supplied webhook secret for this connection (#1770)' })
  @ApiResponse({ status: 204, description: 'Secret stored (encrypted); never returned.' })
  @ApiResponse({ status: 400, description: 'Invalid secret payload' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async setWebhookSecret(
    @Param('id') id: string,
    @Body() dto: SetWebhookSecretDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<void> {
    const connection = await this.connectionService.get(id);
    try {
      await this.webhookSecretService.set(connection.platformType, id, dto.secret, user?.id);
    } catch (error) {
      // Domain guard (#1770 review): `set` only accepts a caller-supplied
      // secret for platforms that mint one themselves (inFakt) - every other
      // connection's secret is server-rotated only. Map to 400, not 500.
      if (error instanceof CallerSuppliedWebhookSecretNotSupportedException) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          'WEBHOOK_SECRET_NOT_CALLER_SUPPLIED',
          error.message,
          { platformType: error.platformType }
        );
      }
      throw error;
    }
  }

  /**
   * Operator-facing webhook status for this connection (#1770): activation
   * (inferred from delivery history) + signature configuration + latest
   * delivery summary. Read-only projection.
   */
  @Roles('admin')
  @Get(':id/webhooks/status')
  @ApiOperation({ summary: 'Read the inbound-webhook status for this connection (#1770)' })
  @ApiResponse({ status: 200, type: WebhookStatusResponseDto })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getWebhookStatus(@Param('id') id: string): Promise<WebhookStatusResponseDto> {
    const status = await this.webhookStatusService.getStatus(id);
    return WebhookStatusResponseDto.fromDomain(status);
  }

  /**
   * Live outbound rate-limit status for this connection (#1810). Pure
   * in-memory read of the shared `RateLimiterRegistry` the connection's
   * `HttpTransportFactory`-backed transport paces against — never calls the
   * destination platform, never consumes a rate-limit slot. Platform-neutral:
   * any connection's effective policy (explicit `config.rateLimit` or the
   * resolved adapter's `defaultRateLimit` fallback) is reported the same way.
   */
  @Roles('admin')
  @Get(':id/rate-limit-status')
  @ApiOperation({ summary: 'Read the live outbound rate-limit status for this connection (#1810)' })
  @ApiResponse({ status: 200, type: RateLimitStatusResponseDto })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getRateLimitStatus(@Param('id') id: string): Promise<RateLimitStatusResponseDto> {
    const status = await this.rateLimitStatusService.getStatus(id);
    return RateLimitStatusResponseDto.fromDomain(status);
  }

  /**
   * Auto-provision webhook configuration on the external platform for this
   * connection (#168, #583). Operator clicks once on the FE; OL routes to the
   * adapter-specific provisioner via `ConnectionService.installWebhooks`,
   * which looks up the implementation in `WebhookProvisioningRegistryService`
   * by adapterKey. PrestaShop today; other platforms follow the same shape
   * once they register a provisioner. Returns 400 if the connection's
   * adapter does not support webhook auto-provisioning.
   */
  @Roles('admin')
  @Post(':id/webhooks/install')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Auto-install webhook configuration on the external platform for this connection (#168, #583)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Configuration pushed. Body indicates whether the synchronous test ping ' +
      'completed successfully and whether OL recorded the configured state.',
    type: InstallWebhooksResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Adapter does not support webhook auto-provisioning, or connection config invalid',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async installWebhooks(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<InstallWebhooksResponseDto> {
    const result = await this.connectionService.installWebhooks(id, user?.id);
    return InstallWebhooksResponseDto.fromDomain(result);
  }

  /**
   * Restart the order sync from a new start (#4228): only new orders, orders
   * since a date, or the whole history. Replaces the old cursor; see
   * `ConnectionService.restartOrderSync`.
   */
  @Roles('admin')
  @Post(':id/order-sync/restart')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restart the order sync from a new start (#4228)' })
  @ApiResponse({
    status: 200,
    description:
      'applied: true when the next poll starts from the new start; applied: false with reason ' +
      '"already-following-feed" when "now" was asked of a feed that already imports new orders',
    type: OrderSyncRestartResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Mode not supported by the adapter, or invalid date' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({
    status: 409,
    description: 'ORDER_SYNC_BUSY: an order poll is running; retry shortly',
  })
  async restartOrderSync(
    @Param('id') id: string,
    @Body() dto: OrderSyncStartDto
  ): Promise<OrderSyncRestartResponseDto> {
    return this.connectionService.restartOrderSync(id, toOrderSyncStart(dto) as OrderSyncStart);
  }

  /**
   * Import the orders of a chosen range (#4228): enqueues the first page of an
   * import chain the worker walks. See `ConnectionService.startOrderImport`.
   */
  @Roles('admin')
  @Post(':id/order-import')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Import orders for a chosen date range (#4228)' })
  @ApiResponse({ status: 202, description: 'The import was queued', type: OrderImportResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Invalid range, the connection does not import orders, or the adapter cannot import by date or order',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'The connection is not active' })
  async startOrderImport(
    @Param('id') id: string,
    @Body() dto: OrderImportDto
  ): Promise<OrderImportResponseDto> {
    return this.connectionService.startOrderImport(id, {
      ...(dto.from !== undefined ? { from: dto.from } : {}),
      ...(dto.to !== undefined ? { to: dto.to } : {}),
      direction: dto.direction,
    });
  }

  /**
   * Set or remove the floor "orders placed from" (#4776). See
   * `ConnectionService.setOrdersPlacedFrom`.
   */
  @Roles('admin')
  @Put(':id/order-sync/placed-from')
  @ApiOperation({ summary: 'Set or remove the floor "orders placed from" (#4776)' })
  @ApiResponse({ status: 200, description: 'The floor in force', type: OrdersPlacedFromResponseDto })
  @ApiResponse({
    status: 400,
    description: 'The connection does not import orders, or the floor is invalid or in the future',
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async setOrdersPlacedFrom(
    @Param('id') id: string,
    @Body() dto: OrdersPlacedFromDto
  ): Promise<OrdersPlacedFromResponseDto> {
    return this.connectionService.setOrdersPlacedFrom(id, dto.placedFrom);
  }

  @Roles('admin')
  @Patch(':id/disable')
  @ApiOperation({ summary: 'Disable a connection' })
  @ApiResponse({
    status: 200,
    description: 'Connection disabled successfully',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async disable(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const connection = await this.connectionService.disable(id);
    return this.toResponse(connection, user);
  }

  @Roles('admin')
  @Patch(':id/archive')
  @ApiOperation({
    summary: 'Archive (soft delete) a disabled connection',
    description:
      'Hides the connection from every list and picker and removes its stored credential. Mappings and history are kept, and history still shows the connection name. Only a disabled connection can be archived. Idempotent on an archived connection (#3657).',
  })
  @ApiResponse({
    status: 200,
    description: 'Connection archived',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({
    status: 409,
    description:
      'Connection is not disabled, its adapter cannot be archived, or another connection still uses it as its catalog (reason "master-catalog-referenced", with the referrers listed)',
  })
  async archive(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const connection = await this.connectionService.archive(id);
    return this.toResponse(connection, user);
  }

  @Roles('admin')
  @Patch(':id/restore')
  @ApiOperation({
    summary: 'Restore an archived connection',
    description:
      'Returns an archived connection to disabled. Its credential is not restored: re-enter it with PUT /connections/:id/credentials (or the platform re-auth flow) before enabling (#3657).',
  })
  @ApiResponse({
    status: 200,
    description: 'Connection restored to disabled',
    type: ConnectionResponseDto,
  })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'Connection is not archived' })
  async restore(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ConnectionResponseDto> {
    const connection = await this.connectionService.restore(id);
    return this.toResponse(connection, user);
  }
}
