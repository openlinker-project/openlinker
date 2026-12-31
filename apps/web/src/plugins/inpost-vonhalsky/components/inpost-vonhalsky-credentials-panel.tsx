/**
 * InPost Von Halsky credentials panel
 *
 * Replaces the client ID and the client secret of the connection. InPost shows
 * a secret once, so a lost one means a new application with a new pair: both
 * values are always asked for together. A link that carries
 * `CREDENTIALS_FOCUS_STATE` opens the form with the caret in the first field.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import {
  isCredentialsFocusRequested,
  useUpdateConnectionCredentialsMutation,
  type Connection,
} from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { useVonHalskyMessages } from '../messages';

export function VonHalskyCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const messages = useVonHalskyMessages();
  const copy = messages.credentials;
  const { fields } = messages.setupForm;
  const location = useLocation();
  const { showToast } = useToast();
  const rotate = useUpdateConnectionCredentialsMutation();
  const [editing, setEditing] = useState(isCredentialsFocusRequested(location.state));
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const firstField = useRef<HTMLInputElement | null>(null);
  const replaceButton = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (editing) firstField.current?.focus();
    // Closing removes the focused control, so focus goes back to the button.
    else if (wasEditing.current) replaceButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.label} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  if (!editing) {
    return (
      // Not a FormField: its label would replace the name of the button.
      <div className="form-field">
        <span className="form-field__label">{copy.label}</span>
        <div>
          <Button
            ref={replaceButton}
            tone="secondary"
            type="button"
            onClick={() => setEditing(true)}
          >
            {copy.replace}
          </Button>
        </div>
        <p className="form-field__description">{copy.description}</p>
      </div>
    );
  }

  const canSubmit = clientId.trim() !== '' && clientSecret.trim() !== '' && !rotate.isPending;

  const close = (): void => {
    setClientId('');
    setClientSecret('');
    rotate.reset();
    setEditing(false);
  };

  const save = async (): Promise<void> => {
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({
        connectionId: connection.id,
        credentials: { clientId: clientId.trim(), clientSecret: clientSecret.trim() },
      });
      showToast({ tone: 'success', title: copy.toast.title, description: copy.toast.description });
      close();
    } catch {
      // Shown through rotate.error. The values stay, so the operator can try again.
    }
  };

  return (
    <>
      {rotate.error ? (
        <Alert tone="error" title={copy.saveFailed}>
          {describeApiError(rotate.error, 'connections')}
        </Alert>
      ) : null}
      <FormField label={fields.clientId.label} name="vonHalskyClientId" description={copy.pairHint}>
        <Input
          ref={firstField}
          className="mono-text"
          autoComplete="off"
          value={clientId}
          onChange={(event) => setClientId(event.target.value)}
        />
      </FormField>
      <FormField
        label={fields.clientSecret.label}
        name="vonHalskyClientSecret"
        description={fields.clientSecret.description}
      >
        <Input
          type="password"
          autoComplete="off"
          value={clientSecret}
          onChange={(event) => setClientSecret(event.target.value)}
        />
      </FormField>
      <div className="form-actions">
        <Button type="button" onClick={() => void save()} disabled={!canSubmit}>
          {rotate.isPending ? copy.saving : copy.save}
        </Button>
        <Button tone="secondary" type="button" onClick={close}>
          {copy.cancel}
        </Button>
      </div>
    </>
  );
}
