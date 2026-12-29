/**
 * Catalogue Stream Setting (#4710)
 *
 * Per-connection setting of a SHOP: whether products of its master catalogue reach it
 * without an operator's click, and whether a new product is published or left as a
 * draft. Off by default.
 *
 * Pure helpers (no I/O), the `readSendUnmappedAttributes` precedent. Read from
 * `Connection.config`. Platform-neutral: nothing here names a shop.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { ConnectionConfig } from './connection.types';

export const CATALOGUE_STREAM_CONFIG_KEY = 'catalogueStream';

export const CatalogueStreamStatusValues = ['draft', 'published'] as const;
/** The state a NEW shop product gets. An existing one keeps the state it has in the shop. */
export type CatalogueStreamStatus = (typeof CatalogueStreamStatusValues)[number];

export interface CatalogueStreamSetting {
  enabled: boolean;
  status: CatalogueStreamStatus;
}

/** Only a literal `true` turns the stream on. An unreadable status reads as `published`. */
export function readCatalogueStream(
  config: ConnectionConfig | null | undefined
): CatalogueStreamSetting {
  const raw = asRecord(config?.[CATALOGUE_STREAM_CONFIG_KEY]);
  return {
    enabled: raw?.['enabled'] === true,
    status: raw?.['status'] === 'draft' ? 'draft' : 'published',
  };
}

/**
 * Names the first thing wrong with a stored setting, or `null`. A bad value would read
 * as its default, so it is refused on write. Absent and `null` (a cleared value) are valid.
 */
export function describeInvalidCatalogueStream(
  config: ConnectionConfig | null | undefined
): { path: string; rule: 'object' | 'boolean' | 'one-of' } | null {
  const raw: unknown = config?.[CATALOGUE_STREAM_CONFIG_KEY];
  if (raw == null) return null;
  const setting = asRecord(raw);
  if (setting === null) return { path: CATALOGUE_STREAM_CONFIG_KEY, rule: 'object' };
  if (setting['enabled'] != null && typeof setting['enabled'] !== 'boolean') {
    return { path: `${CATALOGUE_STREAM_CONFIG_KEY}.enabled`, rule: 'boolean' };
  }
  const status = setting['status'];
  if (
    status != null &&
    !(CatalogueStreamStatusValues as readonly unknown[]).includes(status)
  ) {
    return { path: `${CATALOGUE_STREAM_CONFIG_KEY}.status`, rule: 'one-of' };
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
