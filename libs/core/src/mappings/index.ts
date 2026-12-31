/**
 * Mappings Bounded Context — Public API
 *
 * Exports everything needed by the API layer and other consumers
 * of the mappings module.
 *
 * @module libs/core/src/mappings
 */

export { MappingsModule } from './mappings.module';
export * from './mappings.tokens';
export type { IMappingConfigService } from './application/interfaces/mapping-config.service.interface';
export { MappingConfigService } from './application/services/mapping-config.service';
export { StatusMapping } from './domain/entities/status-mapping.entity';
export { CarrierMapping } from './domain/entities/carrier-mapping.entity';
export { PaymentMapping } from './domain/entities/payment-mapping.entity';
export { CategoryMapping } from './domain/entities/category-mapping.entity';
export { OrderStateMapping } from './domain/entities/order-state-mapping.entity';
export { AttributeMapping } from './domain/entities/attribute-mapping.entity';
export { AttributeValueMapping } from './domain/entities/attribute-value-mapping.entity';
export { AttributeMappingRule } from './domain/entities/attribute-mapping-rule.entity';
export { AttributeMappingRuleNotFoundException } from './domain/exceptions/attribute-mapping-rule-not-found.exception';
export type {
  StatusMappingInput,
  CarrierMappingInput,
  PaymentMappingInput,
  CategoryMappingInput,
  CategoryMappingReassignResult,
  OrderStateMappingInput,
  AttributeMappingInput,
} from './domain/types/mapping.types';
export {
  AttributeMappingRuleKindValues,
  PlaceValueSourceValues,
} from './domain/types/attribute-mapping-rule.types';
export type {
  AttributeMappingRuleKind,
  PlaceValueSource,
  AttributeMappingRuleConfig,
  AttributeMappingRuleInput,
  AttributeRuleValueRemap,
} from './domain/types/attribute-mapping-rule.types';

// Fulfillment routing (#832)
export type { IFulfillmentRoutingService } from './application/interfaces/fulfillment-routing.service.interface';
export { FulfillmentRoutingRule } from './domain/entities/fulfillment-routing-rule.entity';
export { IncompatibleProcessorException } from './domain/exceptions/incompatible-processor.exception';
export { DuplicateRoutingRuleException } from './domain/exceptions/duplicate-routing-rule.exception';
export { InvalidParcelProfileException } from './domain/exceptions/invalid-parcel-profile.exception';
export { UnknownProviderServiceException } from './domain/exceptions/unknown-provider-service.exception';
export { ProviderServiceCatalogUnavailableException } from './domain/exceptions/provider-service-catalog-unavailable.exception';
export { CarrierDoesNotLinkParcelsException } from './domain/exceptions/carrier-does-not-link-parcels.exception';
export {
  ParcelLinkVerdictValues,
  NO_PARCEL_LINK,
  judgeParcelLink,
  isRefusedParcelLinkRoute,
} from './domain/types/parcel-link.types';
export type {
  ParcelLinkVerdict,
  ParcelLinkCarrier,
  ParcelLinkAssessment,
} from './domain/types/parcel-link.types';
export { CategoryMappingReassignSameConnectionException } from './domain/exceptions/category-mapping-reassign-same-connection.exception';
export {
  FulfillmentProcessorKindValues,
  FULFILLMENT_PROCESSOR_KIND,
  FulfillmentRoutingSourceValues,
  PARCEL_PROFILE_BOUNDS,
  PROVIDER_SERVICE_ID_MAX_LENGTH,
  normalizeParcelProfile,
} from './domain/types/fulfillment-routing.types';
export type {
  FulfillmentProcessorKind,
  FulfillmentRoutingSource,
  FulfillmentRoutingRuleInput,
  FulfillmentRoutingQuery,
  FulfillmentRoutingResolution,
  FulfillmentParcelProfile,
  CandidateProcessor,
} from './domain/types/fulfillment-routing.types';

// Delivery rider (#1792)
export type { IDeliveryRiderService } from './application/interfaces/delivery-rider.service.interface';
export { DeliveryRiderValues } from './domain/types/delivery-rider.types';
export type {
  DeliveryRider,
  RiderSourceDeliveryMethod,
  DeliveryRiderInput,
  CandidateCarrier,
  DeliveryRiderResolution,
} from './domain/types/delivery-rider.types';
