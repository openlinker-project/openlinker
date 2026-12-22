/**
 * Return Approve Action (#4624)
 *
 * "Akceptuj" in the return detail header. For a return an operator recorded it
 * is OpenLinker's own approval; for a channel request (a Shopify return still
 * REQUESTED) it asks the channel to accept it, and the dialog names the channel.
 *
 * Shown only while there is something to approve: availability comes from the
 * server (never re-derived from the platform here), and an approved, declined,
 * closed or orphan return has no approval left to give.
 *
 * @module apps/web/src/features/returns/components
 */
import { useState, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useMessages } from '../../../shared/i18n';
import { AuthorizeReturnDialog } from './authorize-return-dialog';
import type { ReturnDetail } from '../api/returns.types';

interface ReturnApproveActionProps {
  detail: ReturnDetail;
  writeAccess: { canWrite: boolean; demoReadOnly: boolean; visible: boolean };
  /** The source connection's name, for a channel request. */
  channelName: string | null;
}

export function canApproveReturn(detail: ReturnDetail): boolean {
  return (
    detail.authorizeAvailability.supported &&
    detail.authorizedAt === null &&
    detail.declinedAt === null &&
    detail.closedAt === null &&
    detail.bucket !== 'orphan'
  );
}

export function ReturnApproveAction({
  detail,
  writeAccess,
  channelName,
}: ReturnApproveActionProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const copy = useMessages('returns').authorizeReturnDialog;

  if (!writeAccess.visible || !canApproveReturn(detail)) {
    return null;
  }
  const atChannel = detail.origin === 'source_ingested';

  return (
    <>
      <ReadOnlyLock active={writeAccess.demoReadOnly} message={copy.sourceTitle}>
        <Button
          tone="primary"
          disabled={writeAccess.demoReadOnly}
          onClick={() => {
            setOpen(true);
          }}
        >
          {copy.accept}
        </Button>
      </ReadOnlyLock>
      <AuthorizeReturnDialog
        returnId={detail.id}
        open={open}
        onOpenChange={setOpen}
        channelName={atChannel ? (channelName ?? copy.channelFallback) : null}
      />
    </>
  );
}
