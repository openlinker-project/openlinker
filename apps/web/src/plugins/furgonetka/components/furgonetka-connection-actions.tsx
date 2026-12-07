/**
 * Furgonetka Connection Actions (#4501)
 *
 * "Install tracking webhook": asks the API to register OpenLinker's webhook
 * with the Furgonetka account (`POST /connections/:id/webhooks/install`), so
 * parcel status changes arrive as they happen. One webhook per Furgonetka
 * account; installing again replaces it. The status poll stays the backstop.
 *
 * @module plugins/furgonetka/components
 */
import type { ReactElement } from 'react';
import { useConfigureWebhooksMutation } from '../../../features/connections';
import { HandoverProtocolAction } from '../../../features/shipments';
import type { Connection } from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { useFurgonetkaMessages } from '../messages';

interface FurgonetkaConnectionActionsProps {
  connection: Connection;
  readOnly?: boolean;
}

export function FurgonetkaConnectionActions({
  connection,
  readOnly = false,
}: FurgonetkaConnectionActionsProps): ReactElement {
  const install = useConfigureWebhooksMutation();
  const { showToast } = useToast();
  const copy = useFurgonetkaMessages().actions;
  const installed = connection.config.webhooksConfigured === true;

  async function handleInstall(): Promise<void> {
    try {
      const result = await install.mutateAsync(connection.id);
      if (result.webhooksConfigured) {
        showToast({ tone: 'success', title: copy.toast.installedTitle, description: copy.toast.installed });
      } else {
        showToast({
          tone: 'error',
          title: copy.toast.failedTitle,
          description: result.warning ?? copy.toast.notAccepted,
        });
      }
    } catch (error) {
      showToast({
        tone: 'error',
        title: copy.toast.failedTitle,
        description: describeApiError(error, 'furgonetka'),
      });
    }
  }

  return (
    <>
    <HandoverProtocolAction connectionId={connection.id} carrierLabel="Furgonetka" readOnly={readOnly} />
    <div className="action-list__item">
      <div>
        <strong>{copy.title}</strong>
        <p className="muted-text">
          {copy.description}
          {installed ? ` ${copy.installed}` : ''}
        </p>
      </div>
      <ReadOnlyLock active={readOnly} message={demoReadOnlyActionMessage()}>
        <Button
          tone={installed ? 'secondary' : 'primary'}
          disabled={install.isPending || readOnly}
          onClick={() => void handleInstall()}
        >
          {install.isPending ? copy.installing : installed ? copy.reinstall : copy.install}
        </Button>
      </ReadOnlyLock>
    </div>
    </>
  );
}
