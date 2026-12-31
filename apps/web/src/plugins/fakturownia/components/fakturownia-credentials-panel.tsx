/**
 * Fakturownia Credentials Panel
 *
 * Replaces the stored API token in place. The stored value is never shown.
 *
 * @module plugins/fakturownia/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { useUpdateConnectionCredentialsMutation } from '../../../features/connections';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { useFakturowniaMessages } from '../messages';
import { describeApiError } from '../../../shared/api/describe-api-error';

export function FakturowniaCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const copy = useFakturowniaMessages().credentials;
  const [showRotate, setShowRotate] = useState(false);
  const [apiToken, setApiToken] = useState('');
  const rotate = useUpdateConnectionCredentialsMutation();
  const { showToast } = useToast();

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.label} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  const canSubmit = apiToken.trim().length > 0;

  const onRotate = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({
        connectionId: connection.id,
        credentials: { apiToken: apiToken.trim() },
      });
      showToast({
        tone: 'success',
        title: copy.toast.title,
        description: copy.toast.description,
      });
      setApiToken('');
      setShowRotate(false);
    } catch {
      // surfaced via rotate.error
    }
  };

  return (
    <FormField
      label={copy.label}
      name="credentials"
      description={copy.description}
    >
      {showRotate ? (
        <div className="form-grid">
          {rotate.error ? <Alert tone="error">{describeApiError(rotate.error, 'fakturownia')}</Alert> : null}
          <Input
            type="password"
            autoComplete="off"
            placeholder={copy.placeholder}
            value={apiToken}
            onChange={(event) => setApiToken(event.target.value)}
          />
          <div className="form-actions">
            <Button
              type="button"
              onClick={(event) => void onRotate(event)}
              disabled={rotate.isPending || !canSubmit}
            >
              {rotate.isPending ? copy.rotating : copy.save}
            </Button>
            <Button
              tone="secondary"
              type="button"
              onClick={() => {
                setShowRotate(false);
                setApiToken('');
              }}
            >
              {copy.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button tone="secondary" type="button" onClick={() => setShowRotate(true)}>
          {copy.rotate}
        </Button>
      )}
    </FormField>
  );
}
