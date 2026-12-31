/**
 * Allegro Integration Controller
 *
 * HTTP REST API endpoints for Allegro integration operations. Handles OAuth
 * flow (connect, callback) and Allegro-specific connection management.
 *
 * @module apps/api/src/integrations/http
 *
 * **The cursor and command reads are `@Roles('admin', 'operator', 'viewer')`,
 * not `@AnyRole()` (#2413).** Both are connection diagnostics; the `packer`
 * role has no business in them. Behaviourally identical for every role today.
 */
import {
  Controller,
  Get,
  Post,
  Query,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  BadRequestException,
  Inject,
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  FileTypeValidator,
  MaxFileSizeValidator,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { validateDeliveryOnDocumentsShape } from '@openlinker/core/sales-documents';
import { resolveOrderSyncStartModes } from '@openlinker/core/sync';
import { allowedValues, connectionConfigInvalid } from '../application/services/connection-errors';
import { toOrderSyncStart } from './dto/order-sync-start.dto';
import { resolveReceiptLineNameLimit } from '../application/services/resolve-receipt-line-name-limit';
import { Public } from '../../auth/decorators/public.decorator';
import {
  IOAuthConnectionService,
  OAUTH_CONNECTION_SERVICE_TOKEN,
} from '../application/interfaces/oauth-connection.service.interface';

/** adapterKey of the Allegro Public API plugin — the OAuth-completion registry key. */
const ALLEGRO_ADAPTER_KEY = 'allegro.publicapi.v1';
import { AllegroOAuthConnectDto } from './dto/allegro-oauth-connect.dto';
import { AllegroOAuthCallbackQueryDto } from './dto/allegro-oauth-callback-query.dto';
import {
  ConnectionCursorRepositoryPort,
  CONNECTION_CURSOR_REPOSITORY_TOKEN,
} from '@openlinker/core/sync';
import type { AllegroQuantityCommand } from '@openlinker/integrations-allegro';
import {
  AllegroQuantityCommandRepositoryPort,
  ALLEGRO_QUANTITY_COMMAND_REPOSITORY_TOKEN,
} from '@openlinker/integrations-allegro';
import { AllegroQuantityCommandResponseDto } from './dto/allegro-quantity-command-response.dto';
import { AllegroCommandsQueryDto } from './dto/allegro-commands-query.dto';
import { Logger } from '@openlinker/shared/logging';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  type OfferManagerPort,
  type ResponsibleProducerEntry,
  isResponsibleProducerReader,
  isSafetyAttachmentUploader,
} from '@openlinker/core/listings';
import {
  ALLEGRO_SAFETY_ATTACHMENT_MAX_BYTES,
  ALLEGRO_SAFETY_ATTACHMENT_MIME_PATTERN,
} from '@openlinker/integrations-allegro';
import { UploadSafetyAttachmentResponseDto } from './dto/upload-safety-attachment-response.dto';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  GENERIC_FIELD_CODE,
  VALIDATION_FAILED,
} from '../application/services/connection-shape-error-body';

@ApiTags('allegro')
@Controller('integrations/allegro')
export class AllegroController {
  private readonly logger = new Logger(AllegroController.name);

  constructor(
    @Inject(OAUTH_CONNECTION_SERVICE_TOKEN)
    private readonly oauthService: IOAuthConnectionService,
    @Inject(CONNECTION_CURSOR_REPOSITORY_TOKEN)
    private readonly cursorRepository: ConnectionCursorRepositoryPort,
    @Inject(ALLEGRO_QUANTITY_COMMAND_REPOSITORY_TOKEN)
    private readonly commandRepository: AllegroQuantityCommandRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService
  ) {}

  @Roles('admin')
  @ApiBearerAuth()
  @Post('oauth/connect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Initiate Allegro OAuth flow' })
  @ApiResponse({
    status: 200,
    description: 'OAuth authorization URL generated successfully',
    schema: {
      type: 'object',
      properties: {
        authorizationUrl: {
          type: 'string',
          example:
            'https://allegro.pl.allegrosandbox.pl/auth/oauth/authorize?client_id=...&response_type=code&redirect_uri=...&state=...',
        },
        state: {
          type: 'string',
          example: 'random-state-string',
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async connect(@Body() dto: AllegroOAuthConnectDto): Promise<{
    authorizationUrl: string;
    state: string;
  }> {
    // A reauth without an environment keeps the connection's own (#4568): the
    // service lays the caller's seed over the stored config.
    const environment = dto.environment ?? (dto.connectionId ? undefined : 'sandbox');
    // Fail now, not after the operator has authorised on Allegro: the same
    // check runs again in ConnectionService.create at callback time (#3905).
    if (dto.deliveryOnDocuments && !dto.connectionId) {
      const limit = await resolveReceiptLineNameLimit(this.integrationsService, this.logger);
      const issues = validateDeliveryOnDocumentsShape(dto.deliveryOnDocuments, limit.maxLength);
      if (issues.length > 0) {
        throw codedHttpError(
          HttpStatus.BAD_REQUEST,
          VALIDATION_FAILED,
          `Invalid deliveryOnDocuments: ${issues
            .map((issue) => `${issue.path} ${issue.message}`)
            .join('; ')}`,
          undefined,
          {
            errors: issues,
            fields: issues.map((issue) => ({
              path: `deliveryOnDocuments.${issue.path}`,
              code: GENERIC_FIELD_CODE,
            })),
          }
        );
      }
    }
    const orderSyncStart = dto.connectionId ? undefined : toOrderSyncStart(dto.orderSyncStart);
    if (orderSyncStart) {
      // Fail now rather than after the operator authorised on Allegro: the same
      // check runs again in ConnectionService.create at callback time (#4228).
      const metadata = await this.integrationsService.resolveAdapterMetadata({
        platformType: 'allegro',
        adapterKey: ALLEGRO_ADAPTER_KEY,
      });
      const modes = resolveOrderSyncStartModes(metadata.orderSyncStartModes);
      if (!modes.includes(orderSyncStart.mode)) {
        throw connectionConfigInvalid(
          'orderSyncStart.mode',
          'one-of',
          `orderSyncStart.mode "${orderSyncStart.mode}" is not supported by this adapter. Supported: ${modes.join(', ')}`,
          { allowed: allowedValues(modes) }
        );
      }
    }
    this.logger.log(
      `Initiating OAuth flow for Allegro (environment: ${environment ?? 'stored'}${dto.connectionId ? ', reauth' : ''})`
    );

    // The neutral OAuthConnectionService owns the flow; the Allegro controller
    // supplies the platform binding (adapterKey + platformType), the
    // platform-specific connection-config seed (environment, master-catalog
    // link), and the Allegro-flavoured default connection name.
    const result = await this.oauthService.generateAuthorizationUrl({
      adapterKey: ALLEGRO_ADAPTER_KEY,
      platformType: 'allegro',
      clientId: dto.clientId,
      clientSecret: dto.clientSecret, // held transiently during the flow, then persisted
      redirectUri: dto.redirectUri,
      state: dto.state,
      connectionName:
        dto.connectionName || `Allegro ${environment ?? 'sandbox'} (${new Date().toISOString()})`,
      connectionId: dto.connectionId, // present when re-authenticating in place (#819)
      ...(orderSyncStart ? { orderSyncStart } : {}),
      salesSpaceId: dto.salesSpaceId,
      setupItemId: dto.setupItemId,
      initialConfig: {
        ...(environment ? { environment } : {}),
        ...(dto.masterCatalogConnectionId
          ? { masterCatalogConnectionId: dto.masterCatalogConnectionId }
          : {}),
        // A reauth rotates credentials only and must not touch config (#3911).
        ...(dto.deliveryOnDocuments && !dto.connectionId
          ? { deliveryOnDocuments: dto.deliveryOnDocuments }
          : {}),
        // Only an explicit `none` is seeded: `linked` is the default and an
        // absent key already reads as linked. Like the delivery line above, a
        // reauth must not touch config (#4280).
        ...(dto.catalogueMode === 'none' && !dto.connectionId ? { catalogueMode: 'none' } : {}),
      },
    });

    return result;
  }

  @Public()
  // Versioned under /v1 like the rest of the API (#1133). This is an internal
  // JSON endpoint the FE callback page calls with the auth code — NOT the
  // browser redirect target. The Allegro-whitelisted redirect URI is the FE
  // route `/integrations/allegro/connect/callback` (window.location.origin),
  // which is unaffected by API versioning.
  @Get('oauth/callback')
  @ApiOperation({ summary: 'Handle Allegro OAuth callback' })
  @ApiQuery({ name: 'code', description: 'OAuth authorization code', required: true })
  @ApiQuery({
    name: 'state',
    description: 'OAuth state parameter (required for CSRF protection)',
    required: false,
  })
  @ApiResponse({
    status: 200,
    description: 'OAuth callback processed successfully',
    schema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          example: 'OAuth callback processed successfully. Connection created.',
        },
        connectionId: { type: 'string', example: '123e4567-e89b-12d3-a456-426614174000' },
        connectionName: { type: 'string', example: 'Allegro sandbox connection' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid OAuth callback parameters or state validation failed',
  })
  async callback(@Query() query: AllegroOAuthCallbackQueryDto): Promise<{
    message: string;
    connectionId: string;
    connectionName: string;
  }> {
    this.logger.log('Received Allegro OAuth callback');

    // Validate state parameter (required for CSRF protection)
    if (!query.state) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'OAUTH_STATE_MISSING',
        'Missing state parameter (required for CSRF protection)'
      );
    }

    try {
      // Validate state parameter (CSRF protection)
      const stateData = await this.oauthService.validateState(query.state);
      if (!stateData) {
        // State is gone — check if this is a replayed callback within the idempotency window
        const completed = await this.oauthService.checkCompletedState(query.state);
        if (completed) {
          this.logger.log(`OAuth callback replayed for already-completed state: ${query.state}`);
          return {
            message: 'OAuth callback processed successfully. Connection created.',
            connectionId: completed.connectionId,
            connectionName: completed.connectionName,
          };
        }
        throw new BadRequestException({
          message: 'Invalid or expired OAuth state parameter',
          code: 'OAUTH_STATE_INVALID',
        });
      }

      // Exchange code, verify identity, run the same-account guard, and persist
      // the connection (create or re-auth-in-place) — all neutral orchestration.
      const connection = await this.oauthService.completeAuthorization(query.code, stateData);

      // Persist completed marker so replayed callbacks within the TTL window get an idempotent 200
      await this.oauthService.markStateCompleted(query.state, connection.id, connection.name);

      return {
        message: 'OAuth callback processed successfully. Connection created.',
        connectionId: connection.id,
        connectionName: connection.name,
      };
    } catch (error) {
      this.logger.error(`OAuth callback error: ${(error as Error).message}`, error);
      throw error;
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @ApiBearerAuth()
  @Get('connections/:id/cursors')
  @ApiOperation({ summary: 'Get all cursors for an Allegro connection' })
  @ApiParam({ name: 'id', description: 'Connection ID (UUID)' })
  @ApiQuery({ name: 'cursorKey', required: false, description: 'Optional cursor key filter' })
  @ApiResponse({
    status: 200,
    description: 'List of cursors for the connection',
    schema: {
      type: 'object',
      properties: {
        cursors: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              cursorKey: { type: 'string', example: 'allegro.orders.lastEventId' },
              value: { type: 'string', example: 'event-123' },
              updatedAt: { type: 'string', example: '2025-01-01T12:00:00.000Z' },
            },
          },
        },
      },
    },
  })
  async getCursors(
    @Param('id') connectionId: string,
    @Query('cursorKey') cursorKey?: string
  ): Promise<{
    cursors: Array<{
      cursorKey: string;
      value: string;
      updatedAt: Date;
    }>;
  }> {
    this.logger.log(`Getting cursors for Allegro connection: ${connectionId}`);

    // For MVP, if cursorKey is provided, return single cursor
    // TODO: Add repository method to list all cursors for a connection
    if (cursorKey) {
      const value = await this.cursorRepository.get(connectionId, cursorKey);
      if (value === null) {
        return { cursors: [] };
      }
      // Note: Repository doesn't return updatedAt, so we use current time as approximation
      // TODO: Add updatedAt to cursor repository if needed
      return {
        cursors: [
          {
            cursorKey,
            value,
            updatedAt: new Date(),
          },
        ],
      };
    }

    // For MVP without cursorKey, return empty array
    // TODO: Implement listAllCursors method in repository
    return { cursors: [] };
  }

  @Roles('admin', 'operator', 'viewer')
  @ApiBearerAuth()
  @Get('connections/:id/commands')
  @ApiOperation({ summary: 'Get quantity commands for an Allegro connection' })
  @ApiParam({ name: 'id', description: 'Connection ID (UUID)' })
  @ApiResponse({
    status: 200,
    description: 'List of quantity commands',
    type: [AllegroQuantityCommandResponseDto],
  })
  async getCommands(
    @Param('id') connectionId: string,
    @Query() query: AllegroCommandsQueryDto
  ): Promise<AllegroQuantityCommandResponseDto[]> {
    this.logger.log(`Getting commands for Allegro connection: ${connectionId}`);

    const commands = await this.commandRepository.find({
      connectionId,
      status: query.status,
      limit: query.limit,
      offset: query.offset,
    });

    return commands.map((command: AllegroQuantityCommand) =>
      AllegroQuantityCommandResponseDto.fromDomain(command)
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @ApiBearerAuth()
  @Get('connections/:id/commands/failed')
  @ApiOperation({ summary: 'Get failed quantity commands for an Allegro connection' })
  @ApiParam({ name: 'id', description: 'Connection ID (UUID)' })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum number of commands to return',
    type: Number,
  })
  @ApiResponse({
    status: 200,
    description: 'List of failed quantity commands',
    type: [AllegroQuantityCommandResponseDto],
  })
  async getFailedCommands(
    @Param('id') connectionId: string,
    @Query('limit') limit?: number
  ): Promise<AllegroQuantityCommandResponseDto[]> {
    this.logger.log(`Getting failed commands for Allegro connection: ${connectionId}`);

    const commands = await this.commandRepository.find({
      connectionId,
      status: 'failed',
      limit: limit ? parseInt(String(limit), 10) : undefined,
    });

    return commands.map((command: AllegroQuantityCommand) =>
      AllegroQuantityCommandResponseDto.fromDomain(command)
    );
  }

  @Roles('admin', 'operator', 'viewer')
  @ApiBearerAuth()
  @Get('connections/:id/commands/:commandId')
  @ApiOperation({
    summary:
      'Get quantity command rows by commandId for a connection — one row per offer named ' +
      'in the command (a batched command, #2622, covers several offers under one commandId)',
  })
  @ApiParam({ name: 'id', description: 'Connection ID (UUID)' })
  @ApiParam({ name: 'commandId', description: 'Allegro command ID' })
  @ApiResponse({
    status: 200,
    description: 'Command rows for this commandId, scoped to the connection',
    type: [AllegroQuantityCommandResponseDto],
  })
  @ApiResponse({ status: 404, description: 'Command not found' })
  async getCommand(
    @Param('id') connectionId: string,
    @Param('commandId') commandId: string
  ): Promise<AllegroQuantityCommandResponseDto[]> {
    this.logger.log(`Getting command: ${commandId} for connection: ${connectionId}`);

    const commands = await this.commandRepository.findByCommandId(commandId);

    // Validate that every row belongs to the specified connection (all rows
    // for one commandId always share a connection, so this is all-or-nothing).
    const scoped = commands.filter((command) => command.connectionId === connectionId);
    if (scoped.length === 0) {
      throw codedHttpError(
        HttpStatus.NOT_FOUND,
        'ALLEGRO_COMMAND_NOT_FOUND',
        `Command not found: ${commandId}`,
        { commandId, connectionId }
      );
    }

    return scoped.map((command) => AllegroQuantityCommandResponseDto.fromDomain(command));
  }

  /**
   * List the seller's EU GPSR responsible-producer registry. Backs the
   * dropdown on the Allegro connection-edit page (#430). Adapter-resolved
   * per connection: returns 200 with the neutral entry list, or 400 when
   * the resolved adapter doesn't support the `ResponsibleProducerReader`
   * capability.
   *
   * No local persistence — the registry is operator-driven (entries are
   * created in Allegro's seller panel, not from inside OL), so freshness
   * matters more than latency for a settings page.
   */
  @Roles('admin', 'operator', 'viewer')
  @ApiBearerAuth()
  @Get('connections/:id/responsible-producers')
  @ApiOperation({
    summary: 'List EU GPSR responsible-producer entries for the connection',
  })
  @ApiParam({ name: 'id', description: 'Connection ID' })
  @ApiResponse({ status: 200, description: 'Responsible-producer entries returned' })
  async listResponsibleProducers(
    @Param('id') connectionId: string
  ): Promise<ResponsibleProducerEntry[]> {
    this.logger.debug(`Listing Allegro responsible producers (connection: ${connectionId})`);
    const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
      connectionId,
      'OfferManager'
    );
    if (!isResponsibleProducerReader(adapter)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Connection ${connectionId} does not support the ResponsibleProducerReader capability`,
        { connectionId, capability: 'ResponsibleProducerReader' }
      );
    }
    return adapter.fetchResponsibleProducers();
  }

  @Roles('admin')
  @ApiBearerAuth()
  @Post('connections/:id/safety-attachments')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: ALLEGRO_SAFETY_ATTACHMENT_MAX_BYTES },
    })
  )
  @ApiOperation({
    summary: 'Upload an Allegro safety-information attachment for a connection',
    description:
      'Forwards the file bytes to Allegro as multipart/form-data and returns the attachment id ' +
      'to reference from `productSet[*].safetyInformation.attachments[].id` on offer create. ' +
      'OL does not persist the file; Allegro is the system of record.',
  })
  @ApiParam({ name: 'id', description: 'Connection ID' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 201, type: UploadSafetyAttachmentResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (mime type, size, missing capability)',
  })
  async uploadSafetyAttachment(
    @Param('id') connectionId: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: ALLEGRO_SAFETY_ATTACHMENT_MAX_BYTES }),
          new FileTypeValidator({ fileType: ALLEGRO_SAFETY_ATTACHMENT_MIME_PATTERN }),
        ],
      })
    )
    file: Express.Multer.File
  ): Promise<UploadSafetyAttachmentResponseDto> {
    this.logger.debug(
      `Uploading Allegro safety attachment (connection: ${connectionId}, fileName: ${file.originalname}, ${file.size} bytes)`
    );
    const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
      connectionId,
      'OfferManager'
    );
    // Defence-in-depth: this route lives under `integrations/allegro`, so a
    // non-Allegro `connectionId` is rejected by the IntegrationsService
    // resolver before reaching the capability narrow. The guard stays here
    // for the day this surface goes capability-scoped (per #472).
    if (!isSafetyAttachmentUploader(adapter)) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'PROVIDER_CAPABILITY_UNSUPPORTED',
        `Connection ${connectionId} does not support the SafetyAttachmentUploader capability`,
        { connectionId, capability: 'SafetyAttachmentUploader' }
      );
    }
    const result = await adapter.uploadSafetyAttachment({
      bytes: new Uint8Array(file.buffer.buffer, file.buffer.byteOffset, file.buffer.byteLength),
      mimeType: file.mimetype,
      fileName: file.originalname,
    });
    return {
      id: result.id,
      fileName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
    };
  }
}
