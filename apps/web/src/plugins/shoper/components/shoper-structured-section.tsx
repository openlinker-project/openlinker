/**
 * Shoper Structured Section
 *
 * Plugin-owned structured-config inputs rendered inside `EditConnectionForm`
 * for Shoper connections, as two folds:
 *
 * - The OL callback URL the webhook install flow (#3644) registers with the
 *   shop (the host-level `openlinkerCallbackBaseUrl` field). It is pre-filled
 *   and saved with the form (#4451), so it is an advanced setting: collapsed
 *   unless it needs attention, with the host and its save state in the header.
 * - The order defaults (#3702), in `ShoperOrderDefaultsSection`.
 *
 * @module plugins/shoper/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { Alert } from '../../../shared/ui/alert';
import { CopyButton } from '../../../shared/ui/copy-button';
import { Fold } from '../../../shared/ui/fold';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { interpolate } from '../../../shared/i18n';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import type { Connection } from '../../../features/connections';
import { publicApiBaseUrl } from '../../../shared/config/public-api-base-url';
import { useShoperMessages } from '../messages';
import { SHOPER_CALLBACK_FOCUS_STATE } from '../callback-focus';
import { ShoperOrderDefaultsSection } from './shoper-order-defaults-section';


type CallbackNote = 'empty' | 'app' | 'saved' | 'seeded' | 'unsaved';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function readStoredCallback(config: Record<string, unknown>): string {
  const value = config.openlinkerCallbackBaseUrl;
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

export function ShoperStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const copy = useShoperMessages().shoperStructuredSection;
  const webhookCapabilityEnabled =
    connection.enabledCapabilities.includes('OrderSource') ||
    connection.enabledCapabilities.includes('ProductMaster');

  return (
    <>
      <CallbackUrlFold
        connection={connection}
        form={form}
        configIsParseable={configIsParseable}
        syncStructuredToJson={syncStructuredToJson}
      />
      {webhookCapabilityEnabled ? null : (
        <Alert tone="warning" title={copy.noWebhookCapability.title}>
          {copy.noWebhookCapability.body}
        </Alert>
      )}
      <ShoperOrderDefaultsSection
        connection={connection}
        form={form}
        configIsParseable={configIsParseable}
        syncStructuredToJson={syncStructuredToJson}
      />
    </>
  );
}

/** Beside the section heading: whether Shoper was told where to send events. */
export function ShoperWebhooksBadge({ connection }: { connection: Connection }): ReactElement {
  const copy = useShoperMessages().shoperStructuredSection.webhooksBadge;
  const on = connection.config.webhooksConfigured === true;
  return (
    <StatusBadge tone={on ? 'success' : 'neutral'} compact>
      {on ? copy.on : copy.off}
    </StatusBadge>
  );
}

function CallbackUrlFold({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const copy = useShoperMessages().shoperStructuredSection.callbackUrl;
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const value = form.watch('openlinkerCallbackBaseUrl') ?? '';
  const trimmed = value.trim().replace(/\/+$/, '');
  const stored = readStoredCallback(connection.config);
  const appOrigin = typeof window === 'undefined' ? '' : window.location.origin;
  const fieldError = form.formState.errors.openlinkerCallbackBaseUrl?.message;

  let note: CallbackNote;
  if (trimmed === '') note = 'empty';
  else if (appOrigin !== '' && trimmed === appOrigin && appOrigin !== publicApiBaseUrl()) note = 'app';
  else if (trimmed === stored) note = 'saved';
  else if (stored === '') note = 'seeded';
  else note = 'unsaved';

  const attention = note === 'empty' || note === 'app' || Boolean(fieldError);
  const focusRequested =
    (location.state as { focusField?: string } | null)?.focusField ===
    SHOPER_CALLBACK_FOCUS_STATE.focusField;
  const [open, setOpen] = useState(attention || focusRequested);
  useEffect(() => {
    if (attention) setOpen(true);
  }, [attention]);
  useEffect(() => {
    if (!focusRequested) return;
    // Wait for the fold to open before moving the caret into it.
    const id = window.setTimeout(() => {
      wrapRef.current?.scrollIntoView({ block: 'center' });
      inputRef.current?.focus({ preventScroll: true });
    }, 320);
    return () => window.clearTimeout(id);
  }, [focusRequested]);

  const endpoint = `${trimmed}/webhooks/shoper/${connection.id}`;
  const noteText: Record<CallbackNote, string> = {
    empty: copy.notes.empty,
    app: interpolate(copy.notes.app, { api: publicApiBaseUrl() }),
    saved: copy.notes.saved,
    seeded: copy.notes.seeded,
    unsaved: copy.notes.unsaved,
  };
  const summary = attention ? (
    <StatusBadge tone="warning" compact>
      {copy.needsAttention}
    </StatusBadge>
  ) : (
    <span className="shoper-callback__summary">
      <code>{hostOf(trimmed)}</code>
      {note === 'seeded' || note === 'unsaved' ? <span>{copy.unsaved}</span> : null}
    </span>
  );

  return (
    <div ref={wrapRef}>
      <Fold
        title={copy.label}
        description={copy.foldDescription}
        summary={summary}
        open={open}
        onOpenChange={setOpen}
        attention={attention}
      >
        <FormField
          label={copy.fieldLabel}
          name="openlinkerCallbackBaseUrl"
          error={fieldError}
          description={copy.description}
        >
          <Input
            ref={inputRef}
            value={value}
            onChange={(event) =>
              syncStructuredToJson('openlinkerCallbackBaseUrl', event.target.value)
            }
            placeholder="https://api.openlinker.example"
            inputMode="url"
            spellCheck={false}
            disabled={!configIsParseable}
            invalid={Boolean(fieldError) || note === 'app' || note === 'empty'}
          />
        </FormField>
        <p className={`shoper-callback__note shoper-callback__note--${note}`} aria-live="polite">
          {noteText[note]}
        </p>
        <div className="shoper-callback__endpoint">
          <span className="shoper-callback__endpoint-label">{copy.endpoint}</span>
          {trimmed === '' ? (
            <span className="muted-text">{copy.endpointNone}</span>
          ) : (
            <CopyButton
              value={endpoint}
              display={`POST ${endpoint}`}
              ariaLabel={copy.copyEndpoint}
              labelAlways={false}
            />
          )}
        </div>
      </Fold>
    </div>
  );
}
