/**
 * Firms Context Public API
 *
 * Who owns a connection (ADR-093). Depends only on `identifier-mapping`, so any
 * context that chooses a connection may import it.
 *
 * @module libs/core/src/firms
 */
export {
  FIRM_NAME_MAX_LENGTH,
  INSTALL_WIDE_PLATFORM_TYPE,
  SETUP_PLAN_MAX_ITEMS,
  SetupStepValues,
  firmNameKey,
  isSetupStep,
  parseSetupPlan,
} from './domain/types/firm.types';
export type {
  ConnectionFirmShare,
  FirmCreateInput,
  FirmUpdateInput,
  SetupPlan,
  SetupPlanItem,
  SetupStep,
} from './domain/types/firm.types';
export { Firm } from './domain/entities/firm.entity';
export {
  ConnectionNotShareableError,
  FirmInUseError,
  FirmNameTakenError,
  FirmNotFoundError,
  InstallWideConnectionError,
  InvalidFirmNameError,
  InvalidSetupPlanError,
} from './domain/exceptions/firm.exceptions';
export type { FirmRepositoryPort } from './domain/ports/firm-repository.port';
export type { IFirmsService } from './application/services/firms.service.interface';
export { FirmsModule } from './firms.module';
export * from './firms.tokens';
