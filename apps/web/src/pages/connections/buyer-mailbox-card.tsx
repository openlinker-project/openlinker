/**
 * Connection page: "Buyer emails" card (#4472)
 *
 * The connection's default buyer mailbox and its other addresses ("Shipping",
 * "Accounting", or the operator's own name). Automation rules send buyer
 * emails from the default unless they pick one of the others for this
 * connection; with no default, only a rule that picked a mailbox itself sends. Changing it happens
 * right here, in a side panel that also lists what each rule does for this
 * connection. It composes two features (mailboxes, automation), so it lives on
 * the page rather than in either.
 *
 * Mailboxes are an admin-only read, so the card is shown to admins only.
 *
 * @module apps/web/src/pages/connections
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button, DescribedSelect, FormField, SidePanel, StatusBadge } from '@openlinker/ui';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useIsAdmin } from '../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../shared/i18n';
import { useToast } from '../../shared/ui/toast-provider';
import type { Connection } from '../../features/connections';
import { readBuyerEmailSenders, useAllAutomationRulesQuery, useRuleDisplayName } from '../../features/automation';
import {
  ConnectionAddressesEditor,
  NO_MAILBOX,
  addressLabelText,
  readConnectionAddresses,
  readConnectionMailboxId,
  useMailboxesQuery,
  useSetConnectionMailboxMutation,
  type ConnectionAddress,
} from '../../features/mailboxes';

const NO_DEFAULT = '';

export function BuyerMailboxCard({ connection }: { connection: Connection }): ReactElement | null {
  const copy = useMessages('mailboxes').card;
  const isAdmin = useIsAdmin();
  const { showToast } = useToast();
  const ruleName = useRuleDisplayName();
  const mailboxesQuery = useMailboxesQuery();
  const rulesQuery = useAllAutomationRulesQuery({ enabled: Boolean(mailboxesQuery.data) });
  const save = useSetConnectionMailboxMutation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(NO_DEFAULT);
  const [draftAddresses, setDraftAddresses] = useState<ConnectionAddress[]>([]);

  if (!mailboxesQuery.data) return null;
  const mailboxes = mailboxesQuery.data.mailboxes;
  const byId = new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox]));
  const savedId = readConnectionMailboxId(connection.config);
  // A default pointing at a deleted mailbox sends nothing, so it reads as none.
  const current = savedId === null ? undefined : byId.get(savedId);
  const extra = readConnectionAddresses(connection.config).flatMap((address) => {
    const mailbox = byId.get(address.mailboxId);
    return mailbox ? [{ ...address, fromAddress: mailbox.fromAddress }] : [];
  });
  const missingLabel = draftAddresses.some((address) => address.label.trim() === '');
  const rules = (rulesQuery.data?.items ?? []).flatMap((rule) => {
    const senders = readBuyerEmailSenders(rule);
    return senders === null ? [] : [{ id: rule.id, name: ruleName(rule.name), pick: senders[connection.id] }];
  });

  function describeRule(pick: string | undefined): string {
    if (pick === NO_MAILBOX) return copy.ruleOff;
    const picked = pick === undefined ? undefined : byId.get(pick);
    if (picked) return interpolate(copy.ruleFrom, { address: picked.fromAddress });
    return draft !== NO_DEFAULT ? copy.ruleDefault : copy.ruleNothing;
  }

  function onSave(): void {
    save.mutate(
      {
        connectionId: connection.id,
        mailboxId: draft === NO_DEFAULT ? null : draft,
        addresses: draftAddresses,
      },
      {
        onSuccess: () => {
          setOpen(false);
          showToast({ tone: 'success', description: copy.saved });
        },
        onError: (error) =>
          showToast({ tone: 'error', description: interpolate(copy.saveError, { reason: describeApiError(error, 'mailboxes') }) }),
      },
    );
  }

  return (
    <section className="connection-card" aria-labelledby="buyer-mailbox-title" data-testid="buyer-mailbox-card">
      <header className="connection-card__head">
        <h3 id="buyer-mailbox-title">{copy.title}</h3>
      </header>
      <div className="buyer-mailbox-card">
        <span className="buyer-mailbox-card__label">{copy.defaultLabel}</span>
        {current ? (
          <>
            <b>{current.fromAddress}</b>
            <small>{current.fromName}</small>
          </>
        ) : (
          <StatusBadge tone="warning">{copy.none}</StatusBadge>
        )}
        <small>{current ? copy.withDefault : interpolate(copy.withoutDefault, { name: connection.name })}</small>
        {extra.length > 0 ? (
          <ul className="buyer-mailbox-card__addresses" data-testid="buyer-mailbox-addresses">
            {extra.map((address) => (
              <li key={address.mailboxId}>
                <span>{addressLabelText(address.label, copy.labels)}</span>
                <b>{address.fromAddress}</b>
              </li>
            ))}
          </ul>
        ) : null}
        <Link to="/automations" className="buyer-mailbox-card__link">
          {copy.seeRules}
        </Link>
      </div>
      {/* Changing the default writes the connection, which only an admin may. */}
      {isAdmin ? (
        <button
          type="button"
          className="connection-card__action"
          onClick={() => {
            setDraft(current?.id ?? NO_DEFAULT);
            setDraftAddresses(readConnectionAddresses(connection.config));
            setOpen(true);
          }}
        >
          {current || extra.length > 0 ? copy.change : copy.set}
        </button>
      ) : null}
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        title={connection.name}
        description={copy.panelDescription}
        width={460}
        footer={
          <>
            <Button tone="ghost" onClick={() => setOpen(false)}>
              {copy.cancel}
            </Button>
            <Button onClick={onSave} disabled={save.isPending || missingLabel}>
              {copy.save}
            </Button>
          </>
        }
      >
        <div className="mailbox-panel">
          <FormField label={copy.defaultLabel} name="buyerMailbox" description={copy.fieldHint}>
            <DescribedSelect
              aria-label={copy.defaultLabel}
              width={400}
              value={draft}
              onChange={(next) => {
                setDraft(next);
                // A mailbox becoming the default leaves the extra list.
                setDraftAddresses((list) => list.filter((address) => address.mailboxId !== next));
              }}
              options={[
                { value: NO_DEFAULT, title: copy.noDefaultTitle, description: copy.noDefaultDescription },
                ...mailboxes.map((mailbox) => ({ value: mailbox.id, title: mailbox.fromAddress, description: mailbox.fromName })),
              ]}
            />
          </FormField>
          <ConnectionAddressesEditor
            addresses={draftAddresses}
            onChange={setDraftAddresses}
            mailboxes={mailboxes}
            defaultMailboxId={draft === NO_DEFAULT ? null : draft}
          />
          {missingLabel ? <small className="email-editor__warn-text">{copy.labelMissing}</small> : null}
          {rules.length > 0 ? (
            <ul className="buyer-mailbox-rules">
              {rules.map((rule) => (
                <li key={rule.id}>
                  <span>{rule.name}</span>
                  <small>{describeRule(rule.pick)}</small>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mailboxes-fine">
            {copy.missing} <Link to="/settings/mailboxes">{copy.addLink}</Link>.
          </p>
        </div>
      </SidePanel>
    </section>
  );
}
