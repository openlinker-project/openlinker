/**
 * Furgonetka API namespace (#4501)
 *
 * The two OAuth calls of the Furgonetka connection (#4498): start the
 * authorization (create a connection, or re-authorize one with
 * `connectionId`) and complete it with the code and state Furgonetka sends the
 * operator back with.
 *
 * @module features/furgonetka/api
 */
import type { ApiRequest } from '../../../app/api/api-client';

export const FURGONETKA_ENVIRONMENT_VALUES = ['sandbox', 'production'] as const;
export type FurgonetkaEnvironment = (typeof FURGONETKA_ENVIRONMENT_VALUES)[number];

export interface StartFurgonetkaOAuthInput {
  environment: FurgonetkaEnvironment;
  connectionName?: string;
  /** Re-authorize this connection instead of creating one. */
  connectionId?: string;
  companyId?: number;
  /** The sales space the new connection belongs to, and the item of its setup plan it completes. */
  salesSpaceId?: string;
  setupItemId?: string;
}

export interface StartFurgonetkaOAuthResponse {
  authorizationUrl: string;
  state: string;
}

export interface FurgonetkaCallbackResponse {
  message: string;
  connectionId: string;
  connectionName: string;
}

export interface FurgonetkaApi {
  startOAuth: (input: StartFurgonetkaOAuthInput) => Promise<StartFurgonetkaOAuthResponse>;
  handleCallback: (code: string, state: string) => Promise<FurgonetkaCallbackResponse>;
}

export function createFurgonetkaApi(request: ApiRequest): FurgonetkaApi {
  return {
    startOAuth: (input) =>
      request<StartFurgonetkaOAuthResponse>('/integrations/furgonetka/oauth/connect', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    handleCallback: (code, state) =>
      request<FurgonetkaCallbackResponse>(
        `/integrations/furgonetka/oauth/callback?${new URLSearchParams({ code, state }).toString()}`,
      ),
  };
}
