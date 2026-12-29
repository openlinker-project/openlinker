/**
 * CatalogueStreamNotifier (#4710)
 *
 * Tells the operator, in the bell, that a shop refused products sent to it automatically.
 * Nobody is on the connection page when that happens, so the read runs behind every page.
 * Renders nothing. It lives in `app` because it joins two features that do not import
 * each other: connections and the release center.
 *
 * One message per shop and day of the newest refusal: a shop that keeps refusing says so
 * again the next day, and a repeated read of the same state says nothing.
 *
 * @module app
 */
import { useEffect } from 'react';
import { useCatalogueStreamAttentionQuery } from '../features/connections';
import {
  publishNotification,
  useReleaseCenterAccess,
  useReleaseStateQuery,
} from '../features/release-center';
import { interpolate, useFormat, useMessages, usePlural } from '../shared/i18n';

export function CatalogueStreamNotifier(): null {
  const copy = useMessages('connections').catalogueStreamNotifier;
  const plural = usePlural();
  const format = useFormat();
  // The bell takes messages once the release state is read, and drops earlier ones. A
  // packer has no access to either.
  const { canRead } = useReleaseCenterAccess();
  const bellIsReady = useReleaseStateQuery().data !== undefined && canRead;
  const { data } = useCatalogueStreamAttentionQuery({ enabled: bellIsReady });

  useEffect(() => {
    for (const shop of data ?? []) {
      publishNotification({
        dedupeKey: `catalogue-stream:${shop.connectionId}:${shop.lastRefusedAt.slice(0, 10)}`,
        severity: 'warning',
        title: interpolate(copy.title, { shop: shop.connectionName }),
        body: plural(shop.refused, copy.body, { n: format.number(shop.refused) }),
        action: { label: copy.action, to: `/connections/${shop.connectionId}?tab=health` },
      });
    }
  }, [data, copy, plural, format]);

  return null;
}
