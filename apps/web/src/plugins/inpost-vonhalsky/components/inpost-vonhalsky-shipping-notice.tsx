/**
 * InPost Von Halsky shipping notice
 *
 * InPost links a parcel to its order by itself, and only for an InPost (ShipX)
 * label that carries the order's own email. The seller must know this before
 * the first order, so the setup says it and links to the InPost shipping setup
 * when no such connection exists. While the list of connections is unknown it
 * claims nothing about it.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { useConnectionsQuery } from '../../../features/connections';
import { Alert } from '@openlinker/ui';
import { useVonHalskyMessages } from '../messages';

const INPOST_SHIPPING = { platformType: 'inpost' } as const;

export function VonHalskyShippingNotice({
  opensNewTab = false,
}: {
  /** For the unsaved form: leaving it in the same tab would lose what was typed. */
  readonly opensNewTab?: boolean;
}): ReactElement {
  const copy = useVonHalskyMessages().shippingNotice;
  const carriers = useConnectionsQuery(INPOST_SHIPPING);

  return (
    <Alert tone="info" title={copy.title}>
      <p>{copy.body}</p>
      {carriers.data?.length === 0 ? (
        <p>
          {copy.missing}{' '}
          <Link
            className="link"
            to="/connections/new/inpost"
            {...(opensNewTab ? { target: '_blank', rel: 'noreferrer' } : {})}
          >
            {opensNewTab ? copy.linkNewTab : copy.link}
          </Link>
        </p>
      ) : null}
    </Alert>
  );
}
