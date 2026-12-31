/**
 * Automatic publishing of the main catalogue (#4710)
 *
 * Browser-side reader for `Connection.config.catalogueStream`. The browser cannot import
 * `@openlinker/core` (#591), so this mirrors core's `readCatalogueStream`: only the
 * boolean `true` reads as on, and any status other than `draft` reads as `published`.
 *
 * @module features/connections/lib
 */
export interface CatalogueStreamSetting {
  enabled: boolean;
  /** The state a new product gets in the shop. */
  status: 'draft' | 'published';
}

export function readCatalogueStream(
  config: Record<string, unknown> | null | undefined,
): CatalogueStreamSetting {
  const raw = config?.catalogueStream;
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    enabled: stored.enabled === true,
    status: stored.status === 'draft' ? 'draft' : 'published',
  };
}
