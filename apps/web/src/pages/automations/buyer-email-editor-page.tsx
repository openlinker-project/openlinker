/**
 * Buyer Email Editor (#4472)
 *
 * One buyer email is one automation rule. Its editor lives under Automations
 * and has two tabs:
 *
 * - Content: subject, formatted message (sent as HTML with a plain-text part),
 *   merge fields, a preview for a chosen channel - its From is the address
 *   that channel really sends from - and a test send of exactly that preview.
 * - Channels: per sales channel, whether the email goes out and from which
 *   address ({@link AutomationEmailChannels}).
 *
 * The header switch is the rule's `isActive`: the only on/off this email has.
 * Saving writes the rule once (subject, body, `bodyFormat: 'html'`, senders,
 * isActive). The test send carries the senders on screen, saved or not, so it
 * leaves from the address the operator sees.
 *
 * @module apps/web/src/pages/automations
 */
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Button,
  Combobox,
  ErrorState,
  FormField,
  Input,
  LoadingState,
  RichTextEditor,
  type RichTextEditorHandle,
  RichTextView,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@openlinker/ui';
import { describeApiError } from '../../shared/api/describe-api-error';
import { AccessGate } from '../../shared/ui/access-gate';
import { useToast } from '../../shared/ui/toast-provider';
import { useSession } from '../../shared/auth/use-session';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { interpolate, useActiveLocale, useMessages } from '../../shared/i18n';
import { useDemoMode } from '../../features/system/hooks/use-demo-mode';
import { useConnectionsQuery, type Connection } from '../../features/connections';
import { readConnectionAddresses, readConnectionMailboxId, takesOrders, useMailboxesQuery } from '../../features/mailboxes';
import {
  AutomationEmailChannels,
  EMAIL_FORMAT,
  channelsFor,
  countOutcomes,
  outcomeOf,
  readChannelScope,
  scopeAsOff,
  splitOff,
  textToEditorHtml,
  type AutomationRule,
  type EmailChannel,
  type EmailSender,
} from '../../features/automation';
import { AutoIcon } from '../../features/automation/components/automation-icons';
import {
  BUYER_EMAIL_MERGE_FIELDS,
  MARKETPLACE_BUYER_EMAIL_TEMPLATES,
  buildBuyerEmailEditorSchema,
  buildBuyerEmailTestFormSchema,
  channelKindOf,
  isBuyerEmailTemplate,
  isBuyerEmailTestRateLimitedError,
  readRuleEmail,
  renderPreview,
  useBuyerEmailRules,
  useSaveBuyerEmailTemplateMutation,
  useSendBuyerEmailTestMutation,
  type BuyerEmailEditorFormValues,
  type BuyerEmailTemplate,
  type BuyerEmailTestFormValues,
} from '../../features/buyer-emails';

type Tab = 'content' | 'channels';

function toChannel(connection: Connection): EmailChannel {
  return {
    id: connection.id,
    name: connection.name,
    marketplace: channelKindOf(connection.enabledCapabilities) === 'marketplace',
    defaultMailboxId: readConnectionMailboxId(connection.config),
    addresses: readConnectionAddresses(connection.config),
  };
}

function EditorForm({
  template,
  rule,
  channels,
  marketplaceCount,
  mailboxes,
  canWrite,
}: {
  template: BuyerEmailTemplate;
  rule: AutomationRule;
  channels: EmailChannel[];
  marketplaceCount: number;
  mailboxes: EmailSender[];
  canWrite: boolean;
}): ReactElement {
  const COPY = useMessages('buyer-emails').editor;
  const locale = useActiveLocale();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { session } = useSession();
  const save = useSaveBuyerEmailTemplateMutation();
  const sendTest = useSendBuyerEmailTestMutation();
  const [tab, setTab] = useState<Tab>('content');

  const stored = readRuleEmail(rule);
  const channelIds = channels.map((c) => c.id);
  const schema = useMemo(() => buildBuyerEmailEditorSchema(), [locale]);
  const testSchema = useMemo(() => buildBuyerEmailTestFormSchema(), [locale]);
  const editorRef = useRef<RichTextEditorHandle>(null);
  const form = useForm<BuyerEmailEditorFormValues>({
    defaultValues: {
      isActive: rule.isActive,
      subject: stored.subject,
      body: stored.bodyFormat === 'html' ? stored.body : textToEditorHtml(stored.body),
      // The table's "Sends" switch is the rule's channel list; off reads as `'none'` there.
      senders: scopeAsOff(stored.senders, readChannelScope(rule.conditions), channelIds),
    },
    resolver: zodResolver(schema),
    mode: 'onChange',
  });
  const testForm = useForm<BuyerEmailTestFormValues>({
    defaultValues: { to: session.user?.email ?? '' },
    resolver: zodResolver(testSchema),
    mode: 'onChange',
  });

  const subject = useWatch({ control: form.control, name: 'subject' });
  const body = useWatch({ control: form.control, name: 'body' });
  const senders = useWatch({ control: form.control, name: 'senders' });
  const { errors } = form.formState;

  const counts = countOutcomes(channels, senders, mailboxes);
  const sending = channels.filter((c) => outcomeOf(c, senders[c.id], mailboxes).kind === 'sends');
  const [previewPick, setPreviewPick] = useState<string | null>(null);
  const previewChannel = sending.find((c) => c.id === previewPick) ?? sending[0] ?? null;
  const previewOutcome = previewChannel ? outcomeOf(previewChannel, senders[previewChannel.id], mailboxes) : null;
  const from = previewOutcome?.kind === 'sends' ? previewOutcome.mailbox : null;
  const [sentTo, setSentTo] = useState<{ to: string; from: string } | null>(null);

  const insertVariable = (field: string): void => {
    const token = `{${field}}`;
    // At the caret, with focus back in the message (#4472); appended only before the editor exists.
    if (editorRef.current) {
      editorRef.current.insertText(token);
      return;
    }
    const current = form.getValues('body');
    const next = /<\/p>$/.test(current) ? current.replace(/<\/p>$/, ` ${token}</p>`) : `${current}<p>${token}</p>`;
    form.setValue('body', next, { shouldDirty: true, shouldValidate: true });
  };

  const onSave = form.handleSubmit((values) => {
    const split = splitOff(values.senders, channelIds);
    if (split.scope !== null && split.scope.length === 0) {
      showToast({ description: COPY.channels.noneOn, tone: 'error' });
      return;
    }
    save.mutate(
      {
        rule,
        isActive: values.isActive,
        content: {
          subject: values.subject,
          body: values.body,
          bodyFormat: 'html',
          senders: split.senders,
          scope: split.scope,
        },
      },
      {
        onSuccess: () => {
          form.reset(values);
          showToast({ description: COPY.saved, tone: 'success' });
        },
        // eslint-disable-next-line no-restricted-syntax -- BuyerEmailSaveError, built from translated copy by the save hook
        onError: (error) => showToast({ description: error.message, tone: 'error' }),
      },
    );
  });

  const onSendTest = testForm.handleSubmit(({ to }) => {
    if (!previewChannel || !from) return;
    const address = to.trim();
    setSentTo(null);
    sendTest.mutate(
      {
        connectionId: previewChannel.id,
        templateKey: template,
        to: address,
        // The test is what the preview shows: never raw `{order.reference}` tokens.
        subject: renderPreview(subject),
        body: renderPreview(body),
        bodyFormat: 'html',
        senders,
      },
      {
        onSuccess: () => setSentTo({ to: address, from: from.fromAddress }),
        onError: (error) =>
          showToast({
            description: isBuyerEmailTestRateLimitedError(error)
              ? COPY.testRateLimited
              : interpolate(COPY.testFailed, { reason: describeApiError(error, 'buyer-emails') }),
            tone: 'error',
          }),
      },
    );
  });

  const readOnly = !canWrite;

  return (
    <form
      className="email-editor"
      data-testid="buyer-email-editor"
      onSubmit={(event) => void onSave(event)}
      noValidate
    >
      <Link className="email-editor__back" to="/automations">
        <AutoIcon.Back size={14} aria-hidden /> {COPY.back}
      </Link>
      <header className="email-editor__head">
        <div>
          <h1>{COPY.titles[template]}</h1>
          <p className="muted-text">{COPY.whens[template]}</p>
        </div>
        <div className="email-editor__actions">
          <Controller
            control={form.control}
            name="isActive"
            render={({ field }) => (
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={readOnly}
                label={field.value ? COPY.on : COPY.off}
                data-testid="buyer-email-active"
              />
            )}
          />
          <Button type="button" tone="ghost" onClick={() => void navigate('/automations')}>
            {COPY.cancel}
          </Button>
          <Button type="submit" disabled={readOnly || save.isPending} data-testid="buyer-email-save">
            {COPY.save}
          </Button>
        </div>
      </header>

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList aria-label={COPY.tabsLabel}>
          <TabsTrigger value="content" data-testid="buyer-email-tab-content">
            {COPY.tabContent}
          </TabsTrigger>
          <TabsTrigger value="channels" data-testid="buyer-email-tab-channels">
            {COPY.tabChannels}{' '}
            <span className="email-editor__tabmeta">
              {interpolate(COPY.tabMeta, { sends: counts.sends, total: channels.length })}
            </span>
            {counts['no-address'] > 0 ? (
              <span className="email-editor__tabwarn">
                {interpolate(COPY.tabNoAddress, { n: counts['no-address'] })}
              </span>
            ) : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="content">
          <div className="email-editor__grid">
            <section className="email-editor__card">
              <FormField label={COPY.subjectLabel} name="subject" error={errors.subject?.message}>
                <Input
                  {...form.register('subject')}
                  disabled={readOnly}
                  invalid={Boolean(errors.subject)}
                  data-testid="buyer-email-subject"
                />
              </FormField>
              <FormField label={COPY.bodyLabel} name="body" error={errors.body?.message}>
                <Controller
                  control={form.control}
                  name="body"
                  render={({ field }) => (
                    <RichTextEditor
                      editorRef={editorRef}
                      format={EMAIL_FORMAT}
                      value={field.value}
                      onChange={field.onChange}
                      disabled={readOnly}
                      aria-label={COPY.bodyLabel}
                      aria-invalid={Boolean(errors.body)}
                      className="email-editor__body"
                    />
                  )}
                />
              </FormField>
              <div className="email-editor__vars" data-testid="buyer-email-variables">
                <span className="muted-text">{COPY.insert}</span>
                {BUYER_EMAIL_MERGE_FIELDS.map((field) => (
                  <button
                    key={field}
                    type="button"
                    className="email-editor__var"
                    disabled={readOnly}
                    onClick={() => insertVariable(field)}
                  >
                    {`{${field}}`}
                  </button>
                ))}
              </div>
            </section>

            <aside className="email-editor__side">
              <section className="email-editor__card email-editor__preview" aria-label={COPY.previewLabel} data-testid="buyer-email-preview">
                {previewChannel && from ? (
                  <>
                    <FormField label={COPY.previewFor} name="previewChannel">
                      <Combobox
                        ariaLabel={COPY.previewFor}
                        options={sending.map((c) => {
                          const outcome = outcomeOf(c, senders[c.id], mailboxes);
                          return { id: c.id, label: c.name, hint: outcome.kind === 'sends' ? outcome.mailbox.fromAddress : '' };
                        })}
                        value={{ kind: 'dictionary', ids: [previewChannel.id] }}
                        onChange={(next) => {
                          if (next?.kind === 'dictionary' && next.ids[0]) {
                            setPreviewPick(next.ids[0]);
                            setSentTo(null);
                          }
                        }}
                      />
                    </FormField>
                    <dl className="email-editor__envelope">
                      <dt>{COPY.envFrom}</dt>
                      <dd data-testid="buyer-email-preview-from">
                        {from.fromName.trim() ? `${from.fromName} <${from.fromAddress}>` : from.fromAddress}
                      </dd>
                      <dt>{COPY.envTo}</dt>
                      <dd>{COPY.sampleTo}</dd>
                      <dt>{COPY.envSubject}</dt>
                      <dd>
                        <strong>{renderPreview(subject)}</strong>
                      </dd>
                    </dl>
                    <RichTextView className="email-editor__mail" html={renderPreview(body)} data-testid="buyer-email-preview-body" />
                    <div className="email-editor__test">
                      <Input
                        type="email"
                        aria-label={COPY.testTo}
                        {...testForm.register('to', { onChange: () => setSentTo(null) })}
                        invalid={Boolean(testForm.formState.errors.to)}
                        data-testid="buyer-email-test-to"
                      />
                      <Button
                        type="button"
                        tone="secondary"
                        disabled={readOnly || sendTest.isPending}
                        onClick={() => void onSendTest()}
                        data-testid="buyer-email-test-send"
                      >
                        {COPY.testSend}
                      </Button>
                    </div>
                    <div className="email-editor__test-slot">
                      {testForm.formState.errors.to ? (
                        <p className="email-editor__warn-text">{testForm.formState.errors.to.message}</p>
                      ) : sentTo ? (
                        <Alert tone="success" title={interpolate(COPY.testSentTitle, { to: sentTo.to })} data-testid="buyer-email-test-sent">
                          {interpolate(COPY.testSentBody, { from: sentTo.from })}
                        </Alert>
                      ) : (
                        <p className="email-editor__fine">{COPY.testHint}</p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="muted-text">{COPY.noPreview}</p>
                )}
              </section>
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="channels">
          <Controller
            control={form.control}
            name="senders"
            render={({ field }) => (
              <AutomationEmailChannels
                channels={channels}
                marketplaceCount={marketplaceCount}
                mailboxes={mailboxes}
                senders={field.value}
                onSendersChange={(next) => {
                  field.onChange(next);
                  setSentTo(null);
                }}
                disabled={readOnly}
              />
            )}
          />
        </TabsContent>
      </Tabs>
    </form>
  );
}

function EditorBody(): ReactElement {
  const COPY = useMessages('buyer-emails').editor;
  const params = useParams<{ template: string }>();
  const template = isBuyerEmailTemplate(params.template) ? params.template : null;
  const demoMode = useDemoMode();
  const write = useWriteAccess('automations:write', demoMode);
  const rules = useBuyerEmailRules(template ?? 'shipped');
  const connectionsQuery = useConnectionsQuery();
  const mailboxesQuery = useMailboxesQuery();

  if (template === null) return <Alert tone="warning">{COPY.unknownTemplate}</Alert>;
  if (rules.isLoading || connectionsQuery.isLoading || mailboxesQuery.isLoading) {
    return <LoadingState title={COPY.loading} message={null} />;
  }
  if (rules.isError || connectionsQuery.isError || mailboxesQuery.isError) {
    return (
      <ErrorState
        title={COPY.loadErrorTitle}
        message={COPY.loadError}
        action={
          <Button
            tone="secondary"
            onClick={() => {
              rules.refetch();
              void connectionsQuery.refetch();
              void mailboxesQuery.refetch();
            }}
          >
            {COPY.retry}
          </Button>
        }
      />
    );
  }
  const rule = rules.rules[template];
  if (!rule) return <Alert tone="warning">{COPY.noRule}</Alert>;

  const all = (connectionsQuery.data ?? []).filter(takesOrders).map(toChannel);
  const { listed, marketplaceCount } = channelsFor(all, MARKETPLACE_BUYER_EMAIL_TEMPLATES.includes(template));
  const mailboxes: EmailSender[] = (mailboxesQuery.data?.mailboxes ?? []).map((m) => ({
    id: m.id,
    fromAddress: m.fromAddress,
    fromName: m.fromName,
  }));

  return (
    <EditorForm
      key={rule.id}
      template={template}
      rule={rule}
      channels={listed}
      marketplaceCount={marketplaceCount}
      mailboxes={mailboxes}
      canWrite={write.canWrite}
    />
  );
}

export function BuyerEmailEditorPage(): ReactElement {
  const copy = useMessages('automation').access;
  return (
    <AccessGate
      require="automations:read"
      fallback={
        <section className="page-section page-layout">
          <div className="auto-deny">
            <AutoIcon.Lock size={20} />
            <h1>{copy.deniedTitle}</h1>
            <p>{copy.deniedBody}</p>
          </div>
        </section>
      }
    >
      <section className="page-section page-layout">
        <EditorBody />
      </section>
    </AccessGate>
  );
}
