/**
 * Sales spaces Testing Fakes
 *
 * An install with one sales space: every connection may work with every other. Test
 * files only, behind `@openlinker/core/sales-spaces/testing`.
 *
 * @module libs/core/src/sales-spaces/testing
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { ISalesSpaceScopeService } from '../application/services/sales-space-scope.service.interface';
import { SalesSpaceScope } from '../domain/types/sales-space-scope';

/** Pass `source` when the code under test reads the connection the scope belongs to. */
export const singleSalesSpaceScopeService = (
  source: Connection | null = null
): ISalesSpaceScopeService => {
  const scope = new SalesSpaceScope(source, false, new Set());
  return {
    forConnection: () => Promise.resolve(scope),
    assertMayWorkTogether: () => Promise.resolve(),
    forConnections: (ids) => Promise.resolve(new Map(ids.map((id) => [id, scope]))),
  };
};
