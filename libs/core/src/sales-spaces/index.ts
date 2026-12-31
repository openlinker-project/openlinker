/**
 * Sales spaces Context Public API
 *
 * Who owns a connection (ADR-093). Depends only on `identifier-mapping`, so any
 * context that chooses a connection may import it.
 *
 * @module libs/core/src/sales-spaces
 */
export {
  SALES_SPACE_COLOR,
  SALES_SPACE_COLORS,
  SALES_SPACE_NAME_MAX_LENGTH,
  INSTALL_WIDE_PLATFORM_TYPE,
  SETUP_PLAN_MAX_ITEMS,
  SetupStepValues,
  salesSpaceNameKey,
  isSetupStep,
  nextSalesSpaceColor,
  parseSetupPlan,
} from './domain/types/sales-space.types';
export type {
  ConnectionSalesSpaceShare,
  SalesSpaceCreateInput,
  SalesSpaceUpdateInput,
  SetupPlan,
  SetupPlanItem,
  SetupStep,
} from './domain/types/sales-space.types';
export { SalesSpaceScope } from './domain/types/sales-space-scope';
export type { SalesSpaceScopeSubject } from './domain/types/sales-space-scope';
export { SalesSpace } from './domain/entities/sales-space.entity';
export {
  ConnectionNotShareableError,
  ConnectionsOfDifferentSalesSpacesError,
  SalesSpaceInUseError,
  SalesSpaceNameTakenError,
  SalesSpaceNotFoundError,
  InstallWideConnectionError,
  InvalidSalesSpaceNameError,
  InvalidSetupPlanError,
} from './domain/exceptions/sales-space.exceptions';
export type { SalesSpaceRepositoryPort } from './domain/ports/sales-space-repository.port';
export type { ISalesSpaceScopeService } from './application/services/sales-space-scope.service.interface';
export type { ISalesSpacesService } from './application/services/sales-spaces.service.interface';
export { SalesSpacesModule } from './sales-spaces.module';
export * from './sales-spaces.tokens';
