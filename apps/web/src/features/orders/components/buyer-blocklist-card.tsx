/**
 * Buyer Blocklist Card (#3599)
 *
 * Shown on an order the buyer blocklist is holding: which entries it matched,
 * why each was added and by whom, and the release. Neutral on purpose - the
 * order header right above it already carries the "on hold" colour.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, SettingsGlyph, StatusCard, TimeDisplay } from '@openlinker/ui';
import { BuyerBlocklistValue } from '../../customers';
import { useDemoMode } from '../../system';
import { useIsAdmin, useWriteAccess } from '../../../shared/auth/use-permission';
import { renderRich, useMessages } from '../../../shared/i18n';
import type { OrderHold } from '../api/orders.types';
import { useLastHold } from '../hooks/use-last-hold';
import { ReleaseOrderHoldDialog } from './release-order-hold-dialog';

export function BuyerBlocklistCard({
  activeHold,
}: {
  activeHold: OrderHold | null | undefined;
}): ReactElement | null {
  const messages = useMessages('buyer-blocklist');
  const copy = messages.card;
  const resumeFailedCopy = useMessages('orders').holds.panel.resumeFailed;
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const canRelease = useWriteAccess('orders:write', useDemoMode()).canWrite && isAdmin;
  const [releasing, setReleasing] = useState(false);
  const [resumeFailed, setResumeFailed] = useState(false);
  const lastHold = useLastHold(activeHold);
  const hits = activeHold?.blocklistHits ?? [];

  // Never mounted for an order the blocklist did not hold.
  if (!lastHold?.blocklistHits?.length) return null;

  return (
    <>
      {resumeFailed ? (
        <Alert tone="warning">
          {renderRich(resumeFailedCopy, { strong: (text) => <strong>{text}</strong> })}
        </Alert>
      ) : null}
      {hits.length > 0 ? (
        <StatusCard
          className="buyer-blocklist-card"
          data-testid="buyer-blocklist-card"
          icon={<SettingsGlyph name="blocklist" size={24} />}
          title={
            <>
              {copy.title}
              <span className="buyer-blocklist-card__sub">
                {copy.message}
                {canRelease ? null : ` ${copy.adminReleases}`}
              </span>
            </>
          }
          aside={
            canRelease ? (
              <span className="buyer-blocklist-card__actions">
                <Button
                  tone="ghost"
                  className="button--sm"
                  onClick={() => {
                    void navigate('/settings/buyer-blocklist');
                  }}
                >
                  {copy.openList}
                </Button>
                <Button
                  tone="secondary"
                  className="button--sm"
                  onClick={() => {
                    setReleasing(true);
                  }}
                >
                  {copy.release}
                </Button>
              </span>
            ) : undefined
          }
        >
          <ul className="buyer-blocklist-card__hits">
            {hits.map((hit) => (
              <li key={hit.entryId}>
                <span className="buyer-blocklist-card__why">{hit.reason ?? messages.noReason}</span>
                <span className="buyer-blocklist-card__by">
                  {hit.addedByUsername}, <TimeDisplay iso={hit.addedAt} format="date" />
                </span>
                <span className="buyer-blocklist-card__what">
                  <span className="buyer-blocklist-card__type">{messages.types[hit.type]}</span>
                  <BuyerBlocklistValue entry={hit} />
                </span>
              </li>
            ))}
          </ul>
        </StatusCard>
      ) : null}
      <ReleaseOrderHoldDialog
        open={releasing}
        hold={lastHold}
        onOpenChange={setReleasing}
        onReleased={(resume) => {
          setResumeFailed(resume?.status === 'failed');
        }}
      />
    </>
  );
}
