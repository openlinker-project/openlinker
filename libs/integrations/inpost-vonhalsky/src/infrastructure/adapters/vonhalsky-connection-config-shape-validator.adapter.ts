/**
 * InPost Von Halsky Connection Config Shape Validator
 *
 * Refuses, naming the field, a config that the client builder could not use.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  InvalidConnectionConfigException,
  type ConnectionConfigShapeValidatorPort,
} from '@openlinker/core/integrations';

import { parseVonHalskyConfig } from '../../domain/policies/vonhalsky-config.policy';
import { VONHALSKY_BRAND } from '../../vonhalsky.constants';

export class VonHalskyConnectionConfigShapeValidatorAdapter
  implements ConnectionConfigShapeValidatorPort
{
  validate(config: Record<string, unknown>): Promise<void> {
    const parsed = parseVonHalskyConfig(config);
    return parsed.ok
      ? Promise.resolve()
      : Promise.reject(new InvalidConnectionConfigException(VONHALSKY_BRAND, [...parsed.issues]));
  }
}
