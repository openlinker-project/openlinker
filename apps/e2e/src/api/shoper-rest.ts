/**
 * Shoper REST - read-only client for e2e assertions
 *
 * Reads what the SHOP holds, so a spec can assert that a value OpenLinker
 * wrote actually landed there rather than trusting OpenLinker's own record of
 * having written it. Reads only: nothing here creates or edits shop data.
 *
 * Shoper accepts its API token as a Bearer token directly (verified on a trial
 * shop); the token comes from the environment and is never logged.
 *
 * @module apps/e2e/src/api
 */

export interface ShoperRestEnv {
  /** Shop root, e.g. `https://sklep123456.shoparena.pl`. */
  readonly baseUrl: string;
  readonly token: string;
}

/** A parcel as `GET /parcels` lists it (only the fields specs assert on). */
export interface ShoperParcel {
  readonly parcel_id: number;
  readonly order_id: number;
  readonly shipping_id: number;
  readonly shipping_code: string | null;
  readonly sent: boolean | number | string;
}

/** `E2E_SHOPER_BASE_URL` + `E2E_SHOPER_TOKEN`, or `null` when either is unset. */
export function readShoperRestEnv(): ShoperRestEnv | null {
  const baseUrl = process.env.E2E_SHOPER_BASE_URL;
  const token = process.env.E2E_SHOPER_TOKEN;
  if (!baseUrl || !token) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ''), token };
}

export class ShoperRest {
  constructor(private readonly env: ShoperRestEnv) {}

  /** Every parcel attached to a Shoper order. */
  async parcelsForOrder(orderId: string): Promise<ShoperParcel[]> {
    const filters = encodeURIComponent(JSON.stringify({ order_id: Number(orderId) }));
    const body = await this.get<{ list?: ShoperParcel[] }>(`/parcels?limit=50&filters=${filters}`);
    return body.list ?? [];
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(`${this.env.baseUrl}/webapi/rest${path}`, {
      headers: { authorization: `Bearer ${this.env.token}`, accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Shoper GET ${path} answered ${res.status}`);
    }
    return (await res.json()) as T;
  }
}
