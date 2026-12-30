/**
 * ShopProductLinksNotifier (#4729)
 *
 * Tells the operator, in the bell, that a check of a shop ended and found pairs. A check
 * of a large shop takes long, so nobody waits for it on the page. Renders nothing. It
 * lives in `app` because it joins two features that do not import each other.
 *
 * One message per check. A check that found no pair says nothing here: there is nothing
 * to approve, and the page shows the result.
 *
 * @module app
 */
import { useEffect } from 'react';
import { useShopProductLinksAttentionQuery } from '../features/connections';
import {
  publishNotification,
  useReleaseCenterAccess,
  useReleaseStateQuery,
} from '../features/release-center';
import { interpolate, useFormat, useMessages, usePlural } from '../shared/i18n';

export function ShopProductLinksNotifier(): null {
  const copy = useMessages('connections').shopProductLinksNotifier;
  const plural = usePlural();
  const format = useFormat();
  // The bell takes messages once the release state is read, and drops earlier ones.
  const { canRead } = useReleaseCenterAccess();
  const bellIsReady = useReleaseStateQuery().data !== undefined && canRead;
  const { data } = useShopProductLinksAttentionQuery({ enabled: bellIsReady });

  useEffect(() => {
    for (const shop of data ?? []) {
      publishNotification({
        dedupeKey: `shop-product-links:${shop.connectionId}:${shop.checkId}`,
        severity: 'info',
        title: interpolate(copy.title, { shop: shop.connectionName }),
        body: plural(shop.suggested, copy.body, { n: format.number(shop.suggested) }),
        action: { label: copy.action, to: `/connections/${shop.connectionId}?tab=products` },
      });
    }
  }, [data, copy, plural, format]);

  return null;
}
