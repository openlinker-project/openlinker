/**
 * wFirma Credentials Panel
 *
 * Replaces the three stored keys in place, all at once: the server keeps them as
 * one secret. The stored values are never shown.
 *
 * @module plugins/wfirma/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { useUpdateConnectionCredentialsMutation } from '../../../features/connections';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { useWfirmaMessages } from '../messages';
import { WFIRMA_KEYS } from '../wfirma-config';
import { describeApiError } from '../../../shared/api/describe-api-error';

const EMPTY = { accessKey: '', secretKey: '', appKey: '' };

export function WfirmaCredentialsPanel({ connection }: { connection: Connection }): ReactElement {
  const messages = useWfirmaMessages();
  const copy = messages.credentials;
  const [showRotate, setShowRotate] = useState(false);
  const [keys, setKeys] = useState(EMPTY);
  const rotate = useUpdateConnectionCredentialsMutation();
  const { showToast } = useToast();

  if (!connection.credentialsBacked) {
    return (
      <FormField label={copy.label} name="credentials">
        <Input value={copy.envBacked} disabled />
      </FormField>
    );
  }

  const canSubmit = WFIRMA_KEYS.every((key) => keys[key].trim().length > 0);

  const onRotate = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    try {
      await rotate.mutateAsync({
        connectionId: connection.id,
        credentials: {
          accessKey: keys.accessKey.trim(),
          secretKey: keys.secretKey.trim(),
          appKey: keys.appKey.trim(),
        },
      });
      showToast({
        tone: 'success',
        title: copy.toast.title,
        description: copy.toast.description,
      });
      setKeys(EMPTY);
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
          {rotate.error ? <Alert tone="error">{describeApiError(rotate.error, 'wfirma')}</Alert> : null}
          {WFIRMA_KEYS.map((key) => (
            <FormField key={key} label={messages.keys[key].label} name={`wfirma-${key}`}>
              <Input
                type="password"
                autoComplete="off"
                value={keys[key]}
                onChange={(event) => setKeys({ ...keys, [key]: event.target.value })}
              />
            </FormField>
          ))}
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
                setKeys(EMPTY);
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
