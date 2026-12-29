/**
 * InPost Von Halsky Missing Scope Exception
 *
 * The keys work, but the application lacks a scope. New keys would not help,
 * so this is not a login problem: the operator adds the scope in the Merchant
 * Portal. The message starts with core's form, so the Health tab can name the
 * scope.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
import { missingPermissionErrorText } from '@openlinker/core/integrations';

import type { VonHalskyScope } from '../../vonhalsky.constants';

export class VonHalskyMissingScopeException extends Error {
  constructor(
    message: string,
    /** Null when the token service refused the whole scope list. */
    public readonly scope: VonHalskyScope | null,
  ) {
    super(scope === null ? message : missingPermissionErrorText({ label: scope, code: scope }, message));
    this.name = 'VonHalskyMissingScopeException';
    Error.captureStackTrace(this, VonHalskyMissingScopeException);
  }
}
