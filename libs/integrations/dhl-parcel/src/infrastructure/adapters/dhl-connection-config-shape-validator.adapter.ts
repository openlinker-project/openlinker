/**
 * DHL Connection Config Shape Validator Adapter
 *
 * Implements `ConnectionConfigShapeValidatorPort` for DHL: runs
 * `class-validator` against `DhlConnectionConfigDto` and throws
 * `InvalidConnectionConfigException` with the flattened field-level issues.
 * The host maps that to `400` at the API boundary.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 * @implements {ConnectionConfigShapeValidatorPort}
 */
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ConnectionConfigShapeValidatorPort } from '@openlinker/core/integrations';
import {
  InvalidConnectionConfigException,
  flattenValidationErrors,
} from '@openlinker/core/integrations';
import { DhlConnectionConfigDto } from '../../application/dto/dhl-connection-config.dto';

export class DhlConnectionConfigShapeValidatorAdapter implements ConnectionConfigShapeValidatorPort {
  constructor(private readonly pluginName: string = 'DHL Parcel Polska') {}

  async validate(config: Record<string, unknown>): Promise<void> {
    const instance = plainToInstance(DhlConnectionConfigDto, config);
    // The persisted config may carry keys outside this DTO (e.g. `rateLimit`).
    const errors = await validate(instance, { whitelist: false, forbidNonWhitelisted: false });
    if (errors.length > 0) {
      throw new InvalidConnectionConfigException(this.pluginName, flattenValidationErrors(errors));
    }
  }
}
