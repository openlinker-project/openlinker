/**
 * Base Credentials Panel
 *
 * Replaces the stored API token in place via PUT /connections/:id/credentials
 * with `{ token }`, the shape the guided setup stores. A link that carries
 * `CREDENTIALS_FOCUS_STATE` (the re-authentication banner) opens the form with
 * the caret in the field. A failed save keeps the value so a retry can resend it.
 *
 * @module plugins/baselinker/components
 */
import { useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { baselinkerQueryKeys } from '../../../features/baselinker';
import {
  isCredentialsFocusRequested,
  useUpdateConnectionCredentialsMutation,
  type Connection,
} from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useToast } from '../../../shared/ui/toast-provider';
import { useBaselinkerMessages } from '../messages';

export function BaselinkerCredentialsPanel({
  connection,
}: {
  connection: Connection;
}): ReactElement {
  const copy = useBaselinkerMessages().credentialsPanel;
  const location = useLocation();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const replace = useUpdateConnectionCredentialsMutation();
  const [editing, setEditing] = useState(isCredentialsFocusRequested(location.state));
  const [token, setToken] = useState('');

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.label} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  const trimmed = token.trim();
  const canSubmit = trimmed.length > 0 && !replace.isPending;

  const close = (): void => {
    setToken('');
    replace.reset();
    setEditing(false);
  };

  const save = async (): Promise<void> => {
    if (!canSubmit) return;
    try {
      await replace.mutateAsync({ connectionId: connection.id, credentials: { token: trimmed } });
      showToast({ tone: 'success', title: copy.toast.title, description: copy.toast.description });
      close();
      await queryClient.invalidateQueries({
        queryKey: baselinkerQueryKeys.catalogues(connection.id),
      });
    } catch {
      // surfaced via replace.error
    }
  };

  if (!editing) {
    // Not a FormField: its label would replace the button's own name for a screen reader.
    return (
      <div className="form-field">
        <span className="form-field__label">{copy.label}</span>
        <Button tone="secondary" type="button" onClick={() => setEditing(true)}>
          {copy.replace}
        </Button>
        <p className="form-field__description">{copy.description}</p>
      </div>
    );
  }

  return (
    <div className="form-grid">
      {replace.error ? (
        <Alert tone="error">{describeApiError(replace.error, 'baselinker')}</Alert>
      ) : null}
      <FormField label={copy.newLabel} name="baselinkerToken" description={copy.hint}>
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={token}
          disabled={replace.isPending}
          onChange={(event) => setToken(event.target.value)}
          onKeyDown={(event) => {
            // The panel sits inside the edit form: Enter saves the token, never the form.
            if (event.key === 'Enter') {
              event.preventDefault();
              void save();
            }
          }}
        />
      </FormField>
      <div className="form-actions">
        <Button type="button" onClick={() => void save()} disabled={!canSubmit}>
          {replace.isPending ? copy.saving : copy.save}
        </Button>
        <Button tone="secondary" type="button" onClick={close} disabled={replace.isPending}>
          {copy.cancel}
        </Button>
      </div>
    </div>
  );
}
