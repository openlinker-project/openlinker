/**
 * Add / edit mailbox panel (#4472)
 *
 * Adding starts from the provider, so the server and port fill themselves in;
 * "Other server" shows host, port and login. Gmail and Microsoft ask for an
 * app password and say a normal password will not work. Saving always sends a
 * test to the signed-in operator; a failed test keeps the mailbox and says
 * why, and a second save updates the mailbox the first one created.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { Alert, Button, Callout, FormField, Input, SidePanel } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useSession } from '../../../shared/auth/use-session';
import { interpolate, useActiveLocale, useMessages } from '../../../shared/i18n';
import type { MailboxTestResult, MailboxView } from '../api/mailboxes.types';
import { useSaveMailboxMutation } from '../hooks/use-save-mailbox-mutation';
import { buildMailboxFormSchema, toMailboxFormValues, toMailboxInput, type MailboxFormValues } from '../lib/mailbox-form';
import { MAILBOX_PROVIDER_VALUES, presetOf, readLoginRefusalCode, type MailboxProvider } from '../lib/mailbox-provider';

const BRAND: Partial<Record<MailboxProvider, string>> = { gmail: 'Gmail', microsoft: 'Microsoft' };

interface MailboxPanelProps {
  /** The mailbox being edited; null adds a new one. */
  mailbox: MailboxView | null;
  onClose: () => void;
}

export function MailboxPanel({ mailbox, onClose }: MailboxPanelProps): ReactElement {
  const messages = useMessages('mailboxes');
  const copy = messages.panel;
  const locale = useActiveLocale();
  const { session } = useSession();
  const me = session.status === 'authenticated' ? (session.user?.email ?? '') : '';
  const save = useSaveMailboxMutation();
  const [savedId, setSavedId] = useState<string | null>(mailbox?.id ?? null);
  const [result, setResult] = useState<MailboxTestResult | null>(null);

  const passwordRequired = savedId === null || (mailbox !== null && !mailbox.passwordConfigured && result === null);
  const schema = useMemo(
    () => buildMailboxFormSchema(copy, { passwordRequired }),
    [copy, passwordRequired, locale],
  );
  const form = useForm<MailboxFormValues>({
    defaultValues: toMailboxFormValues(mailbox),
    resolver: zodResolver(schema),
  });
  const provider = useWatch({ control: form.control, name: 'provider' });
  const preset = presetOf(provider);
  const vendor = provider === 'gmail' || provider === 'microsoft' ? copy.vendors[provider] : '';
  const { errors } = form.formState;

  const failed = result?.status === 'failed' ? result : null;
  const loginCode = failed ? readLoginRefusalCode(failed.message) : null;
  const wrongAppPassword = loginCode !== null && preset?.appPassword === true;

  const onSave = form.handleSubmit((values) => {
    const input = toMailboxInput(values);
    save.mutate(
      savedId === null
        ? { id: null, values: { ...input, password: input.password ?? '' } }
        : { id: savedId, values: input },
      {
        onSuccess: (test) => {
          setSavedId(test.mailbox.id);
          setResult(test);
          form.resetField('password', { defaultValue: '' });
        },
      },
    );
  });

  // The result sits at the top of the panel; after a save from the bottom of a
  // long form it would be out of view, so it is brought into view.
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: 'nearest' });
  }, [result]);

  const failedReason = !failed
    ? ''
    : loginCode !== null
      ? BRAND[provider]
        ? interpolate(copy.testFailedLogin, { vendor: BRAND[provider] ?? '', code: loginCode })
        : interpolate(messages.row.loginRefused, { code: loginCode })
      : (failed.message ?? '');

  return (
    <SidePanel
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={mailbox ? mailbox.fromAddress : copy.newTitle}
      description={copy.description}
      width={520}
      footer={
        result?.status === 'sent' ? (
          <>
            <Link className="button button--ghost" to="/automations">
              {copy.openAutomations}
            </Link>
            <Button onClick={onClose}>{copy.done}</Button>
          </>
        ) : (
          <>
            <Button tone="ghost" onClick={onClose}>
              {copy.cancel}
            </Button>
            <Button onClick={() => void onSave()} disabled={save.isPending} data-testid="mailbox-save">
              {save.isPending ? copy.saving : copy.saveAndTest}
            </Button>
          </>
        )
      }
    >
      <form
        className="mailbox-panel"
        noValidate
        onSubmit={(event) => {
          void onSave(event);
        }}
      >
        {result ? (
          <div aria-live="polite" ref={resultRef}>
            {failed ? (
              <Callout tone="err" title={copy.testFailedTitle}>
                {interpolate(copy.testFailedBody, { reason: failedReason })}
              </Callout>
            ) : (
              <Callout tone="ok" title={copy.testSentTitle}>
                {interpolate(copy.testSentBody, { to: result.to })}
              </Callout>
            )}
          </div>
        ) : null}
        {save.isError ? (
          <Alert tone="error">{interpolate(copy.saveError, { reason: describeApiError(save.error, 'mailboxes') })}</Alert>
        ) : null}

        <div className="mailbox-panel__pair">
          <FormField label={copy.fromLabel} name="fromAddress" error={errors.fromAddress?.message}>
            <Input type="email" {...form.register('fromAddress')} invalid={Boolean(errors.fromAddress)} />
          </FormField>
          <FormField
            label={copy.fromNameLabel}
            name="fromName"
            description={copy.fromNameHint}
            error={errors.fromName?.message}
          >
            <Input {...form.register('fromName')} invalid={Boolean(errors.fromName)} />
          </FormField>
        </div>

        <fieldset className="mailbox-provider">
          <legend>{copy.where}</legend>
          <div className="mailbox-provider__opts">
            {MAILBOX_PROVIDER_VALUES.map((value) => (
              <label key={value} className={`mailbox-provider__opt${provider === value ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  value={value}
                  {...form.register('provider', { onChange: () => setResult(null) })}
                />
                <span>{copy.providers[value]}</span>
              </label>
            ))}
          </div>
          {preset ? (
            <small className="mailbox-provider__srv">
              {interpolate(copy.server, { host: preset.host, port: String(preset.port) })}
            </small>
          ) : null}
        </fieldset>

        {preset ? null : (
          <div className="mailbox-panel__other">
            <div className="mailbox-panel__pair mailbox-panel__pair--port">
              <FormField label={copy.hostLabel} name="smtpHost" error={errors.smtpHost?.message}>
                <Input
                  placeholder={copy.hostPlaceholder}
                  {...form.register('smtpHost')}
                  invalid={Boolean(errors.smtpHost)}
                />
              </FormField>
              <FormField label={copy.portLabel} name="smtpPort" description={copy.portHint} error={errors.smtpPort?.message}>
                <Input inputMode="numeric" {...form.register('smtpPort')} invalid={Boolean(errors.smtpPort)} />
              </FormField>
            </div>
            <FormField label={copy.userLabel} name="smtpUser" description={copy.userHint} error={errors.smtpUser?.message}>
              <Input {...form.register('smtpUser')} invalid={Boolean(errors.smtpUser)} />
            </FormField>
          </div>
        )}

        <FormField
          label={preset?.appPassword ? copy.appPasswordLabel : copy.passwordLabel}
          name="password"
          description={
            wrongAppPassword
              ? undefined
              : [
                  preset?.appPassword ? interpolate(copy.appPasswordHint, { vendor }) : copy.passwordHint,
                  passwordRequired ? '' : ` ${copy.passwordKeep}`,
                ].join('')
          }
          error={errors.password?.message ?? (wrongAppPassword ? interpolate(copy.appPasswordError, { vendor }) : undefined)}
        >
          <Input
            type="password"
            autoComplete="new-password"
            {...form.register('password')}
            invalid={Boolean(errors.password) || wrongAppPassword}
          />
        </FormField>
        {result === null ? <p className="mailboxes-fine">{interpolate(copy.willTest, { email: me })}</p> : null}
      </form>
    </SidePanel>
  );
}
