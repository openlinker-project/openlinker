/**
 * Furgonetka Connection Config Shape Validator
 *
 * Refuses, naming the field, a config the plugin could not use. Delegates to
 * `parseFurgonetkaConfig`, the parser the client builder uses.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { ConnectionConfigShapeValidatorPort } from '@openlinker/core/integrations';
import { InvalidConnectionConfigException } from '@openlinker/core/integrations';

import { parseFurgonetkaConfig } from '../../domain/policies/furgonetka-config.policy';

export class FurgonetkaConnectionConfigShapeValidatorAdapter implements ConnectionConfigShapeValidatorPort {
  constructor(private readonly pluginName: string) {}

  validate(config: Record<string, unknown>): Promise<void> {
    const parsed = parseFurgonetkaConfig(config);
    return parsed.ok
      ? Promise.resolve()
      : Promise.reject(
          new InvalidConnectionConfigException(
            this.pluginName,
            parsed.issues.map((issue) => ({ path: issue.path, message: issue.message })),
          ),
        );
  }
}
