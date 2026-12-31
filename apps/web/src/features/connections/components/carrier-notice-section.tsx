/**
 * CarrierNoticeSection (#4465)
 *
 * "Shipping notice" on a CARRIER connection. The moment a shop gets the
 * tracking number is that shop's choice, so a carrier only says where it is
 * set and lists what each shop chose. Replaces the label-purchase checkbox
 * (#4097) the carrier used to carry for every shop it served.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { usePlatform, usePlatforms } from '../../../shared/plugins';
import type { Connection } from '../api/connections.types';
import { isShippingNoticeChannel, readTrackingNoticeMoment } from '../lib/shipping-notice-moment';

export function CarrierNoticeSection({
  connection,
  allConnections,
}: {
  connection: Connection;
  allConnections: readonly Connection[];
}): ReactElement {
  const copy = useMessages('connections').shippingNoticeSection.carrier;
  const platform = usePlatform(connection.platformType);
  const platforms = usePlatforms();
  // A channel that finds the parcel by itself has no moment (#4692).
  const linksParcels = (shop: Connection): boolean =>
    platforms.some((p) => p.platformType === shop.platformType && p.parcelLink !== undefined);
  const shops = allConnections.filter((c) => c.id !== connection.id && isShippingNoticeChannel(c));

  return (
    <section className="rate-limit-section" data-testid="carrier-notice-section">
      <h3 className="rate-limit-section__title">{copy.title}</h3>
      <p className="muted-text">{interpolate(copy.body, { connection: connection.name })}</p>
      <details className="carrier-notice__shops">
        <summary>{interpolate(copy.showShops, { count: shops.length })}</summary>
        <ul>
          {shops.map((shop) => (
            <li key={shop.id}>
              <Link to={`/connections/${shop.id}/edit`}>{shop.name}</Link>
              <span>
                {linksParcels(shop) ? copy.fromLabel : copy.moments[readTrackingNoticeMoment(shop.config)]}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {platform?.reportsCarrierPickup ? (
        <p className="muted-text carrier-notice__fine">
          {interpolate(copy.reportsPickup, { carrier: platform.shortLabel ?? platform.displayName })}
        </p>
      ) : null}
    </section>
  );
}
