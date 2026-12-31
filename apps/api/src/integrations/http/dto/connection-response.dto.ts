/**
 * Connection Response DTO
 *
 * Response DTO for connection operations. Maps domain entity to API response
 * format with all fields exposed.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Connection, ConnectionRateLimit } from '@openlinker/core/identifier-mapping';
import { readSendsPrices, readSendsStock } from '@openlinker/core/identifier-mapping';
import {
  CoreCapabilityValues,
  VariantGroupingModelValues,
} from '@openlinker/core/integrations';
import { VariantGroupingModel } from '@openlinker/core/integrations';
import type { UserRole } from '@openlinker/core/users';

export class ConnectionResponseDto {
  @ApiProperty({
    description: 'Connection ID (UUID)',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  id!: string;

  @ApiProperty({ description: 'Platform type', example: 'prestashop' })
  platformType!: string;

  @ApiProperty({ description: 'Connection name', example: 'Main PrestaShop Store' })
  name!: string;

  @ApiProperty({
    description: 'Connection status',
    enum: ['active', 'disabled', 'error'],
    example: 'active',
  })
  status!: string;

  @ApiProperty({
    description: 'Connection configuration (JSONB)',
    example: { baseUrl: 'https://example.com' },
  })
  config!: Record<string, unknown>;

  @ApiProperty({
    description:
      'Whether credentials are editable via PUT /credentials: true for a database-backed credential, and for a connection whose adapter needs credentials but holds none (a restored archived connection, #3657); false when they are sourced from an environment variable or the adapter takes none. Read `credentialsStored` to tell whether a value is actually present.',
    example: true,
  })
  credentialsBacked!: boolean;

  @ApiProperty({
    description:
      'Whether a credential row is currently stored for this connection. false on a restored archived connection until credentials are re-entered (#3657).',
    example: true,
  })
  credentialsStored!: boolean;

  @ApiProperty({
    description:
      'Whether the connection may be archived once disabled. false for an adapter that declares it (the OpenLinker OMS), which can only be disabled (#3657).',
    example: true,
  })
  archivable!: boolean;

  @ApiProperty({
    description:
      'Whether OpenLinker sends stock to this channel (`config.sendStock`, #4775). Readable by every role, unlike `config`.',
    example: true,
  })
  sendsStock!: boolean;

  @ApiProperty({
    description:
      'Whether OpenLinker sends prices to this channel (`config.sendPrices`, #4775). Readable by every role, unlike `config`.',
    example: true,
  })
  sendsPrices!: boolean;

  @ApiProperty({
    description:
      'The adapter declares a product master that takes units off its own stock for the orders it pulls from its own channels (#4775). The OpenLinker OMS would take them off a second time.',
    example: false,
  })
  decrementsStockForOwnOrders!: boolean;

  @ApiPropertyOptional({ description: 'Adapter key', example: 'prestashop.webservice.v1' })
  adapterKey?: string;

  @ApiProperty({
    description:
      'Capabilities enabled on this connection (operator-chosen subset of supportedCapabilities). Well-known values listed in `enum`; plugin-registered capability names also accepted.',
    isArray: true,
    enum: CoreCapabilityValues,
  })
  enabledCapabilities!: string[];

  @ApiProperty({
    description:
      'Capabilities supported by the resolved adapter (derived, not persisted). Well-known values listed in `enum`; plugin-registered capability names also accepted.',
    isArray: true,
    enum: CoreCapabilityValues,
  })
  supportedCapabilities!: string[];

  @ApiProperty({
    description:
      "How this destination groups sibling variants into one listing, and therefore whether - and how consequentially - a single variant may carry its own category (derived from the resolved adapter's manifest, defaulting to the most restrictive shape when undeclared).",
    enum: VariantGroupingModelValues,
  })
  variantGrouping!: VariantGroupingModel;

  @ApiProperty({
    description:
      "The resolved adapter's fallback outbound rate limit, applied whenever this connection has no explicit `config.rateLimit` (derived from the adapter manifest, not persisted). `null` when the adapter declares none, meaning an empty `config.rateLimit` is truly unlimited. Lets the FE render the real effective policy instead of assuming 'unlimited' whenever the form fields are empty.",
    example: { requestsPerMinute: 60, maxConcurrent: 4 },
    nullable: true,
  })
  defaultRateLimit!: ConnectionRateLimit | null;

  @ApiProperty({ description: 'Creation timestamp' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp' })
  updatedAt!: Date;

  @ApiProperty({
    description:
      'The config values the adapter declared safe for every role (DEF-02), e.g. the KSeF ' +
      'environment. Scalars only; empty when the adapter declares none.',
    type: 'object',
    additionalProperties: true,
  })
  publicConfig!: Record<string, string | number | boolean | string[]>;

  @ApiPropertyOptional({
    description:
      'Non-blocking advisory warnings about this connection (#1594), e.g. it shares a ' +
      'provider-side rate-limit bucket with another active connection on the same seller ' +
      'tax id. Present only on create/update responses that detected one; never a hard error.',
    type: [String],
  })
  warnings?: string[];

  @ApiPropertyOptional({
    description:
      'Update responses only (#4460): how many queued scheduled jobs were discarded because ' +
      'this update switched their capability off. null when the save succeeded but the ' +
      'discard failed; absent on every other response.',
    type: Number,
    nullable: true,
    example: 170,
  })
  removedQueuedJobs?: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Sales space that owns the connection. `null`: nobody said yet, or it serves the whole install.',
  })
  salesSpaceId!: string | null;

  @ApiProperty({ type: [String], description: 'Other sales spaces that ship on this carrier contract' })
  sharedWithSalesSpaceIds!: string[];

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When `status` last changed. `null`: not since this began to be recorded.',
  })
  statusChangedAt!: Date | null;

  static fromDomain(
    connection: Connection,
    supportedCapabilities: string[],
    variantGrouping: VariantGroupingModel,
    defaultRateLimit: ConnectionRateLimit | null,
    role?: UserRole,
    isDemoModeEnabled = false,
    requiresCredentials = true,
    archivable = true,
    warnings?: string[],
    publicConfigKeys: readonly string[] = []
  ): ConnectionResponseDto {
    const dto = new ConnectionResponseDto();
    dto.id = connection.id;
    dto.platformType = connection.platformType;
    dto.name = connection.name;
    dto.status = connection.status;
    // Deny-by-default: config is projected for admin callers, and for the
    // read-only 'viewer' role specifically while the deployment is in demo
    // mode — the demo viewer is meant to see real (but non-editable) config
    // per #1616. Every other non-admin case (in particular a production
    // 'operator', with or without demo mode) still gets {} so raw platform
    // config, OAuth client IDs, or shop URLs are never included in a
    // real non-admin response (#1124's protection is unchanged).
    const canViewConfig = role === 'admin' || (isDemoModeEnabled && role === 'viewer');
    dto.config = canViewConfig ? connection.config : {};
    dto.publicConfig = pickPublicConfig(connection.config, publicConfigKeys);
    // #3657 — an empty ref on an adapter that needs credentials is a
    // credential-less restored connection: PUT /credentials stores a fresh one,
    // so it is editable. An empty ref on a credential-less adapter (ADR-055) is
    // not - there is nothing to enter.
    dto.credentialsStored = connection.credentialsRef.startsWith('db:');
    dto.credentialsBacked =
      dto.credentialsStored || (connection.credentialsRef === '' && requiresCredentials);
    dto.archivable = archivable;
    dto.sendsStock = readSendsStock(connection.config);
    dto.sendsPrices = readSendsPrices(connection.config);
    dto.decrementsStockForOwnOrders = false;
    dto.adapterKey = connection.adapterKey;
    dto.enabledCapabilities = connection.enabledCapabilities;
    dto.supportedCapabilities = supportedCapabilities;
    dto.variantGrouping = variantGrouping;
    dto.defaultRateLimit = defaultRateLimit;
    dto.createdAt = connection.createdAt;
    dto.updatedAt = connection.updatedAt;
    dto.salesSpaceId = connection.salesSpaceId ?? null;
    dto.sharedWithSalesSpaceIds = [];
    dto.statusChangedAt = connection.statusChangedAt ?? null;
    if (warnings && warnings.length > 0) {
      dto.warnings = warnings;
    }
    return dto;
  }
}

/**
 * The declared keys whose values are scalars or a list of strings; anything
 * structured is left out. A list is admitted for an id list such as Amazon's
 * marketplaces, which the bulk wizard needs under a role that cannot read the
 * config. A list holding anything but strings is dropped whole, never filtered.
 */
function pickPublicConfig(
  config: Record<string, unknown> | undefined,
  keys: readonly string[],
): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const key of keys) {
    const value = config?.[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    } else if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
      out[key] = [...value];
    }
  }
  return out;
}
