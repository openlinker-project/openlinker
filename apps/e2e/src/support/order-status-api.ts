/**
 * Plain HTTP calls of the order status suite (#4661)
 *
 * A raw response rather than the typed client: these specs assert on refusals
 * and on what a role does NOT receive.
 *
 * @module support
 */
import type { APIRequestContext, APIResponse } from '@playwright/test';
import type { E2eEnv } from '../config/env';

export interface OrderStatusApi {
  get(path: string): Promise<APIResponse>;
  post(path: string, data?: unknown): Promise<APIResponse>;
  delete(path: string): Promise<APIResponse>;
}

export async function orderStatusApi(request: APIRequestContext, env: E2eEnv, username = env.adminUser): Promise<OrderStatusApi> {
  const login = await request.post(`${env.apiUrl}/v1/auth/login`, { data: { username, password: env.adminPass } });
  if (!login.ok()) throw new Error(`Login of ${username} failed: HTTP ${login.status()}`);
  const { access_token } = (await login.json()) as { access_token: string };
  const headers = { Authorization: `Bearer ${access_token}` };
  return {
    get: (path) => request.get(`${env.apiUrl}/v1${path}`, { headers }),
    post: (path, data) => request.post(`${env.apiUrl}/v1${path}`, { headers, data }),
    delete: (path) => request.delete(`${env.apiUrl}/v1${path}`, { headers }),
  };
}
