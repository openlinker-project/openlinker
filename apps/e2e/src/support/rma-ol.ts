/**
 * OpenLinker API helpers for the RMA e2e (#4624).
 *
 * Thin wrappers over a Playwright request client. The API takes a Bearer
 * token, so the helper logs in once as the e2e admin and sends it on every call.
 *
 * @module apps/e2e/src/support
 */
import type { APIRequestContext, APIResponse } from '@playwright/test';

export interface RmaOl {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<{ status: number; body: T }>;
  patch<T>(path: string, body: unknown): Promise<T>;
  /** `nameIncludes` picks one when a platform has several connections (Erli: Demo-OL and the own shop). */
  connectionId(platformType: string, nameIncludes?: string): Promise<string>;
  waitFor<T>(label: string, read: () => Promise<T | undefined>, timeoutMs?: number): Promise<T>;
}

export function rmaOl(
  request: APIRequestContext,
  apiUrl: string,
  admin: { user: string; pass: string },
): RmaOl {
  const url = (path: string): string => `${apiUrl}/v1${path}`;
  let token: string | null = null;
  const headers = async (): Promise<Record<string, string>> => {
    if (token === null) {
      const login = await request.post(url('/auth/login'), {
        data: { username: admin.user, password: admin.pass },
      });
      if (!login.ok()) {
        throw new Error(`login -> HTTP ${login.status()}`);
      }
      const body = (await login.json()) as { accessToken?: string; access_token?: string };
      token = body.accessToken ?? body.access_token ?? null;
      if (token === null) {
        throw new Error('login answered without a token');
      }
    }
    return { Authorization: `Bearer ${token}` };
  };
  const json = async <T>(response: APIResponse, what: string): Promise<T> => {
    if (!response.ok()) {
      throw new Error(`${what} -> HTTP ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as T;
  };

  const ol: RmaOl = {
    async get<T>(path: string): Promise<T> {
      return json<T>(await request.get(url(path), { headers: await headers() }), `GET ${path}`);
    },
    async post<T>(path: string, body: unknown = {}): Promise<{ status: number; body: T }> {
      // Issuing a document waits on the provider's own async task (inFakt can take tens of
      // seconds on its sandbox), so the request outlives the default 15 s.
      const response = await request.post(url(path), {
        data: body,
        headers: await headers(),
        timeout: 120_000,
      });
      const text = await response.text();
      return { status: response.status(), body: (text === '' ? null : JSON.parse(text)) as T };
    },
    async patch<T>(path: string, body: unknown): Promise<T> {
      return json<T>(
        await request.patch(url(path), { data: body, headers: await headers() }),
        `PATCH ${path}`,
      );
    },
    async connectionId(platformType: string, nameIncludes?: string): Promise<string> {
      const list = await ol.get<{ items?: ConnectionRow[] } | ConnectionRow[]>('/connections');
      const rows = Array.isArray(list) ? list : (list.items ?? []);
      const match = rows.find(
        (row) =>
          row.platformType === platformType &&
          row.status === 'active' &&
          (nameIncludes === undefined || row.name.includes(nameIncludes)),
      );
      if (match === undefined) {
        throw new Error(`no active ${platformType} connection${nameIncludes ? ` named *${nameIncludes}*` : ''} on this stack`);
      }
      return match.id;
    },
    async waitFor<T>(label: string, read: () => Promise<T | undefined>, timeoutMs = 240_000): Promise<T> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const value = await read();
        if (value !== undefined) {
          return value;
        }
        if (Date.now() > deadline) {
          throw new Error(`timed out after ${timeoutMs} ms waiting for: ${label}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
    },
  };
  return ol;
}

interface ConnectionRow {
  id: string;
  platformType: string;
  name: string;
  status: string;
}

export interface ReturnListItem {
  id: string;
  externalReturnId: string | null;
  internalOrderId: string | null;
}

export interface ReturnListPage {
  items: ReturnListItem[];
  total: number;
}
