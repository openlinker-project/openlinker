/**
 * Shoper Credentials Panel
 *
 * Plugin-owned credentials affordance for Shoper connections (#4447): replaces
 * the stored API token in place via PUT /connections/:id/credentials with
 * `{ token }`, the shape the guided setup stores. Without it the edit page
 * showed a disabled "Stored securely" field, so a connection whose token
 * Shoper rejected (`needs_reauth`) could only be repaired in the database.
 *
 * A `Fold`, like the other Shoper settings: closed it reads "Saved", it opens
 * itself when the token was rejected or is missing, and a link carrying
 * `CREDENTIALS_FOCUS_STATE` (the re-authentication banner) opens it with the
 * caret in the field. A failed save keeps the value so a retry can resend it.
 * An env-backed token (`credentialsBacked === false`) is shown read-only.
 *
 * @module plugins/shoper/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { Connection } from '../../../features/connections';
import {
  hasMissingCredentials,
  isCredentialsFocusRequested,
  useUpdateConnectionCredentialsMutation,
} from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { Fold } from '../../../shared/ui/fold';
import {
  FormField,
  useFormFieldControl,
  type FormFieldControlProps,
} from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { useToast } from '../../../shared/ui/toast-provider';
import { useShoperMessages } from '../messages';

/**
 * The token row is an input plus a show/hide button, so `FormField` cannot clone its wiring
 * onto the input; the hook must run in a child of the field to reach it.
 */
function FieldControl({
  children,
}: {
  children: (control: FormFieldControlProps) => ReactNode;
}): ReactElement {
  return <>{children(useFormFieldControl())}</>;
}

export function ShoperCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const copy = useShoperMessages().shoperCredentialsPanel;
  const location = useLocation();
  const { showToast } = useToast();
  const rotate = useUpdateConnectionCredentialsMutation();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [token, setToken] = useState('');
  const [visible, setVisible] = useState(false);

  const missing = hasMissingCredentials(connection);
  const rejected = connection.status === 'needs_reauth';
  const attention = missing || rejected;
  const focusRequested = isCredentialsFocusRequested(location.state);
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

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.label} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  const trimmed = token.trim();
  const onlySpaces = token.length > 0 && trimmed.length === 0;
  const invalid = Boolean(rotate.error) || onlySpaces;
  const canSubmit = trimmed.length > 0 && !rotate.isPending;

  const reset = (): void => {
    setToken('');
    setVisible(false);
    rotate.reset();
  };
  const close = (): void => {
    reset();
    setOpen(false);
  };
  const save = async (): Promise<void> => {
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({ connectionId: connection.id, credentials: { token: trimmed } });
      showToast({ tone: 'success', title: copy.toast.title, description: copy.toast.description });
      reset();
      setOpen(false);
    } catch {
      // Surfaced via rotate.error. The value stays so a retry can resend it.
    }
  };

  const summary = missing ? (
    <StatusBadge tone="warning" compact>
      {copy.summary.missing}
    </StatusBadge>
  ) : rejected ? (
    <StatusBadge tone="warning" compact>
      {copy.summary.rejected}
    </StatusBadge>
  ) : (
    <span>{copy.summary.saved}</span>
  );

  return (
    <div ref={wrapRef} className="shoper-credentials">
      <Fold
        title={copy.label}
        description={copy.description}
        summary={summary}
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
        attention={attention}
      >
        {missing || rejected ? (
          <p className="shoper-credentials__note" role="status">
            {missing ? copy.notes.missing : copy.notes.rejected}
          </p>
        ) : null}
        {rotate.error ? (
          <Alert tone="error">{describeApiError(rotate.error, 'shoper')}</Alert>
        ) : null}
        <FormField
          label={copy.newLabel}
          name="shoperToken"
          description={onlySpaces ? copy.blank : copy.hint}
        >
          <FieldControl>
            {(control) => (
              <div className="password-input">
                <Input
                  {...control}
                  ref={inputRef}
                  type={visible ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={copy.placeholder}
                  value={token}
                  disabled={rotate.isPending}
                  invalid={invalid}
                  // After the spread: the field's own aria-invalid only knows about `error`.
                  aria-invalid={invalid}
                  onChange={(event) => {
                    setToken(event.target.value);
                    if (rotate.error) rotate.reset();
                  }}
                  onKeyDown={(event) => {
                    // The panel sits inside the edit form: Enter saves the token, never the form.
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void save();
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      close();
                    }
                  }}
                />
                <Button
                  tone="ghost"
                  type="button"
                  className="button--sm password-input__toggle"
                  onClick={() => setVisible((value) => !value)}
                  aria-label={visible ? copy.hideAria : copy.showAria}
                >
                  {visible ? copy.hide : copy.show}
                </Button>
              </div>
            )}
          </FieldControl>
        </FormField>
        <details className="shoper-credentials__how">
          <summary>{copy.how}</summary>
          <ol>
            <li>{copy.howSteps.step1}</li>
            <li>{copy.howSteps.step2}</li>
            <li>{copy.howSteps.step3}</li>
          </ol>
        </details>
        <div className="form-actions">
          <Button type="button" onClick={() => void save()} disabled={!canSubmit}>
            {rotate.isPending ? copy.saving : copy.save}
          </Button>
          <Button tone="secondary" type="button" onClick={close} disabled={rotate.isPending}>
            {copy.cancel}
          </Button>
        </div>
      </Fold>
    </div>
  );
}
