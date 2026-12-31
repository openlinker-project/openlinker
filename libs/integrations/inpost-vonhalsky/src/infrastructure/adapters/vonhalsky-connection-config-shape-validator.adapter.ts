/**
 * InPost Von Halsky Connection Config Shape Validator
 *
 * Refuses, naming the field, a config that the client builder could not use.
 * On an update it also refuses a change of the environment or the
 * organization ID (`fixedStoreIssues`). The edit form shows both read-only,
 * and this covers the raw config editor and direct API calls.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 * @implements {ConnectionConfigShapeValidatorPort}
 */
import {
  InvalidConnectionConfigException,
  type ConnectionConfigShapeValidatorPort,
  type ConnectionConfigValidationContext,
  type FlatValidationIssue,
} from '@openlinker/core/integrations';

import {
  fixedStoreIssues,
  parseVonHalskyConfig,
} from '../../domain/policies/vonhalsky-config.policy';
import { VONHALSKY_BRAND } from '../../vonhalsky.constants';

export class VonHalskyConnectionConfigShapeValidatorAdapter
  implements ConnectionConfigShapeValidatorPort
{
  validate(
    config: Record<string, unknown>,
    context?: ConnectionConfigValidationContext,
  ): Promise<void> {
    const parsed = parseVonHalskyConfig(config);
    const issues: FlatValidationIssue[] = parsed.ok ? [] : [...parsed.issues];
    if (context?.previous) {
      issues.push(...fixedStoreIssues(config, context.previous));
    }
    return issues.length === 0
      ? Promise.resolve()
      : Promise.reject(new InvalidConnectionConfigException(VONHALSKY_BRAND, issues));
  }
}
