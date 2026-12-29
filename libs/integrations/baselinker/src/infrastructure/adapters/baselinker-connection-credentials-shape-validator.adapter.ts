/**
 * Base Connection Credentials Shape Validator Adapter
 *
 * Refuses a credentials payload without a token before it is encrypted. The value
 * is never echoed into the error.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters
 * @implements {ConnectionCredentialsShapeValidatorPort}
 */
import type { ConnectionCredentialsShapeValidatorPort } from '@openlinker/core/integrations';
import { InvalidCredentialsShapeException } from '@openlinker/core/integrations';

import { BASELINKER_BRAND } from '../../baselinker.constants';

export class BaselinkerConnectionCredentialsShapeValidatorAdapter
  implements ConnectionCredentialsShapeValidatorPort
{
  validate(credentials: Record<string, unknown>): Promise<void> {
    const { token } = credentials;
    return typeof token === 'string' && token.trim() !== ''
      ? Promise.resolve()
      : Promise.reject(
          new InvalidCredentialsShapeException(
            BASELINKER_BRAND,
            'must include a non-empty `token` string (the API token from the Base panel)',
          ),
        );
  }
}
