/**
 * OMS Connection Config Shape Validator
 *
 * Refuses a malformed `config.packPolicy` on an OL-OMS connection (#4393,
 * ADR-045 amendment). Registered at the OMS adapter key, so `ConnectionService`
 * runs it on create and on every config update and maps the thrown exception to
 * a 400. It lives in the plugin, not in `ConnectionService` like `autoDispatch`,
 * because only the OMS executor reads these keys.
 *
 * Only `packPolicy` is checked: the config carries other keys (`autoDispatch`,
 * authority claims) with their own validators, and refusing what this plugin
 * does not own would block unrelated saves.
 *
 * @module libs/oms/src/packing
 */
import {
  type ConnectionConfigShapeValidatorPort,
  InvalidConnectionConfigException,
} from '@openlinker/core/integrations';

import { describeInvalidPackPolicy } from './pack-policy.types';

export class OmsConnectionConfigShapeValidatorAdapter implements ConnectionConfigShapeValidatorPort {
  constructor(private readonly pluginName: string) {}

  validate(config: Record<string, unknown>): Promise<void> {
    const issue = describeInvalidPackPolicy(config);
    if (issue) {
      // `config.` prefix: the path an admin sees must match the PATCH body.
      return Promise.reject(
        new InvalidConnectionConfigException(this.pluginName, [
          { path: `config.${issue.path}`, message: issue.message },
        ])
      );
    }
    return Promise.resolve();
  }
}
