/**
 * Sales spaces API client
 *
 * @module features/sales-spaces/api
 */
import type {
  SalesSpace,
  SalesSpacePatch,
  SalesSpacesOverview,
  ServiceChoices,
} from './sales-spaces.types';

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export interface SalesSpacesApi {
  list: () => Promise<SalesSpace[]>;
  getOverview: () => Promise<SalesSpacesOverview>;
  create: (input: SalesSpacePatch & { name: string }) => Promise<SalesSpace>;
  update: (salesSpaceId: string, patch: SalesSpacePatch) => Promise<SalesSpace>;
  assignConnection: (connectionId: string, salesSpaceId: string) => Promise<void>;
  chooseServices: (connectionId: string, choices: ServiceChoices) => Promise<void>;
  shareConnection: (connectionId: string, salesSpaceId: string) => Promise<void>;
  unshareConnection: (connectionId: string, salesSpaceId: string) => Promise<void>;
}

export function createSalesSpacesApi(request: ApiRequest): SalesSpacesApi {
  const send = <T>(path: string, method: string, body?: unknown): Promise<T> =>
    request<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    list: () => request('/sales-spaces'),
    getOverview: () => request('/sales-spaces/overview'),
    create: (input) => send('/sales-spaces', 'POST', input),
    update: (salesSpaceId, patch) => send(`/sales-spaces/${salesSpaceId}`, 'PATCH', patch),
    assignConnection: (connectionId, salesSpaceId) =>
      send(`/connections/${connectionId}/sales-space`, 'PUT', { salesSpaceId }),
    chooseServices: (connectionId, choices) =>
      send(`/connections/${connectionId}/service-choices`, 'PUT', choices),
    shareConnection: (connectionId, salesSpaceId) =>
      send(`/connections/${connectionId}/sales-space-shares/${salesSpaceId}`, 'PUT'),
    unshareConnection: (connectionId, salesSpaceId) =>
      send(`/connections/${connectionId}/sales-space-shares/${salesSpaceId}`, 'DELETE'),
  };
}
