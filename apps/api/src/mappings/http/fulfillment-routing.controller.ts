/**
 * Fulfillment Routing Controller
 *
 * HTTP REST endpoints for connection-scoped fulfillment-routing rules (#836).
 * `:connectionId` is the **source** (order-source) connection. Operators read
 * and replace the rules that *divert* a source delivery method away from the
 * default PrestaShop-fulfilled path to an OL-managed carrier or a source-brokered
 * processor, and list the compatible processor candidates for the config UI.
 * Routing domain exceptions are mapped to HTTP at this boundary. Admin + JWT.
 *
 * @module apps/api/src/mappings/http
 */

import {
  Controller,
  Get,
  Put,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  type IFulfillmentRoutingService,
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  IncompatibleProcessorException,
  DuplicateRoutingRuleException,
  InvalidParcelProfileException,
  UnknownProviderServiceException,
  ProviderServiceCatalogUnavailableException,
  CarrierDoesNotLinkParcelsException,
} from '@openlinker/core/mappings';
import { UpsertRoutingRulesDto } from './dto/upsert-routing-rules.dto';
import { RoutingRuleResponseDto } from './dto/routing-rule-response.dto';
import { CandidateProcessorResponseDto } from './dto/candidate-processor-response.dto';

@Roles('admin')
@ApiBearerAuth()
@ApiTags('mappings')
@Controller('connections/:connectionId/routing-rules')
export class FulfillmentRoutingController {
  constructor(
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get fulfillment-routing rules for a source connection' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [RoutingRuleResponseDto] })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async getRules(@Param('connectionId') connectionId: string): Promise<RoutingRuleResponseDto[]> {
    try {
      const rules = await this.routing.getRules(connectionId);
      return rules.map((rule) => RoutingRuleResponseDto.fromDomain(rule));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Get('candidates')
  @ApiOperation({
    summary: 'List processors a source connection may route its delivery methods to',
  })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [CandidateProcessorResponseDto] })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  async getCandidates(
    @Param('connectionId') connectionId: string,
  ): Promise<CandidateProcessorResponseDto[]> {
    try {
      const candidates = await this.routing.getCandidateProcessors(connectionId);
      return candidates.map((candidate) => CandidateProcessorResponseDto.fromDomain(candidate));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Put()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Replace all fulfillment-routing rules for a source connection' })
  @ApiParam({ name: 'connectionId', type: String })
  @ApiResponse({ status: 200, type: [RoutingRuleResponseDto] })
  @ApiResponse({
    status: 400,
    description:
      'Incompatible processor, duplicate method, a provider service outside the catalog, or a ' +
      'new rule that sends a method only the sales channel\'s own carrier delivers to another carrier',
  })
  @ApiResponse({ status: 404, description: 'Connection not found' })
  @ApiResponse({ status: 409, description: 'Connection disabled' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({
    status: 502,
    description: "A new or changed provider service could not be checked: the processor's catalog read failed",
  })
  async replaceRules(
    @Param('connectionId') connectionId: string,
    @Body() dto: UpsertRoutingRulesDto,
  ): Promise<RoutingRuleResponseDto[]> {
    try {
      const rules = await this.routing.replaceRules(connectionId, dto.items);
      return rules.map((rule) => RoutingRuleResponseDto.fromDomain(rule));
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  /**
   * Map the routing-specific domain exceptions to HTTP. Connection-lifecycle
   * exceptions (`ConnectionNotFoundException` → 404, `ConnectionDisabledException`
   * → 409) are intentionally NOT mapped here — they propagate to the global
   * `ConnectionExceptionFilter` (#1087) so the connection-status contract stays
   * consistent across every endpoint. Only the genuinely-local routing errors
   * map to 400; anything else falls through to Nest's default handling.
   */
  private toHttpException(error: unknown): Error {
    if (error instanceof IncompatibleProcessorException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ROUTING_PROCESSOR_INCOMPATIBLE', error.message, {
        processorConnectionId: error.processorConnectionId,
        processorKind: error.processorKind,
      });
    }
    if (error instanceof DuplicateRoutingRuleException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ROUTING_RULE_DUPLICATE', error.message, {
        sourceDeliveryMethodId: error.sourceDeliveryMethodId,
      });
    }
    if (error instanceof InvalidParcelProfileException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ROUTING_PARCEL_PROFILE_INVALID', error.message, {
        sourceDeliveryMethodId: error.sourceDeliveryMethodId,
      });
    }
    if (error instanceof UnknownProviderServiceException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ROUTING_PROVIDER_SERVICE_UNKNOWN', error.message, {
        sourceDeliveryMethodId: error.sourceDeliveryMethodId,
        processorConnectionId: error.processorConnectionId,
        providerServiceId: error.providerServiceId,
      });
    }
    if (error instanceof CarrierDoesNotLinkParcelsException) {
      return codedHttpError(HttpStatus.BAD_REQUEST, 'ROUTING_CARRIER_DOES_NOT_LINK', error.message, {
        sourceDeliveryMethodId: error.sourceDeliveryMethodId,
        processorConnectionId: error.processorConnectionId,
      });
    }
    if (error instanceof ProviderServiceCatalogUnavailableException) {
      // The provider's words are logged by the service, never echoed here.
      return codedHttpError(
        HttpStatus.BAD_GATEWAY,
        'SHIPPING_SERVICE_CATALOG_FAILED',
        'Shipping provider failed to list its services',
        { connectionId: error.processorConnectionId },
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
