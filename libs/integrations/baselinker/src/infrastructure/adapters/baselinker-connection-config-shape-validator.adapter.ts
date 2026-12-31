/**
 * Base Connection Config Shape Validator Adapter
 *
 * Applies `parseBaselinkerConfig` when a connection is saved; the host answers 400
 * with every issue. Keys this plugin does not own are ignored.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters
 * @implements {ConnectionConfigShapeValidatorPort}
 */
import type { ConnectionConfigShapeValidatorPort } from '@openlinker/core/integrations';
import { InvalidConnectionConfigException } from '@openlinker/core/integrations';

import { BASELINKER_BRAND } from '../../baselinker.constants';
import { parseBaselinkerConfig } from '../../domain/policies/baselinker-config.policy';

export class BaselinkerConnectionConfigShapeValidatorAdapter
  implements ConnectionConfigShapeValidatorPort
{
  validate(config: Record<string, unknown>): Promise<void> {
    const parsed = parseBaselinkerConfig(config);
    return parsed.ok
      ? Promise.resolve()
      : Promise.reject(new InvalidConnectionConfigException(BASELINKER_BRAND, [...parsed.issues]));
  }
}
