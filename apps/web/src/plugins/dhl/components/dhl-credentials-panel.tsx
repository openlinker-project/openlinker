/**
 * DHL Parcel Polska Credentials Panel
 *
 * Rotates the stored DHL24 WebAPI pair (`username` + `password`) in place via
 * PUT /credentials. Shaped to DHL's two-field credential model, and says
 * that the username is the API key name from the DHL24 panel, because the
 * panel login email is the obvious wrong guess and DHL answers it only with
 * a generic authorisation fault. Mirrors the DPD panel.
 *
 * @module plugins/dhl/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { useUpdateConnectionCredentialsMutation } from '../../../features/connections';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { useToast } from '../../../shared/ui/toast-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useDhlMessages } from '../messages';

export function DhlCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const copy = useDhlMessages().dhlCredentialsPanel;
  const [showRotate, setShowRotate] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const rotate = useUpdateConnectionCredentialsMutation();
  const { showToast } = useToast();

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.envBackedLabel} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  const canSubmit = username.trim().length > 0 && password.length > 0;

  const reset = (): void => {
    setUsername('');
    setPassword('');
    setShowRotate(false);
  };

  const onRotate = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({
        connectionId: connection.id,
        credentials: { username: username.trim(), password },
      });
      showToast({ tone: 'success', title: copy.toast.title, description: copy.toast.description });
      reset();
    } catch {
      // surfaced via rotate.error
    }
  };

  return (
    <FormField label={copy.label} name="credentials" description={copy.description}>
      {showRotate ? (
        <div className="form-grid">
          {rotate.error ? <Alert tone="error">{describeApiError(rotate.error, 'dhl')}</Alert> : null}
          <Input
            autoComplete="off"
            className="mono-text"
            placeholder={copy.newUsernamePlaceholder}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <p className="form-field__description">{copy.usernameHint}</p>
          <Input
            type="password"
            autoComplete="off"
            placeholder={copy.newPasswordPlaceholder}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <div className="form-actions">
            <Button
              type="button"
              onClick={(event) => void onRotate(event)}
              disabled={rotate.isPending || !canSubmit}
            >
              {rotate.isPending ? copy.rotating : copy.save}
            </Button>
            <Button tone="secondary" type="button" onClick={reset}>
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
