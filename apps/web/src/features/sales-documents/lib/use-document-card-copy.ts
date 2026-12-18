/**
 * Document card copy with the registry named at runtime
 *
 * The card's copy is provider-neutral: it says "Sent to {registry}", and the
 * registry's name comes from the plugin that owns it
 * (`regulatoryAuthorityName`), so no provider is named in shared copy. A
 * deployment with no such plugin leaves the name empty rather than guessing one.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { useMemo } from 'react';
import { useMessages } from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';

type DocumentCardCopy = ReturnType<typeof useMessages<'sales-documents'>>['documentCard'];

function fill<T>(value: T, registry: string): T {
  if (typeof value === 'string') return value.split('{registry}').join(registry) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fill(v, registry)]),
    ) as T;
  }
  return value;
}

export function useRegulatoryAuthorityName(): string {
  const platforms = usePlatforms();
  return platforms.find((p) => p.regulatoryAuthorityName !== undefined)?.regulatoryAuthorityName ?? '';
}

export function useDocumentCardCopy(): DocumentCardCopy {
  const copy = useMessages('sales-documents').documentCard;
  const registry = useRegulatoryAuthorityName();
  return useMemo(() => fill(copy, registry), [copy, registry]);
}
