/**
 * Sales-Document Rules Controller (#2170, #2186)
 *
 * HTTP surface for the country-agnostic rule engine's CRUD: rules,
 * country defaults, and a read-only threshold list (thresholds are seeded by
 * migration for the Poland template today — no write endpoint yet since no
 * FE flow authors a new one this issue). Admin + JWT (global guard), mirrors
 * `FulfillmentRoutingController`. Also the countries-listing read + the
 * per-country "no document, by design" acknowledgment lifecycle (#2186).
 *
 * The connection-capability check happens HERE, via
 * `SalesDocumentCapabilityGuardService`, BEFORE delegating to the core
 * `ISalesDocumentRulesService` — see that guard's own doc comment for why it
 * is not injected into `libs/core/src/sales-documents` instead.
 *
 * @module apps/api/src/sales-documents/http
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  type ISalesDocumentRulesService,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  SalesDocumentCountryAlreadyConfiguredException,
  SalesDocumentCountryDefaultNotFoundException,
  SalesDocumentInvalidConditionException,
  SalesDocumentRuleConflictException,
  SalesDocumentRuleNotFoundException,
  SalesDocumentThresholdNotFoundException,
  toSalesDocumentSourceConnectionId,
} from '@openlinker/core/sales-documents';
import { CreateSalesDocumentRuleDto } from './dto/create-sales-document-rule.dto';
import {
  CheckSalesDocumentRuleOverlapDto,
  SalesDocumentRuleOverlapResponseDto,
} from './dto/check-sales-document-rule-overlap.dto';
import { DryRunSalesDocumentRuleDto } from './dto/dry-run-sales-document-rule.dto';
import { SalesDocumentDryRunResultDto } from './dto/sales-document-dry-run-result-response.dto';
import { SalesDocumentConditionDto } from './dto/sales-document-condition.dto';
import { SalesDocumentRuleResponseDto } from './dto/sales-document-rule-response.dto';
import { UpsertSalesDocumentCountryDefaultDto } from './dto/upsert-sales-document-country-default.dto';
import { SalesDocumentCountryDefaultResponseDto } from './dto/sales-document-country-default-response.dto';
import { SalesDocumentThresholdResponseDto } from './dto/sales-document-threshold-response.dto';
import { SalesDocumentCountrySummaryResponseDto } from './dto/sales-document-country-summary-response.dto';
import { SalesDocumentCountryAcknowledgmentResponseDto } from './dto/sales-document-country-acknowledgment-response.dto';
import { SalesDocumentCapabilityGuardService } from '../sales-document-capability-guard.service';
import { codedHttpError } from '../../common/errors/coded-http.exception';

@Roles('admin')
@ApiBearerAuth()
@ApiTags('sales-documents')
@Controller('sales-documents')
export class SalesDocumentRulesController {
  constructor(
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly service: ISalesDocumentRulesService,
    private readonly capabilityGuard: SalesDocumentCapabilityGuardService,
  ) {}

  @Get('rules')
  @ApiOperation({ summary: 'List sales-document rules for one country (or Rest of world, "*")' })
  @ApiQuery({ name: 'country', required: true })
  @ApiResponse({ status: 200, type: [SalesDocumentRuleResponseDto] })
  async listRules(@Query('country') country: string | undefined): Promise<SalesDocumentRuleResponseDto[]> {
    this.assertValidCountryParam(country);
    const rules = await this.service.listRules(country);
    return rules.map((rule) => SalesDocumentRuleResponseDto.fromDomain(rule));
  }

  @Post('rules')
  @ApiOperation({ summary: 'Create a sales-document rule' })
  @ApiResponse({ status: 201, type: SalesDocumentRuleResponseDto })
  @ApiResponse({ status: 400, description: 'Unknown threshold ref, connection lacks the required capability, or a sourceConnection condition names an unknown connection' })
  @ApiResponse({ status: 409, description: 'Conflicts with an existing rule (same conditions, different connection, overlapping period)' })
  async createRule(@Body() dto: CreateSalesDocumentRuleDto): Promise<SalesDocumentRuleResponseDto> {
    await this.capabilityGuard.assertConnectionSupportsKind(dto.connectionId, dto.documentKind);
    const conditions = dto.conditions.map((c) => SalesDocumentConditionDto.toDomain(c));
    await this.capabilityGuard.assertSourceConnectionsExist(conditions);
    try {
      const rule = await this.service.createRule({
        country: dto.country,
        conditions,
        documentKind: dto.documentKind,
        connectionId: dto.connectionId,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        provenance: dto.provenance ?? null,
      });
      return SalesDocumentRuleResponseDto.fromDomain(rule);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Post('rules/overlap-check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Would this draft rule match the same order as one already saved?',
    description:
      'A READ despite the verb - it carries a draft body and persists nothing. The engine has no ' +
      'priorities, so two matching rules HOLD the order rather than one winning; this answers that ' +
      'question while there is still somebody to tell. Three outcomes, never two: a pair provably ' +
      'can both match, provably cannot, or this build could not decide - the last is reported rather ' +
      'than folded into "no conflict".',
  })
  @ApiResponse({ status: 200, type: SalesDocumentRuleOverlapResponseDto })
  async checkRuleOverlap(
    @Body() dto: CheckSalesDocumentRuleOverlapDto,
  ): Promise<SalesDocumentRuleOverlapResponseDto> {
    this.assertValidCountryParam(dto.country);
    const verdict = await this.service.detectRuleOverlap({
      country: dto.country,
      conditions: dto.conditions.map((c) => SalesDocumentConditionDto.toDomain(c)),
      effectiveFrom: new Date(dto.effectiveFrom),
      effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
      excludeRuleId: dto.excludeRuleId,
    });
    return SalesDocumentRuleOverlapResponseDto.fromDomain(verdict);
  }

  /**
   * Dry-run an in-progress rule candidate against a sample order (#3191) —
   * "what would this order get?". PERSISTS NOTHING: no `sales_document_rules`
   * row, no country-default change, no acknowledgment write. Safe to call
   * repeatedly with the same or a different candidate — see
   * `ISalesDocumentRulesService.dryRunRule`'s own doc comment for the full
   * evaluation contract.
   *
   * Deliberately skips `SalesDocumentCapabilityGuardService` — that guard
   * exists to keep a SAVED rule from pointing at a connection that cannot
   * issue its document kind, and a dry run persists nothing for it to protect.
   */
  @Post('rules/dry-run')
  @ApiOperation({
    summary: 'Dry-run a candidate rule against a sample order — answers "what would this order get" and persists nothing',
  })
  @ApiResponse({ status: 200, type: SalesDocumentDryRunResultDto })
  @ApiResponse({ status: 400, description: 'A condition in the candidate is malformed' })
  async dryRunRule(@Body() dto: DryRunSalesDocumentRuleDto): Promise<SalesDocumentDryRunResultDto> {
    try {
      const trace = await this.service.dryRunRule(
        {
          country: dto.country,
          conditions: dto.conditions.map((c) => SalesDocumentConditionDto.toDomain(c)),
          documentKind: dto.documentKind,
          connectionId: dto.connectionId,
        },
        {
          country: dto.sampleOrder.country,
          totalGross: dto.sampleOrder.totalGross,
          currency: dto.sampleOrder.currency,
          taxTreatment: dto.sampleOrder.taxTreatment,
          buyerHasTaxId: dto.sampleOrder.buyerHasTaxId,
          sourceConnectionId: toSalesDocumentSourceConnectionId(dto.sampleOrder.sourceConnectionId),
          paymentMethod: dto.sampleOrder.paymentMethod,
          buyerWantsInvoice: dto.sampleOrder.buyerWantsInvoice,
        },
      );
      return SalesDocumentDryRunResultDto.fromTrace(trace);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Delete('rules/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a sales-document rule' })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Rule not found' })
  async deleteRule(@Param('id') id: string): Promise<void> {
    try {
      await this.service.deleteRule(id);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Get('country-defaults')
  @ApiOperation({ summary: 'List sales-document country defaults for one country (or "*")' })
  @ApiQuery({ name: 'country', required: true })
  @ApiResponse({ status: 200, type: [SalesDocumentCountryDefaultResponseDto] })
  async listCountryDefaults(
    @Query('country') country: string,
  ): Promise<SalesDocumentCountryDefaultResponseDto[]> {
    this.assertValidCountryParam(country);
    const defaults = await this.service.listCountryDefaults(country);
    return defaults.map((d) => SalesDocumentCountryDefaultResponseDto.fromDomain(d));
  }

  // PUT, not POST (review, optional improvements): this is an idempotent
  // insert-or-replace keyed on `(country, documentKind)`, exactly like the
  // structurally identical `acknowledgeNoDocument` a few lines below, which
  // already uses PUT.
  @Put('country-defaults')
  @ApiOperation({ summary: 'Set (insert or replace) a country default for one document kind' })
  @ApiResponse({ status: 200, type: SalesDocumentCountryDefaultResponseDto })
  @ApiResponse({ status: 400, description: 'Connection lacks the required capability' })
  async upsertCountryDefault(
    @Body() dto: UpsertSalesDocumentCountryDefaultDto,
  ): Promise<SalesDocumentCountryDefaultResponseDto> {
    await this.capabilityGuard.assertConnectionSupportsKind(dto.connectionId, dto.documentKind);
    const countryDefault = await this.service.upsertCountryDefault({
      country: dto.country,
      documentKind: dto.documentKind,
      connectionId: dto.connectionId,
    });
    return SalesDocumentCountryDefaultResponseDto.fromDomain(countryDefault);
  }

  @Delete('country-defaults/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a sales-document country default' })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Default not found' })
  async deleteCountryDefault(@Param('id') id: string): Promise<void> {
    try {
      await this.service.deleteCountryDefault(id);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Get('thresholds')
  @ApiOperation({ summary: 'List every sales-document threshold ("regime pack") — read-only' })
  @ApiResponse({ status: 200, type: [SalesDocumentThresholdResponseDto] })
  async listThresholds(): Promise<SalesDocumentThresholdResponseDto[]> {
    const thresholds = await this.service.listThresholds();
    return thresholds.map((t) => SalesDocumentThresholdResponseDto.fromDomain(t));
  }

  @Get('countries')
  @ApiOperation({
    summary:
      'List every country carrying any rule, country default, or no-document acknowledgment (#2186)',
  })
  @ApiResponse({ status: 200, type: [SalesDocumentCountrySummaryResponseDto] })
  async listConfiguredCountries(): Promise<SalesDocumentCountrySummaryResponseDto[]> {
    const summaries = await this.service.listConfiguredCountries();
    return summaries.map((summary) => SalesDocumentCountrySummaryResponseDto.fromDomain(summary));
  }

  @Put('countries/:country/acknowledgment')
  @ApiOperation({
    summary: 'Acknowledge that a country intentionally has no sales document configured (#2186)',
  })
  @ApiParam({ name: 'country', type: String })
  @ApiResponse({ status: 200, type: SalesDocumentCountryAcknowledgmentResponseDto })
  @ApiResponse({ status: 409, description: 'Country already has an active rule or country default' })
  async acknowledgeNoDocument(
    @Param('country') country: string,
  ): Promise<SalesDocumentCountryAcknowledgmentResponseDto> {
    this.assertValidCountryParam(country);
    try {
      const acknowledgment = await this.service.acknowledgeNoDocument(country);
      return SalesDocumentCountryAcknowledgmentResponseDto.fromDomain(acknowledgment);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Delete('countries/:country/acknowledgment')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Clear a country no-document acknowledgment (#2186)' })
  @ApiParam({ name: 'country', type: String })
  @ApiResponse({ status: 204 })
  async clearAcknowledgment(@Param('country') country: string): Promise<void> {
    this.assertValidCountryParam(country);
    await this.service.clearAcknowledgment(country);
  }

  /**
   * `sales_document_country_acknowledgments.country` (and its sibling rule /
   * default tables) is `varchar(8)` — a bare, unvalidated path param would
   * otherwise surface an oversized value as a raw DB error (500) rather than
   * a clean 400.
   */
  private assertValidCountryParam(country: string | undefined): asserts country is string {
    // A missing query param arrives as undefined, not as an empty string.
    if (typeof country !== 'string' || country.length < 1 || country.length > 8) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        `'country' must be between 1 and 8 characters (ISO 3166-1 alpha-2, or '*' for Rest of world).`,
        undefined,
        { fields: [{ path: 'country', code: 'isLength' }] },
      );
    }
  }

  private toHttpException(error: unknown): Error {
    if (error instanceof SalesDocumentRuleConflictException) {
      return codedHttpError(HttpStatus.CONFLICT, 'SALES_DOCUMENT_RULE_CONFLICT', error.message, {
        ruleId: error.conflictingRuleId,
        connectionId: error.conflictingConnectionId,
      });
    }
    if (error instanceof SalesDocumentCountryAlreadyConfiguredException) {
      return codedHttpError(
        HttpStatus.CONFLICT,
        'SALES_DOCUMENT_COUNTRY_ALREADY_CONFIGURED',
        error.message,
        { country: error.country },
      );
    }
    if (error instanceof SalesDocumentThresholdNotFoundException) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'SALES_DOCUMENT_THRESHOLD_NOT_FOUND',
        error.message,
        { thresholdRef: error.thresholdRef },
      );
    }
    if (error instanceof SalesDocumentInvalidConditionException) {
      return codedHttpError(
        HttpStatus.BAD_REQUEST,
        'SALES_DOCUMENT_CONDITION_MALFORMED',
        error.message,
        { conditionIndex: error.conditionIndex },
      );
    }
    if (error instanceof SalesDocumentRuleNotFoundException) {
      return codedHttpError(HttpStatus.NOT_FOUND, 'SALES_DOCUMENT_RULE_NOT_FOUND', error.message, {
        ruleId: error.ruleId,
      });
    }
    if (error instanceof SalesDocumentCountryDefaultNotFoundException) {
      return codedHttpError(
        HttpStatus.NOT_FOUND,
        'SALES_DOCUMENT_COUNTRY_DEFAULT_NOT_FOUND',
        error.message,
        { defaultId: error.defaultId },
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
