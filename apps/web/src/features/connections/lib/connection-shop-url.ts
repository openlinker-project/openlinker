import type { Connection } from '../api/connections.types';

/** The shop's own address, if the connection stores one, for a header link. */
export function shopUrlOf(connection: Connection): string | undefined {
  for (const key of ['shopUrl', 'baseUrl', 'siteUrl', 'storefrontBaseUrl']) {
    const value = connection.config[key];
    if (typeof value === 'string' && /^https?:\/\//.test(value)) return value;
  }
  return undefined;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
