/**
 * Furgonetka Connection Credentials Shape Validator
 *
 * The stored blob must carry both tokens, a parseable expiry and the app's
 * client id + secret - the shape the OAuth code exchange writes and every
 * refresh rewrites.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { ConnectionCredentialsShapeValidatorPort } from '@openlinker/core/integrations';
import { InvalidCredentialsShapeException } from '@openlinker/core/integrations';

import { findFurgonetkaCredentialIssues } from '../../domain/policies/furgonetka-credentials.policy';

export class FurgonetkaConnectionCredentialsShapeValidatorAdapter implements ConnectionCredentialsShapeValidatorPort {
  constructor(private readonly pluginName: string) {}

  validate(credentials: Record<string, unknown>): Promise<void> {
    const issues = findFurgonetkaCredentialIssues(credentials);
    return issues.length === 0
      ? Promise.resolve()
      : Promise.reject(
          new InvalidCredentialsShapeException(
            this.pluginName,
            `must include non-empty ${issues.join(', ')} (expiresAt as an ISO timestamp); connect Furgonetka with OAuth to obtain them`,
          ),
        );
  }
}
