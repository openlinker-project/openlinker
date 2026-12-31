/**
 * InPost Von Halsky Test Helper
 *
 * Scripted answers for specs. The answers are real `Response` objects, so
 * headers and bodies are read as in production. Error bodies are the ones
 * Stage sent (#4658).
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';

export const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
export const CLIENT_ID = 'client-id-value';
export const CLIENT_SECRET = 'client-secret-value';
export const ACCESS_TOKEN = 'access-token-value';
export const TOKEN_URL = 'https://stage-account.inpost-group.com/oauth2/token';
export const API_URL = 'https://stage-api.inpost-group.com/inpsa';

export function answer(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): Response {
  const text = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}

export const STAGE_ERRORS = {
  rejectedKeys: (): Response => answer(401, { error: 'invalid_client' }),
  badToken: (): Response =>
    answer(401, { timestamp: '2026-12-29T10:00:00Z', message: 'JWT token invalid', status: 401 }),
  missingScope: (): Response => answer(403, { errorCode: 'FORBIDDEN', errorMessage: 'Access Denied' }),
  wrongOrganization: (): Response => answer(403),
  wrongData: (): Response =>
    answer(400, {
      errorCode: 'CONSTRAINT_VIOLATION',
      errorMessage: 'Failed to read HTTP message',
      details: [{ field: 'limit', detail: 'musi być mniejsze lub równe 30' }],
    }),
};

export const login = (token: string = ACCESS_TOKEN, expiresIn: unknown = 599): Response =>
  answer(200, { access_token: token, expires_in: expiresIn, token_type: 'Bearer' });

export type FetchMock = jest.Mock<Promise<Response>, [string, RequestInit]>;

/** Answers in order: a `Response`, or an `Error` that the transport throws. */
export function scriptedFetch(...script: Array<Response | Error>): FetchMock {
  const queue = [...script];
  return jest.fn((url: string, _init: RequestInit): Promise<Response> => {
    const next = queue.shift();
    if (next === undefined) {
      return Promise.reject(new Error(`Unexpected request to ${url}`));
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
}

export function connectionFixture(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'connection-1',
    platformType: 'inpost-vonhalsky',
    name: 'Von Halsky',
    status: 'active',
    config: { environment: 'stage', organizationId: ORGANIZATION_ID },
    credentialsRef: 'db:ref-1',
    enabledCapabilities: [],
    ...overrides,
  } as Connection;
}

export function credentialsResolver(
  stored: Record<string, unknown> = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
): CredentialsResolverPort {
  return { get: jest.fn().mockResolvedValue(stored) } as unknown as CredentialsResolverPort;
}

export async function caught(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('Expected a rejection');
}
