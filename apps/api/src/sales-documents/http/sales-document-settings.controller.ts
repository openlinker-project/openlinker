/**
 * Sales-Document Settings Controller (#3941)
 *
 * The OpenLinker-wide sales-document settings, today the gift form on
 * documents (the lowest of three levels: the gift, the connection, this
 * default; gifts spec section 8.3). Reading is open to operators and viewers
 * because the connection tab and the order view name this default as the source
 * of a gift's form; writing is admin-only.
 *
 * @module apps/api/src/sales-documents/http
 */
import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import { resolveTriggerModelForKind } from '@openlinker/core/invoicing';
import {
  InvalidGiftDocumentFormError,
  readBatchSchedule,
  readSalesDocumentRouting,
  readZeroValueLineSupport,
  type SalesDocumentKind,
  SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN,
  type ISalesDocumentSettingsService,
} from '@openlinker/core/sales-documents';
import { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  SalesDocumentIssueModesResponseDto,
  type SalesDocumentKindIssueModeDto,
  SalesDocumentProvidersResponseDto,
  SalesDocumentSettingsResponseDto,
  SetSalesDocumentSettingsDto,
} from './dto/sales-document-settings.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';

@ApiBearerAuth()
@ApiTags('sales-documents')
@Controller('sales-documents/settings')
export class SalesDocumentSettingsController {
  constructor(
    @Inject(SALES_DOCUMENT_SETTINGS_SERVICE_TOKEN)
    private readonly settings: ISalesDocumentSettingsService,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService
  ) {}

  @Roles('admin', 'operator', 'viewer')
  @Get()
  @ApiOperation({ summary: 'Read the OpenLinker-wide sales-document settings' })
  @ApiResponse({ status: 200, type: SalesDocumentSettingsResponseDto })
  async get(): Promise<SalesDocumentSettingsResponseDto> {
    return SalesDocumentSettingsResponseDto.fromSetting(await this.settings.getGiftDocumentForm());
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('document-providers')
  @ApiOperation({
    summary: 'What each document provider declares about a 0.00 line',
    description:
      'Drives which gift forms are offered: "shown at 0.00" is offered only where a provider declares ' +
      'it accepts a zero line. A fiscal receipt always reads false. A provider that cannot be resolved ' +
      'is left out rather than failing the read.',
  })
  @ApiResponse({ status: 200, type: SalesDocumentProvidersResponseDto })
  async documentProviders(): Promise<SalesDocumentProvidersResponseDto> {
    const [invoicing, fiscal] = await Promise.all([
      this.integrations
        .listCapabilityAdapters<unknown>({ capability: 'Invoicing' })
        .catch(() => []),
      this.integrations
        .listCapabilityAdapters<unknown>({ capability: 'Fiscalization', lazy: true })
        .catch(() => []),
    ]);
    return {
      providers: [
        ...invoicing.map((entry) => ({
          connectionId: entry.connectionId,
          name: entry.connection.name,
          platformType: entry.connection.platformType,
          kind: 'invoice' as const,
          acceptsZeroValueLine: readZeroValueLineSupport(entry.adapter) ?? null,
        })),
        ...fiscal.map((entry) => ({
          connectionId: entry.connectionId,
          name: entry.connection.name,
          platformType: entry.connection.platformType,
          kind: 'fiscal-receipt' as const,
          acceptsZeroValueLine: false,
        })),
      ],
    };
  }

  @Roles('admin', 'operator', 'viewer')
  @Get('issue-modes')
  @ApiOperation({
    summary: 'When each document provider issues each kind',
    description:
      'The per-kind issue mode (trigger model) and daily batch time of every connection that can issue a ' +
      'sales document, plus the kind it declares. Read roles see the connection config redacted, so this ' +
      'is how they learn the mode: it is not a secret, and without it a viewer is told issuing is manual ' +
      'when it is automatic. Disabled connections are included; changing a mode stays admin-only.',
  })
  @ApiResponse({ status: 200, type: SalesDocumentIssueModesResponseDto })
  async issueModes(): Promise<SalesDocumentIssueModesResponseDto> {
    const [invoicing, fiscal] = await Promise.all(
      (['Invoicing', 'Fiscalization'] as const).map((capability) =>
        this.integrations
          .listCapabilityAdapters<unknown>({ capability, lazy: true, includeAllStatuses: true })
          .catch(() => [])
      )
    );
    const byId = new Map([...invoicing, ...fiscal].map((e) => [e.connectionId, e.connection]));
    const modeOf = (config: unknown, kind: SalesDocumentKind): SalesDocumentKindIssueModeDto => {
      const schedule = readBatchSchedule(config, kind);
      return {
        triggerModel: resolveTriggerModelForKind(config, kind).model,
        dailyBatchTime: schedule?.frequency === 'daily' ? schedule.time : null,
      };
    };
    return {
      connections: [...byId].map(([connectionId, connection]) => ({
        connectionId,
        documentKind: readSalesDocumentRouting(connection.config).documentKind,
        invoice: modeOf(connection.config, 'invoice'),
        'fiscal-receipt': modeOf(connection.config, 'fiscal-receipt'),
      })),
    };
  }

  @Roles('admin')
  @Put()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save the OpenLinker-wide gift form on documents' })
  @ApiResponse({ status: 200, type: SalesDocumentSettingsResponseDto })
  @ApiResponse({ status: 400, description: 'Not one of the offered gift forms' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async set(
    @Body() dto: SetSalesDocumentSettingsDto,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<SalesDocumentSettingsResponseDto> {
    try {
      return SalesDocumentSettingsResponseDto.fromSetting(
        await this.settings.setGiftDocumentForm(
          dto.giftDocumentForm,
          user?.id ?? null,
          dto.giftDocumentUnitPrice ?? null
        )
      );
    } catch (error) {
      if (error instanceof InvalidGiftDocumentFormError) {
        throw codedHttpError(HttpStatus.BAD_REQUEST, 'GIFT_DOCUMENT_FORM_INVALID', error.message);
      }
      throw error;
    }
  }
}
