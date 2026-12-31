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
  Patch,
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
  SalesDocumentInvalidCountryDefaultException,
  assertSalesDocumentCountryDefaultHoldsTogether,
  SalesDocumentRuleConflictException,
  SalesDocumentRuleNotFoundException,
  SalesDocumentRuleOverlapException,
  type SalesDocumentCountryDefault,
  type SalesDocumentRule,
  SalesDocumentThresholdNotFoundException,
  toSalesDocumentSourceConnectionId,
} from '@openlinker/core/sales-documents';
import {
  SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
  type ISalesDocumentRuleReevaluationService,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';
import { CreateSalesDocumentRuleDto } from './dto/create-sales-document-rule.dto';
import { UpdateSalesDocumentRuleDto } from './dto/update-sales-document-rule.dto';
import {
  PreviewSalesDocumentRuleDto,
  SalesDocumentRulePreviewResponseDto,
} from './dto/preview-sales-document-rule.dto';
import {
  CheckSalesDocumentRuleOverlapDto,
  SalesDocumentRuleOverlapResponseDto,
} from './dto/check-sales-document-rule-overlap.dto';
import { DryRunSalesDocumentRuleDto } from './dto/dry-run-sales-document-rule.dto';
import {
  PreviewSalesDocumentRuleSetDto,
  SalesDocumentRuleSetPreviewResponseDto,
} from './dto/preview-sales-document-rule-set.dto';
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

// Writes are admin-only (class default). The reads - lists, preview,
// overlap-check, dry-run - are also open to operator and viewer (method-level
// override), so the read-only screens render a locked page instead of an error.
@Roles('admin')
@ApiBearerAuth()
@ApiTags('sales-documents')
@Controller('sales-documents')
export class SalesDocumentRulesController {
  private readonly logger = new Logger(SalesDocumentRulesController.name);

  constructor(
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly service: ISalesDocumentRulesService,
    private readonly capabilityGuard: SalesDocumentCapabilityGuardService,
    @Inject(SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN)
    private readonly reevaluation: ISalesDocumentRuleReevaluationService,
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get('rules')
  @ApiOperation({ summary: 'List sales-document rules for one country (or Rest of world, "*")' })
  @ApiQuery({ name: 'country', required: true })
  @ApiResponse({ status: 200, type: [SalesDocumentRuleResponseDto] })
  async listRules(@Query('country') country: string | undefined): Promise<SalesDocumentRuleResponseDto[]> {
    this.assertValidCountryParam(country);
    const rules = await this.service.listRules(country);
    const overlaps = await this.service.findOverlapsWith(rules);
    return rules.map((rule) =>
      SalesDocumentRuleResponseDto.fromDomain(rule, overlaps.get(rule.id) ?? []),
    );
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
    await this.capabilityGuard.assertSameSalesSpace(conditions, dto.connectionId);
    try {
      const rule = await this.service.createRule({
        country: dto.country,
        conditions,
        documentKind: dto.documentKind,
        connectionId: dto.connectionId,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        provenance: dto.provenance ?? null,
        status: dto.status,
      });
      return this.respondAfterWrite(rule);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Patch('rules/:id')
  @ApiOperation({
    summary: 'Edit a sales-document rule (#4488)',
    description:
      'Absent fields keep their stored value. A rule that is, or becomes, active passes the same ' +
      'collision gate as enable; an active rule is then re-evaluated against waiting orders.',
  })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 200, type: SalesDocumentRuleResponseDto })
  @ApiResponse({ status: 404, description: 'Rule not found' })
  @ApiResponse({ status: 409, description: 'An active result would collide; body carries overlapsWith' })
  async updateRule(
    @Param('id') id: string,
    @Body() dto: UpdateSalesDocumentRuleDto,
  ): Promise<SalesDocumentRuleResponseDto> {
    try {
      const existing = await this.service.getRule(id);
      // An edit that leaves the rule active is re-checked too: its connection
      // may have lost the capability since the rule was saved.
      if (
        dto.connectionId !== undefined ||
        dto.documentKind !== undefined ||
        (dto.status ?? existing.status) === 'active'
      ) {
        await this.capabilityGuard.assertConnectionSupportsKind(
          dto.connectionId ?? existing.connectionId,
          dto.documentKind ?? existing.documentKind,
        );
      }
      const conditions = dto.conditions?.map((c) => SalesDocumentConditionDto.toDomain(c));
      if (conditions) await this.capabilityGuard.assertSourceConnectionsExist(conditions);
      if (conditions || dto.connectionId !== undefined) {
        await this.capabilityGuard.assertSameSalesSpace(
          conditions ?? existing.conditions,
          dto.connectionId ?? existing.connectionId,
        );
      }
      const rule = await this.service.updateRule(id, {
        conditions,
        documentKind: dto.documentKind,
        connectionId: dto.connectionId,
        effectiveFrom: dto.effectiveFrom !== undefined ? new Date(dto.effectiveFrom) : undefined,
        effectiveTo:
          dto.effectiveTo === undefined ? undefined : dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        status: dto.status,
      });
      return this.respondAfterWrite(rule, existing.status === 'active');
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Post('rules/:id/enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Make a draft rule route (#4488); re-evaluates waiting orders' })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 200, type: SalesDocumentRuleResponseDto })
  @ApiResponse({ status: 404, description: 'Rule not found' })
  @ApiResponse({ status: 409, description: 'Would collide with active rules; body carries overlapsWith' })
  async enableRule(@Param('id') id: string): Promise<SalesDocumentRuleResponseDto> {
    try {
      // A draft's connection may have lost the capability since it was saved;
      // a 400 here is clearer than an order held later.
      const existing = await this.service.getRule(id);
      if (existing.status !== 'active') {
        await this.capabilityGuard.assertConnectionSupportsKind(existing.connectionId, existing.documentKind);
      }
      return await this.respondAfterWrite(await this.service.enableRule(id));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Post('rules/:id/disable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Return a rule to draft (#4488): it stops routing and stops colliding' })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 200, type: SalesDocumentRuleResponseDto })
  @ApiResponse({ status: 404, description: 'Rule not found' })
  async disableRule(@Param('id') id: string): Promise<SalesDocumentRuleResponseDto> {
    try {
      const wasActive = (await this.service.getRule(id)).status === 'active';
      return await this.respondAfterWrite(await this.service.disableRule(id), wasActive);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Post('rules/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'How many orders still waiting for a document (last 30 days) this draft would route (#4488)',
    description:
      'A READ despite the verb - it persists nothing. Answers the same selection the re-evaluation ' +
      'job processes once the rule is active. Counting stops at a cap (`capped: true`).',
  })
  @ApiResponse({ status: 200, type: SalesDocumentRulePreviewResponseDto })
  @ApiResponse({ status: 400, description: 'A condition in the draft is malformed' })
  async previewRule(@Body() dto: PreviewSalesDocumentRuleDto): Promise<SalesDocumentRulePreviewResponseDto> {
    this.assertValidCountryParam(dto.country);
    try {
      const preview = await this.reevaluation.previewRule({
        country: dto.country,
        conditions: dto.conditions.map((c) => SalesDocumentConditionDto.toDomain(c)),
        documentKind: dto.documentKind,
        connectionId: dto.connectionId,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        excludeRuleId: dto.excludeRuleId,
      });
      return SalesDocumentRulePreviewResponseDto.fromDomain(preview);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  /**
   * #4507. Admin-only (the class default): it is the template wizard's step
   * before a save, so only the role that can save asks it. Unlike
   * `rules/preview` the candidates are evaluated as always in force, like a
   * dry run - a template has no dates yet.
   */
  @Post('rules/preview-set')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What the waiting orders of one country (last 30 days) would get under a candidate rule set (#4507)',
    description:
      'A READ despite the verb - it persists nothing. The candidates join the country\'s ACTIVE rules; ' +
      '`lastRow`, when given, replaces the stored last row. Answers counts per outcome (a document ' +
      'kind, or a hold reason) with up to five sample order ids each. Reading stops at a cap (`capped: true`).',
  })
  @ApiResponse({ status: 200, type: SalesDocumentRuleSetPreviewResponseDto })
  @ApiResponse({ status: 400, description: 'A condition is malformed, or the last row does not hold together' })
  async previewRuleSet(
    @Body() dto: PreviewSalesDocumentRuleSetDto,
  ): Promise<SalesDocumentRuleSetPreviewResponseDto> {
    this.assertValidCountryParam(dto.country);
    try {
      const lastRow =
        dto.lastRow === undefined || dto.lastRow === null
          ? null
          : {
              mode: dto.lastRow.mode,
              documentKind: dto.lastRow.documentKind ?? null,
              connectionId: dto.lastRow.connectionId ?? null,
            };
      if (lastRow !== null) assertSalesDocumentCountryDefaultHoldsTogether({ country: dto.country, ...lastRow });
      const preview = await this.reevaluation.previewRuleSet({
        country: dto.country,
        rules: dto.rules.map((rule) => ({
          conditions: rule.conditions.map((c) => SalesDocumentConditionDto.toDomain(c)),
          documentKind: rule.documentKind,
          connectionId: rule.connectionId,
        })),
        lastRow,
      });
      return SalesDocumentRuleSetPreviewResponseDto.fromDomain(preview);
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  /**
   * The response for a rule just written: its collisions, and the
   * re-evaluation of the orders already waiting that the write may have
   * changed - by the rule when it is active, by its country when it stopped
   * routing (`wasActive`).
   */
  private async respondAfterWrite(
    rule: SalesDocumentRule,
    wasActive = false,
  ): Promise<SalesDocumentRuleResponseDto> {
    await this.bestEffortReevaluation(`rule ${rule.id}`, () =>
      this.reevaluation.requestRuleReevaluation(rule, { wasActive }),
    );
    const overlaps = await this.service.findOverlapsWith([rule]);
    return SalesDocumentRuleResponseDto.fromDomain(rule, overlaps.get(rule.id) ?? []);
  }

  @Roles('admin', 'operator', 'viewer')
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
  @Roles('admin', 'operator', 'viewer')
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
    let deleted: SalesDocumentRule;
    try {
      deleted = await this.service.deleteRule(id);
    } catch (error) {
      throw this.toHttpException(error);
    }
    await this.bestEffortReevaluation(`rule ${id}`, () =>
      this.reevaluation.requestDeletedRuleReevaluation(deleted),
    );
  }

  @Roles('admin', 'operator', 'viewer')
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
  @ApiOperation({
    summary: "Set (insert or replace) a country's last row: a document, inherit Rest of world, or hold (#4507)",
  })
  @ApiResponse({ status: 200, type: SalesDocumentCountryDefaultResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Connection lacks the required capability, or VALIDATION_FAILED: `fields[0].code` is ' +
      '`required-for-document`, `not-allowed-for-mode` or `inherit-not-allowed-for-rest-of-world`',
  })
  async upsertCountryDefault(
    @Body() dto: UpsertSalesDocumentCountryDefaultDto,
  ): Promise<SalesDocumentCountryDefaultResponseDto> {
    const mode = dto.mode ?? 'document';
    if (mode === 'document' && dto.connectionId && dto.documentKind) {
      await this.capabilityGuard.assertConnectionSupportsKind(dto.connectionId, dto.documentKind);
    }
    let countryDefault: SalesDocumentCountryDefault;
    try {
      countryDefault = await this.service.upsertCountryDefault({
        country: dto.country,
        mode,
        documentKind: dto.documentKind ?? null,
        connectionId: dto.connectionId ?? null,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
    await this.bestEffortReevaluation(`country default ${countryDefault.id}`, () =>
      this.reevaluation.requestCountryDefaultReevaluation(countryDefault, 'set'),
    );
    return SalesDocumentCountryDefaultResponseDto.fromDomain(countryDefault);
  }

  @Delete('country-defaults/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a sales-document country default' })
  @ApiParam({ name: 'id', type: String })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Default not found' })
  async deleteCountryDefault(@Param('id') id: string): Promise<void> {
    let deleted: SalesDocumentCountryDefault;
    try {
      deleted = await this.service.deleteCountryDefault(id);
    } catch (error) {
      throw this.toHttpException(error);
    }
    await this.bestEffortReevaluation(`country default ${id}`, () =>
      this.reevaluation.requestCountryDefaultReevaluation(deleted, 'deleted'),
    );
  }

  /**
   * Enqueue a re-evaluation without failing the write: the configuration is
   * saved, so a queue failure must not answer 500 for a write that happened;
   * the affected orders are re-decided on their next transition instead.
   */
  private async bestEffortReevaluation(subject: string, enqueue: () => Promise<void>): Promise<void> {
    try {
      await enqueue();
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(`Could not enqueue re-evaluation for ${subject}: error=${name}`);
    }
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('thresholds')
  @ApiOperation({ summary: 'List every sales-document threshold ("regime pack") — read-only' })
  @ApiResponse({ status: 200, type: [SalesDocumentThresholdResponseDto] })
  async listThresholds(): Promise<SalesDocumentThresholdResponseDto[]> {
    const thresholds = await this.service.listThresholds();
    return thresholds.map((t) => SalesDocumentThresholdResponseDto.fromDomain(t));
  }

  @Roles('admin', 'operator', 'viewer')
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
    if (error instanceof SalesDocumentRuleOverlapException) {
      // `overlapsWith` is a list, which params (flat primitives) cannot carry,
      // so it rides as a top-level body field beside the envelope.
      return codedHttpError(
        HttpStatus.CONFLICT,
        'SALES_DOCUMENT_RULE_OVERLAP',
        error.message,
        {
          ...(error.ruleId !== null ? { ruleId: error.ruleId } : {}),
          overlapCount: error.overlapsWith.length,
        },
        { overlapsWith: [...error.overlapsWith] },
      );
    }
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
    if (error instanceof SalesDocumentInvalidCountryDefaultException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', error.message, undefined, {
        fields: [{ path: error.field, code: error.rule }],
      });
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
