/**
 * Delete mailbox dialogs (#4472)
 *
 * A mailbox nothing uses is deleted after a confirmation. One still in use is
 * refused, listing every place that sends from it - OpenLinker never picks a
 * replacement, so the operator moves those places first.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { MailboxUsage } from '../api/mailboxes.types';

export function MailboxDeleteBlockedDialog({
  address,
  usage,
  ruleName,
  onClose,
}: {
  address: string;
  usage: MailboxUsage;
  ruleName: (name: string) => string;
  onClose: () => void;
}): ReactElement {
  const copy = useMessages('mailboxes').delete;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="mailbox-delete" data-testid="mailbox-delete-blocked">
        <DialogTitle>{copy.blockedTitle}</DialogTitle>
        <DialogDescription>{interpolate(copy.blockedDescription, { address })}</DialogDescription>
        <ul className="mailbox-delete__used">
          {usage.account ? <li>{copy.account}</li> : null}
          {usage.rules.map((rule) => (
            <li key={rule.id}>{interpolate(copy.rule, { name: ruleName(rule.name) })}</li>
          ))}
          {usage.connections.map((connection) => (
            <li key={connection.id}>{interpolate(copy.connection, { name: connection.name })}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button tone="ghost" onClick={onClose}>
            {copy.close}
          </Button>
          <Link className="button button--primary" to="/automations">
            {copy.openAutomations}
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MailboxDeleteConfirmDialog({
  address,
  pending,
  onConfirm,
  onClose,
}: {
  address: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}): ReactElement {
  const copy = useMessages('mailboxes').delete;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="mailbox-delete" data-testid="mailbox-delete-confirm">
        <DialogTitle>{interpolate(copy.confirmTitle, { address })}</DialogTitle>
        <DialogDescription>{copy.confirmDescription}</DialogDescription>
        <DialogFooter>
          <Button tone="ghost" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button tone="danger" onClick={onConfirm} disabled={pending}>
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
