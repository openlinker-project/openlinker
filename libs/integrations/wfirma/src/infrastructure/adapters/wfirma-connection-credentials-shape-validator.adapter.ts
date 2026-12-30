/**
 * wFirma Credentials Shape Validator
 *
 * Requires the three non-empty keys. Values are never echoed.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
 * @implements {ConnectionCredentialsShapeValidatorPort}
 */
import {
  InvalidCredentialsShapeException,
  type ConnectionCredentialsShapeValidatorPort,
} from '@openlinker/core/integrations';

export class WfirmaConnectionCredentialsShapeValidatorAdapter
  implements ConnectionCredentialsShapeValidatorPort
{
  constructor(private readonly pluginName: string) {}

  validate(credentials: Record<string, unknown>): Promise<void> {
    const missing = ['accessKey', 'secretKey', 'appKey'].filter((key) => {
      const value = credentials[key];
      return typeof value !== 'string' || value.trim().length === 0;
    });
    return missing.length === 0
      ? Promise.resolve()
      : Promise.reject(
          new InvalidCredentialsShapeException(
            this.pluginName,
            `must include a non-empty string for: ${missing.join(', ')}`
          )
        );
  }
}
