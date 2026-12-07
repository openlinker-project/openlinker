/**
 * Furgonetka sandbox client for the e2e suite (#4502).
 *
 * The suite talks to Furgonetka directly for three things OpenLinker does not
 * expose: obtaining a user token for the connection it creates (the sandbox
 * login page is reCAPTCHA-protected, so the OAuth redirect cannot be driven
 * headlessly), moving a parcel through its tracking states
 * (`PUT /packages/tracking/simulate`, a sandbox-only endpoint), and checking
 * that a cancelled label left nothing behind in the account's cart.
 *
 * Configured from env; the suite skips when any of these is absent:
 * `FURGONETKA_SANDBOX_CLIENT_ID`, `FURGONETKA_SANDBOX_CLIENT_SECRET`,
 * `FURGONETKA_SANDBOX_USER`, `FURGONETKA_SANDBOX_PASSWORD`.
 *
 * Every password-grant login opens a new Furgonetka session and the account
 * keeps only 20, so the suite logs in once per run.
 *
 * @module api
 */

const SANDBOX_API = 'https://api.sandbox.furgonetka.pl';
const MEDIA_TYPE = 'application/vnd.furgonetka.v1+json';

export interface FurgonetkaSandboxEnv {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly user: string;
  readonly password: string;
}

export interface FurgonetkaTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
}

export interface FurgonetkaPackageSummary {
  readonly package_id: string;
  readonly state: string;
  readonly service: string;
  readonly user_reference_number: string | null;
  readonly parcels: ReadonlyArray<{ readonly package_no: string | null }>;
}

export function readFurgonetkaSandboxEnv(): FurgonetkaSandboxEnv | null {
  const clientId = process.env.FURGONETKA_SANDBOX_CLIENT_ID?.trim();
  const clientSecret = process.env.FURGONETKA_SANDBOX_CLIENT_SECRET?.trim();
  const user = process.env.FURGONETKA_SANDBOX_USER?.trim();
  const password = process.env.FURGONETKA_SANDBOX_PASSWORD;
  if (!clientId || !clientSecret || !user || !password) {
    return null;
  }
  return { clientId, clientSecret, user, password };
}

export class FurgonetkaSandbox {
  private tokens: FurgonetkaTokens | null = null;

  constructor(private readonly env: FurgonetkaSandboxEnv) {}

  /** One password-grant login per run (each login takes one of the 20 sessions). */
  async login(): Promise<FurgonetkaTokens> {
    if (this.tokens) {
      return this.tokens;
    }
    const basic = Buffer.from(`${this.env.clientId}:${this.env.clientSecret}`).toString('base64');
    const response = await fetch(`${SANDBOX_API}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'password',
        scope: 'api',
        username: this.env.user,
        password: this.env.password,
      }),
    });
    if (!response.ok) {
      throw new Error(`Furgonetka sandbox login failed: HTTP ${response.status}`);
    }
    const body = (await response.json()) as { access_token: string; refresh_token: string; expires_in: number };
    this.tokens = {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: new Date(Date.now() + body.expires_in * 1000).toISOString(),
    };
    return this.tokens;
  }

  get credentials(): Record<string, string> {
    if (!this.tokens) {
      throw new Error('FurgonetkaSandbox.login() must run first');
    }
    return { ...this.tokens, clientId: this.env.clientId, clientSecret: this.env.clientSecret };
  }

  /** `GET /account/services` id for a carrier code (`dpd`, `inpost`, ...). */
  async serviceId(service: string): Promise<string> {
    const body = await this.request<{ services: Array<{ id: number; service: string }> }>('GET', '/account/services');
    const match = body.services.find((s) => s.service === service);
    if (!match) {
      throw new Error(`The sandbox account has no ${service} service`);
    }
    return String(match.id);
  }

  async getPackage(packageId: string): Promise<FurgonetkaPackageSummary> {
    return this.request<FurgonetkaPackageSummary>('GET', `/packages/${packageId}`);
  }

  /** Sandbox-only: rewrite a parcel's tracking history up to `state`. */
  async simulateTracking(packageId: string, packageNo: string, state: string): Promise<void> {
    await this.request('PUT', '/packages/tracking/simulate', {
      packages_id: Number(packageId),
      package_no: packageNo,
      tracking_state: state,
    });
  }

  /** Packages still in the account's cart (`waiting`) carrying `reference`. */
  async waitingWithReference(reference: string): Promise<FurgonetkaPackageSummary[]> {
    const query = new URLSearchParams({ list_type: 'waiting', query: reference, limit: '20' });
    const body = await this.request<{ packages: FurgonetkaPackageSummary[] }>('GET', `/packages?${query.toString()}`);
    return body.packages.filter((p) => p.user_reference_number === reference);
  }

  private async request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const tokens = await this.login();
    const headers: Record<string, string> = { Authorization: `Bearer ${tokens.accessToken}`, Accept: MEDIA_TYPE };
    // Furgonetka answers 400 "JSON decode error" to a Content-Type on a bodiless GET.
    if (body !== undefined) {
      headers['Content-Type'] = MEDIA_TYPE;
    }
    const response = await fetch(`${SANDBOX_API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`Furgonetka sandbox ${method} ${path}: HTTP ${response.status} ${await response.text()}`);
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }
}
