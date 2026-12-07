/**
 * Shoper Credentials Panel
 *
 * Plugin-owned credentials affordance for Shoper connections (#4447): replaces
 * the stored API token in place via PUT /connections/:id/credentials with
 * `{ token }`, the shape the guided setup stores. Without it the edit page
 * showed a disabled "Stored securely" field, so a connection whose token
 * Shoper rejected (`needs_reauth`) could only be repaired in the database.
 *
 * Laid out as the connection-screen mockup draws it: a row with the key, the
 * title and "Replace token", which opens the form in place (grid rows 0fr to
 * 1fr) so the section grows without a jump. A rejected or missing token turns
 * the button primary and says why; a link carrying `CREDENTIALS_FOCUS_STATE`
 * (the re-authentication banner) opens the form with the caret in the field.
 * A failed save keeps the value so a retry can resend it. An env-backed token
 * (`credentialsBacked === false`) is shown read-only.
 *
 * @module plugins/shoper/components
 */
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import type { Connection } from '../../../features/connections';
import {
  hasMissingCredentials,
  isCredentialsFocusRequested,
  useUpdateConnectionCredentialsMutation,
} from '../../../features/connections';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  KeyIcon,
  WarningIcon,
} from '../../../shared/ui/icons';
import { Input } from '../../../shared/ui/input';
import { useToast } from '../../../shared/ui/toast-provider';
import { useShoperMessages } from '../messages';

function cx(...names: (string | false)[]): string {
  return names.filter(Boolean).join(' ');
}

export function ShoperCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const copy = useShoperMessages().shoperCredentialsPanel;
  const location = useLocation();
  const { showToast } = useToast();
  const rotate = useUpdateConnectionCredentialsMutation();
  const id = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [token, setToken] = useState('');
  const [visible, setVisible] = useState(false);
  const [help, setHelp] = useState(false);
  const [saved, setSaved] = useState(false);
  const focusRequested = isCredentialsFocusRequested(location.state);
  const [editing, setEditing] = useState(focusRequested);

  const missing = hasMissingCredentials(connection);
  const rejected = connection.status === 'needs_reauth';
  const attention = missing || rejected;

  useEffect(() => {
    if (!editing) return;
    // Wait for the form to start opening before moving the caret into it.
    const timer = window.setTimeout(() => {
      wrapRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      inputRef.current?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [editing]);

  useEffect(() => {
    // After a rejected save the field is enabled again: put the caret back in it.
    if (rotate.error) inputRef.current?.focus();
  }, [rotate.error]);

  if (!connection.credentialsBacked) {
    return (
      <div className="shoper-token">
        <div className="shoper-token__head">
          <span className="shoper-token__ico">
            <KeyIcon size={18} />
          </span>
          <div className="shoper-token__t">
            <b>{copy.label}</b>
            <small>{copy.env}</small>
          </div>
          <span className="shoper-token__val">{copy.envValue}</span>
        </div>
      </div>
    );
  }

  const trimmed = token.trim();
  const onlySpaces = token.length > 0 && trimmed.length === 0;
  const canSubmit = trimmed.length > 0 && !rotate.isPending;
  const inputId = `${id}-token`;
  const hintId = `${id}-hint`;

  const open = (): void => {
    setSaved(false);
    setEditing(true);
  };
  const close = (): void => {
    setToken('');
    setVisible(false);
    rotate.reset();
    setEditing(false);
  };
  const save = async (): Promise<void> => {
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({ connectionId: connection.id, credentials: { token: trimmed } });
      showToast({ tone: 'success', title: copy.toast.title, description: copy.toast.description });
      close();
      setSaved(true);
    } catch {
      // Surfaced via rotate.error. The value stays so a retry can resend it.
    }
  };

  const error = rotate.error;

  return (
    <div
      ref={wrapRef}
      className={cx('shoper-token', editing && 'is-editing', attention && 'is-reauth')}
    >
      <div className="shoper-token__head">
        <span className="shoper-token__ico">
          <KeyIcon size={18} />
        </span>
        <div className="shoper-token__t">
          <b>{copy.label}</b>
          <small>{copy.description}</small>
        </div>
        {!editing ? (
          <Button tone={attention ? 'primary' : 'secondary'} type="button" onClick={open}>
            {copy.rotate}
          </Button>
        ) : null}
      </div>

      {!editing && attention ? (
        <p className="shoper-token__note shoper-token__note--warn" role="status">
          <WarningIcon size={14} />
          {missing ? copy.notes.missing : copy.notes.rejected}
        </p>
      ) : null}
      {!editing && saved ? (
        <p
          className={cx(
            'shoper-token__note',
            rejected ? 'shoper-token__note--warn' : 'shoper-token__note--ok'
          )}
          role="status"
        >
          {rejected ? <WarningIcon size={14} /> : <CheckIcon size={14} />}
          {rejected ? copy.doneStill : copy.done}
        </p>
      ) : null}

      <div className="shoper-token__wrap" inert={!editing}>
        <div className="shoper-token__inner">
          {error ? (
            <Alert tone="error" title={copy.errTitle} density="compact">
              {copy.errBody}
              <code className="shoper-token__code">
                {error instanceof ApiError ? `${error.status} · ` : ''}
                {describeApiError(error, 'shoper')}
              </code>
            </Alert>
          ) : null}
          <label className="shoper-token__lab" htmlFor={inputId}>
            {copy.newLabel}
          </label>
          <div className="shoper-token__secret">
            <Input
              id={inputId}
              ref={inputRef}
              type={visible ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder={copy.placeholder}
              value={token}
              disabled={rotate.isPending}
              invalid={Boolean(error) || onlySpaces}
              aria-describedby={hintId}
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
            <button
              type="button"
              className="shoper-token__eye"
              onClick={() => setVisible((value) => !value)}
              aria-label={visible ? copy.hideAria : copy.showAria}
              title={visible ? copy.hideAria : copy.showAria}
            >
              {visible ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
          </div>
          <p className="shoper-token__hint" id={hintId}>
            {onlySpaces ? copy.blank : copy.hint}
          </p>

          <div>
            <button
              type="button"
              className="shoper-token__howbtn"
              aria-expanded={help}
              onClick={() => setHelp((value) => !value)}
            >
              <InfoIcon size={14} />
              {copy.how}
            </button>
            <div className={cx('shoper-token__how', help && 'is-open')}>
              <ol>
                <li>{copy.howSteps.step1}</li>
                <li>{copy.howSteps.step2}</li>
                <li>{copy.howSteps.step3}</li>
              </ol>
            </div>
          </div>

          <div className="shoper-token__actions">
            <Button type="button" onClick={() => void save()} disabled={!canSubmit}>
              {rotate.isPending ? copy.saving : copy.save}
            </Button>
            <Button tone="secondary" type="button" onClick={close} disabled={rotate.isPending}>
              {copy.cancel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
