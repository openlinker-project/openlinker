/**
 * Automation Email Content Dialog (#4472)
 *
 * The content of a rule's "Send email" step, edited in a modal over the rule
 * composer: subject, formatted message, merge fields, a preview with sample
 * values and a test send of exactly that preview. The same editing the buyer
 * email editor offers, so a rule's own email is written the same way.
 *
 * The preview's From is the address the email really leaves from: for a buyer
 * email, the sender the step picks for the chosen channel (else that channel's
 * default mailbox); for a fixed address, the mailbox chosen for account emails.
 * The test send carries the step's senders as they are on screen, saved or not.
 *
 * "Done" hands the content back to the composer; nothing is saved until the
 * rule is.
 *
 * @module apps/web/src/features/automation/components
 */
import { useRef, useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormField,
  Input,
  RichTextEditor,
  type RichTextEditorHandle,
  RichTextView,
  Select,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useSession } from '../../../shared/auth/use-session';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import { NO_MAILBOX, readConnectionMailboxId, useMailboxesQuery } from '../../mailboxes';
import { AUTOMATION_MERGE_FIELDS } from '../api/automation.types';
import {
  EMAIL_FORMAT,
  appendMergeField,
  emailBodyHasText,
  renderEmailPreview,
  textToEditorHtml,
} from '../lib/email-body';

const SINGLE_ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export interface AutomationEmailContent {
  subject: string;
  /** Formatted html. */
  body: string;
}

export interface AutomationEmailContentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: string;
  body: string;
  bodyFormat: 'text' | 'html';
  recipientKind: 'buyer' | 'address';
  senders: Readonly<Record<string, string>>;
  orderSources: readonly Connection[];
  onApply: (content: AutomationEmailContent) => void;
}

export function AutomationEmailContentDialog(props: AutomationEmailContentDialogProps): ReactElement {
  const copy = useMessages('automation').composer.emailContent;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="auto-mail-dialog" data-testid="automation-email-content-dialog">
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
        {/* Mounted only while open, so each opening starts from the step's current content. */}
        {props.open ? <DialogBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DialogBody({
  onOpenChange,
  subject: initialSubject,
  body: initialBody,
  bodyFormat,
  recipientKind,
  senders,
  orderSources,
  onApply,
}: AutomationEmailContentDialogProps): ReactElement {
  const copy = useMessages('automation').composer.emailContent;
  const apiClient = useApiClient();
  const { session } = useSession();
  const mailboxesQuery = useMailboxesQuery();
  const mailboxes = mailboxesQuery.data?.mailboxes ?? [];
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(bodyFormat === 'html' ? initialBody : textToEditorHtml(initialBody));
  const editorRef = useRef<RichTextEditorHandle>(null);
  const [bodyError, setBodyError] = useState(false);

  // Which address each channel sends from for this step; a channel switched off is left out.
  const sending = orderSources.flatMap((connection) => {
    const pick = senders[connection.id] ?? '';
    if (pick === NO_MAILBOX) return [];
    const id = pick === '' ? readConnectionMailboxId(connection.config) : pick;
    const mailbox = id ? mailboxes.find((m) => m.id === id) : undefined;
    return mailbox ? [{ connection, mailbox }] : [];
  });
  const [channelId, setChannelId] = useState<string | null>(null);
  const chosen = sending.find((s) => s.connection.id === channelId) ?? sending[0] ?? null;
  const accountMailbox = mailboxes.find((m) => m.id === mailboxesQuery.data?.accountMailboxId) ?? null;
  const from = recipientKind === 'buyer' ? (chosen?.mailbox ?? null) : accountMailbox;

  const [testTo, setTestTo] = useState(session.user?.email ?? '');
  const [testState, setTestState] = useState<
    { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent'; to: string; from: string } | { kind: 'failed'; message: string }
  >({ kind: 'idle' });
  const testAddressValid = SINGLE_ADDRESS.test(testTo.trim());

  const sendTest = async (): Promise<void> => {
    if (!from || !testAddressValid) return;
    const to = testTo.trim();
    setTestState({ kind: 'sending' });
    try {
      await apiClient.buyerEmails.sendTest({
        ...(recipientKind === 'buyer' && chosen ? { connectionId: chosen.connection.id } : {}),
        to,
        // The test is what the preview shows: never raw `{order.reference}` tokens.
        subject: renderEmailPreview(subject),
        body: renderEmailPreview(body),
        bodyFormat: 'html',
        ...(recipientKind === 'buyer' ? { senders: { ...senders } } : {}),
      });
      setTestState({ kind: 'sent', to, from: from.fromAddress });
    } catch (error) {
      setTestState({ kind: 'failed', message: describeApiError(error, 'buyer-emails') });
    }
  };

  const apply = (): void => {
    if (!emailBodyHasText(body)) {
      setBodyError(true);
      return;
    }
    onApply({ subject, body });
    onOpenChange(false);
  };

  return (
    <>
      <div className="auto-mail-dialog__grid">
        <div className="auto-mail-dialog__edit">
          <FormField label={copy.subject} name="emailSubject">
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} data-testid="automation-email-subject" />
          </FormField>
          <FormField label={copy.body} name="emailBody" error={bodyError ? copy.bodyRequired : undefined}>
            <RichTextEditor
              format={EMAIL_FORMAT}
              value={body}
              onChange={(next) => {
                setBody(next);
                setBodyError(false);
                setTestState({ kind: 'idle' });
              }}
              aria-label={copy.body}
              aria-invalid={bodyError}
              editorRef={editorRef}
            />
          </FormField>
          <div className="email-editor__vars">
            <span className="muted-text">{copy.insert}</span>
            {AUTOMATION_MERGE_FIELDS.map(({ token }) => (
              <button
                key={token}
                type="button"
                className="email-editor__var"
                // At the caret, with focus back in the message; appended only before the editor exists.
                onClick={() => (editorRef.current ? editorRef.current.insertText(token) : setBody(appendMergeField(body, token)))}
              >
                {token}
              </button>
            ))}
          </div>
        </div>

        <section className="auto-mail-dialog__preview" aria-label={copy.preview} data-testid="automation-email-preview">
          {recipientKind === 'buyer' && sending.length > 1 ? (
            <FormField label={copy.previewFor} name="previewChannel">
              <Select value={chosen?.connection.id ?? ''} onChange={(event) => setChannelId(event.target.value)}>
                {sending.map((s) => (
                  <option key={s.connection.id} value={s.connection.id}>
                    {s.connection.name}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          <dl className="email-editor__envelope">
            <dt>{copy.from}</dt>
            <dd data-testid="automation-email-preview-from">
              {from ? (from.fromName.trim() ? `${from.fromName} <${from.fromAddress}>` : from.fromAddress) : copy.noSender}
            </dd>
            <dt>{copy.to}</dt>
            <dd>{recipientKind === 'buyer' ? copy.sampleBuyer : copy.fixedAddress}</dd>
            <dt>{copy.subject}</dt>
            <dd>
              <strong>{renderEmailPreview(subject)}</strong>
            </dd>
          </dl>
          <RichTextView className="email-editor__mail" html={renderEmailPreview(body)} />
          <div className="email-editor__test">
            <Input
              type="email"
              aria-label={copy.testTo}
              value={testTo}
              invalid={testTo.trim() !== '' && !testAddressValid}
              onChange={(event) => {
                setTestTo(event.target.value);
                setTestState({ kind: 'idle' });
              }}
              data-testid="automation-email-test-to"
            />
            <Button
              type="button"
              tone="secondary"
              disabled={!from || !testAddressValid || !emailBodyHasText(body) || testState.kind === 'sending'}
              onClick={() => void sendTest()}
              data-testid="automation-email-test-send"
            >
              {copy.testSend}
            </Button>
          </div>
          <div className="email-editor__test-slot">
            {testState.kind === 'sent' ? (
              <Alert tone="success" title={interpolate(copy.testSentTitle, { to: testState.to })} data-testid="automation-email-test-sent">
                {interpolate(copy.testSentBody, { from: testState.from })}
              </Alert>
            ) : testState.kind === 'failed' ? (
              <Alert tone="error">{testState.message}</Alert>
            ) : (
              <p className="email-editor__fine">{from ? copy.testHint : copy.noSenderHint}</p>
            )}
          </div>
        </section>
      </div>
      <DialogFooter>
        <Button type="button" tone="ghost" onClick={() => onOpenChange(false)}>
          {copy.cancel}
        </Button>
        <Button type="button" onClick={apply} data-testid="automation-email-content-apply">
          {copy.apply}
        </Button>
      </DialogFooter>
    </>
  );
}
