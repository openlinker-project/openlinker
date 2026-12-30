/**
 * Firms Testing Fakes
 *
 * An install with one firm: every connection may work with every other. Test
 * files only, behind `@openlinker/core/firms/testing`.
 *
 * @module libs/core/src/firms/testing
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { IFirmScopeService } from '../application/services/firm-scope.service.interface';
import { FirmScope } from '../domain/types/firm-scope';

/** Pass `source` when the code under test reads the connection the scope belongs to. */
export const singleFirmScopeService = (source: Connection | null = null): IFirmScopeService => {
  const scope = new FirmScope(source, false, new Set());
  return {
    forConnection: () => Promise.resolve(scope),
    assertMayWorkTogether: () => Promise.resolve(),
    forConnections: (ids) => Promise.resolve(new Map(ids.map((id) => [id, scope]))),
  };
};
