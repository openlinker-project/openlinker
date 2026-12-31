/**
 * InPost Von Halsky Connection Credentials Shape Validator
 *
 * Needs a client id and a client secret. Whether InPost accepts them is the
 * connection test's question.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  InvalidCredentialsShapeException,
  type ConnectionCredentialsShapeValidatorPort,
} from '@openlinker/core/integrations';

import { findVonHalskyCredentialIssues } from '../../domain/policies/vonhalsky-credentials.policy';
import { VONHALSKY_BRAND } from '../../vonhalsky.constants';

export class VonHalskyConnectionCredentialsShapeValidatorAdapter
  implements ConnectionCredentialsShapeValidatorPort
{
  validate(credentials: Record<string, unknown>): Promise<void> {
    const missing = findVonHalskyCredentialIssues(credentials);
    return missing.length === 0
      ? Promise.resolve()
      : Promise.reject(
          new InvalidCredentialsShapeException(
            VONHALSKY_BRAND,
            `must include a non-empty ${missing.join(' and ')}`,
          ),
        );
  }
}
