/**
 * Fakturownia Credentials Shape Validator
 *
 * Requires a non-empty `apiToken`. The value is never echoed.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 * @implements {ConnectionCredentialsShapeValidatorPort}
 */
import {
  InvalidCredentialsShapeException,
  type ConnectionCredentialsShapeValidatorPort,
} from '@openlinker/core/integrations';

export class FakturowniaConnectionCredentialsShapeValidatorAdapter
  implements ConnectionCredentialsShapeValidatorPort
{
  constructor(private readonly pluginName: string) {}

  validate(credentials: Record<string, unknown>): Promise<void> {
    const { apiToken } = credentials;
    return typeof apiToken === 'string' && apiToken.trim().length > 0
      ? Promise.resolve()
      : Promise.reject(
          new InvalidCredentialsShapeException(
            this.pluginName,
            'must include a non-empty `apiToken` string'
          )
        );
  }
}
