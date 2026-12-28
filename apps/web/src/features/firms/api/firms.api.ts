/**
 * Firms API client
 *
 * @module features/firms/api
 */
import type { Firm, FirmPatch, FirmsOverview, ServiceChoices } from './firms.types';

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export interface FirmsApi {
  list: () => Promise<Firm[]>;
  getOverview: () => Promise<FirmsOverview>;
  create: (input: FirmPatch & { name: string }) => Promise<Firm>;
  update: (firmId: string, patch: FirmPatch) => Promise<Firm>;
  assignConnection: (connectionId: string, firmId: string) => Promise<void>;
  chooseServices: (connectionId: string, choices: ServiceChoices) => Promise<void>;
  shareConnection: (connectionId: string, firmId: string) => Promise<void>;
  unshareConnection: (connectionId: string, firmId: string) => Promise<void>;
}

export function createFirmsApi(request: ApiRequest): FirmsApi {
  const send = <T>(path: string, method: string, body?: unknown): Promise<T> =>
    request<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return {
    list: () => request('/firms'),
    getOverview: () => request('/firms/overview'),
    create: (input) => send('/firms', 'POST', input),
    update: (firmId, patch) => send(`/firms/${firmId}`, 'PATCH', patch),
    assignConnection: (connectionId, firmId) =>
      send(`/connections/${connectionId}/firm`, 'PUT', { firmId }),
    chooseServices: (connectionId, choices) =>
      send(`/connections/${connectionId}/service-choices`, 'PUT', choices),
    shareConnection: (connectionId, firmId) =>
      send(`/connections/${connectionId}/firm-shares/${firmId}`, 'PUT'),
    unshareConnection: (connectionId, firmId) =>
      send(`/connections/${connectionId}/firm-shares/${firmId}`, 'DELETE'),
  };
}
