/**
 * One step of the composer (#4403)
 *
 * Numbered; the select lists the trigger's legal actions with the not-working
 * ones suffixed; a step that cannot run says why in an error note (our own
 * sentence, the server's reason only as fallback). Each action shows exactly
 * the config it needs.
 *
 * @module apps/web/src/features/automation/components
 */
import { useState, type ReactElement } from 'react';
import type { UseFormRegister } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { Button } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import type { AutomationVocabulary } from '../api/automation.types';
import { describeActionReason, isActionWorking } from '../lib/action-availability';
import { emailBodySnippet } from '../lib/email-body';
import type { EmailChannel } from '../lib/email-channels';
import { readConnectionAddresses, readConnectionMailboxId, useMailboxesQuery } from '../../mailboxes';
import type {
  AutomationActionDraft,
  AutomationComposerValues,
} from '../lib/automation-composer.schema';
import { AutoIcon } from './automation-icons';
import { AutomationEmailContentDialog, type AutomationEmailContent } from './automation-email-content-dialog';
import { AutomationMoneyWarning } from './automation-money-warning';
import { AutomationNote } from './automation-note';
import { AutomationEmailChannels } from './automation-email-channels';

const LABEL_CLASH_TRIGGERS: readonly string[] = [
  'order.packed',
  'order.hold.released',
  'order.dispatch_deadline_near',
  'order.paid',
];

interface AutomationActionRowProps {
  index: number;
  draft: AutomationActionDraft;
  trigger: string;
  /** Actions legal for the selected trigger, from the API. */
  legalActions: readonly string[];
  vocabulary: Pick<AutomationVocabulary, 'actions'>;
  holdReasons: readonly string[];
  carriers: readonly Connection[];
  /** Connections orders come from: a buyer email picks its sender per connection. */
  orderSources: readonly Connection[];
  /** The rule acts on picked channels only (#4472), so an empty list means none is picked yet. */
  channelsScoped?: boolean;
  autoDispatchOn: boolean;
  errors: Partial<Record<keyof AutomationActionDraft, string>>;
  register: UseFormRegister<AutomationComposerValues>;
  /** #4472: the email's subject and formatted body, from the content dialog. */
  onEmailContentChange: (content: AutomationEmailContent) => void;
  onSendersChange: (next: Record<string, string>) => void;
  onRemove: () => void;
  canRemove: boolean;
}

export function AutomationActionRow({
  index,
  draft,
  trigger,
  legalActions,
  vocabulary,
  holdReasons,
  carriers,
  orderSources,
  channelsScoped = false,
  autoDispatchOn,
  errors,
  register,
  onEmailContentChange,
  onSendersChange,
  onRemove,
  canRemove,
}: AutomationActionRowProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.composer;
  const works = isActionWorking(vocabulary, draft.action);
  const [contentOpen, setContentOpen] = useState(false);
  const mailboxes = useMailboxesQuery().data?.mailboxes ?? [];
  // A rule's own email may go out on every channel that takes orders; marketplaces are not excluded.
  const channels: EmailChannel[] = orderSources.map((connection) => ({
    id: connection.id,
    name: connection.name,
    marketplace: false,
    defaultMailboxId: readConnectionMailboxId(connection.config),
    addresses: readConnectionAddresses(connection.config),
  }));
  // A seeded buyer email keeps its content and channels on its own editor page.
  const seededEmail = draft.action === 'send-email' && draft.buyerEmailTemplate !== '';
  const reason = describeActionReason(vocabulary, draft.action);
  const money = vocabulary.actions.find((entry) => entry.action === draft.action)?.irreversible === true;
  const error =
    errors.action ?? errors.carrierId ?? errors.address ?? errors.body ?? errors.holdReason ?? errors.note;
  const reasonOptions = holdReasons.map((code) => (
    <option key={code} value={code}>
      {(messages.holdReasons as Record<string, string>)[code] ?? code}
    </option>
  ));

  return (
    <div className="auto-step">
      <span className="auto-step__n">{index + 1}</span>
      <div className="auto-step__body">
        <div className="auto-step__row">
          <select className="auto-select" aria-label={`${copy.thenLabel} ${index + 1}`} {...register(`actions.${index}.action`)}>
            {legalActions.map((action) => (
              <option key={action} value={action}>
                {(messages.actions as Record<string, string>)[action] ?? action}
                {isActionWorking(vocabulary, action) ? '' : copy.notWorkingSuffix}
              </option>
            ))}
          </select>
          {money ? <AutomationMoneyWarning action={draft.action} /> : null}
          {canRemove ? (
            <Button tone="ghost" className="auto-icon-btn" onClick={onRemove} aria-label={copy.removeStep}>
              <AutoIcon.X size={15} />
            </Button>
          ) : null}
        </div>
        {works ? null : (
          <AutomationNote tone="err" icon={<AutoIcon.Info size={14} />}>
            {reason}
          </AutomationNote>
        )}

        {draft.action === 'dispatch-shipment' ? (
          <>
            <p className="auto-fine">{copy.dispatchNote}</p>
            <div className="auto-step__row">
              <select
                className="auto-select"
                aria-label={copy.chooseCarrier}
                {...register(`actions.${index}.carrierId`)}
              >
                <option value="">{copy.chooseCarrier}</option>
                {carriers.map((carrier) => (
                  <option key={carrier.id} value={carrier.id}>
                    {carrier.name}
                  </option>
                ))}
              </select>
              <label className="auto-chk">
                <input type="checkbox" {...register(`actions.${index}.cashOnDelivery`)} />
                {copy.cod}
              </label>
            </div>
            {autoDispatchOn && LABEL_CLASH_TRIGGERS.includes(trigger) ? (
              <AutomationNote tone="warn" icon={<AutoIcon.Alert size={14} />}>
                {messages.ruleCard.labelClash}{' '}
                <Link className="auto-inline-link" to="/settings/packing">
                  {messages.ruleCard.labelClashLink}
                </Link>
              </AutomationNote>
            ) : null}
          </>
        ) : null}

        {draft.action === 'issue-sales-document' ? <p className="auto-fine">{copy.issueNote}</p> : null}
        {draft.action === 'relay-status-to-source' ? <p className="auto-fine">{copy.relayNote}</p> : null}

        {draft.action === 'send-email' ? (
          <div className="auto-mail">
            <div className="auto-step__row">
              <select
                className="auto-select"
                aria-label={copy.toBuyer}
                {...register(`actions.${index}.recipientKind`)}
              >
                <option value="buyer">{copy.toBuyer}</option>
                <option value="address">{copy.toFixed}</option>
              </select>
              {draft.recipientKind === 'address' ? (
                <input
                  className="auto-in"
                  type="email"
                  placeholder="kontakt@sklep.pl"
                  aria-label={copy.emailAria}
                  {...register(`actions.${index}.address`)}
                />
              ) : null}
            </div>
            {draft.recipientKind === 'buyer' && !seededEmail ? (
              <AutomationEmailChannels
                channels={channels}
                marketplaceCount={0}
                mailboxes={mailboxes}
                senders={draft.senders}
                onSendersChange={onSendersChange}
                allowOff={false}
                emptyText={channelsScoped ? copy.channels.noneInScope : undefined}
              />
            ) : null}
            <div className="auto-mail__summary" data-testid="automation-email-summary">
              <div className="auto-mail__summary-text">
                <strong>{draft.subject.trim() !== '' ? draft.subject : copy.emailContent.noSubject}</strong>
                <span className="muted-text">{emailBodySnippet(draft.body) || copy.emailContent.noBody}</span>
              </div>
              {seededEmail ? (
                <Link
                  className="button button--secondary button--sm"
                  to={`/automations/emails/${encodeURIComponent(draft.buyerEmailTemplate)}`}
                  data-testid="automation-step-edit-email"
                >
                  {copy.emailContent.editEmail}
                </Link>
              ) : (
                <Button
                  tone="secondary"
                  className="button--sm"
                  onClick={() => setContentOpen(true)}
                  data-testid="automation-step-edit-content"
                >
                  {copy.emailContent.edit}
                </Button>
              )}
            </div>
            {seededEmail ? <p className="auto-fine">{copy.emailContent.seededNote}</p> : null}
            {!seededEmail ? (
              <AutomationEmailContentDialog
                open={contentOpen}
                onOpenChange={setContentOpen}
                subject={draft.subject}
                body={draft.body}
                bodyFormat={draft.bodyFormat}
                recipientKind={draft.recipientKind}
                senders={draft.senders}
                orderSources={orderSources}
                onApply={onEmailContentChange}
              />
            ) : null}
          </div>
        ) : null}

        {draft.action === 'place-hold' ? (
          <div className="auto-step__row">
            <select
              className="auto-select"
              aria-label={copy.holdReasonPlaceholder}
              {...register(`actions.${index}.holdReason`)}
            >
              <option value="">{copy.holdReasonPlaceholder}</option>
              {reasonOptions}
            </select>
            <input
              className="auto-in"
              placeholder={copy.notePlaceholder}
              aria-label={copy.notePlaceholder}
              {...register(`actions.${index}.note`)}
            />
          </div>
        ) : null}

        {draft.action === 'release-hold' ? (
          <div className="auto-step__row">
            <select
              className="auto-select"
              aria-label={copy.releaseAny}
              {...register(`actions.${index}.holdReason`)}
            >
              <option value="">{copy.releaseAny}</option>
              {reasonOptions}
            </select>
            <input
              className="auto-in"
              placeholder={copy.releaseNote}
              aria-label={copy.releaseNote}
              {...register(`actions.${index}.note`)}
            />
          </div>
        ) : null}

        {error ? (
          <small className="auto-err" role="alert">
            {error}
          </small>
        ) : null}
      </div>
    </div>
  );
}
