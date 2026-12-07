/**
 * Shoper Connection Actions
 *
 * Plugin-owned action row for Shoper connections: "Configure webhooks"
 * (#3644). Registers one webhook with the shop that calls back into
 * OpenLinker, carrying order events when Order source is enabled and product
 * events when Product master is (the backend picks the set and refuses with
 * neither). Shoper has no test ping, so success means the shop accepted the
 * registration.
 *
 * @module plugins/shoper/components
 */
import type { ReactElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useToast } from '../../../shared/ui/toast-provider';
import { useShoperMessages } from '../messages';
import { useConfigureWebhooksMutation } from '../../../features/connections';
import type { Connection } from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { SHOPER_CALLBACK_FOCUS_STATE } from '../callback-focus';
import { BoltIcon } from '../../../shared/ui/icons';

interface ShoperConnectionActionsProps {
  connection: Connection;
  readOnly?: boolean;
}

export function ShoperConnectionActions({
  connection,
  readOnly = false,
}: ShoperConnectionActionsProps): ReactElement {
  const configureWebhooks = useConfigureWebhooksMutation();
  const { showToast } = useToast();
  const copy = useShoperMessages().shoperConnectionActions;
  const navigate = useNavigate();

  const webhooksConfigured =
    typeof connection.config === 'object' &&
    connection.config !== null &&
    (connection.config as Record<string, unknown>).webhooksConfigured === true;
  const callbackUrl = (connection.config as Record<string, unknown>).openlinkerCallbackBaseUrl;
  const savedCallback =
    typeof callbackUrl === 'string' && callbackUrl.trim() !== ''
      ? callbackUrl.trim().replace(/\/+$/, '')
      : null;
  // A route, not prose: the same in every language.
  const endpointLine = savedCallback
    ? `POST ${savedCallback}/webhooks/shoper/${connection.id}`
    : null;
  // The backend refuses webhook setup without a saved callback URL, in English
  // and with no way to the fix. Name the cause and link straight to the field.
  const goToCallbackField = {
    label: copy.toast.failed.goToField,
    onClick: () =>
      void navigate(`/connections/${connection.id}/edit`, { state: SHOPER_CALLBACK_FOCUS_STATE }),
  };
  // Mirrors the provisioner's own refusal: webhooks need a capability that
  // consumes them. The backend refuses either way; this keeps the button honest.
  const webhookCapabilityEnabled =
    connection.enabledCapabilities.includes('OrderSource') ||
    connection.enabledCapabilities.includes('ProductMaster');

  async function handleConfigureWebhooks(): Promise<void> {
    try {
      const result = await configureWebhooks.mutateAsync(connection.id);
      if (result.webhooksConfigured) {
        showToast({
          tone: 'success',
          title: copy.toast.configured.title,
          description: copy.toast.configured.description,
        });
      } else {
        showToast({
          tone: 'error',
          title: copy.toast.failed.title,
          description: result.warning ?? copy.toast.failed.notAccepted,
        });
      }
    } catch (error) {
      // Keyed on the server's own reason (it carries no error code), so a
      // disabled connection or a shop error keeps its own message.
      // eslint-disable-next-line no-restricted-syntax -- the message is matched, never rendered: the API sends no code for this refusal
      const refusedForCallback = error instanceof Error && /callback url/i.test(error.message);
      showToast({
        tone: 'error',
        title: copy.toast.failed.title,
        description: refusedForCallback
          ? copy.toast.failed.missingCallback
          : describeApiError(error, 'shoper'),
        action: refusedForCallback ? goToCallbackField : undefined,
      });
    }
  }

  return (
    <div className="action-list__item">
      <span className="action-list__icon"><BoltIcon size={18} /></span>
      <div>
        <strong>{copy.title}</strong>
        <p className="muted-text">
          {copy.description}
          {webhooksConfigured ? ` ${copy.currentlyConfigured}` : ''}
        </p>
        {/* Where the shop will call, or what is missing for it to (#4451). */}
        {savedCallback ? (
          <p className="shoper-actions__endpoint">
            {copy.endpoint} <code>{endpointLine}</code>
          </p>
        ) : (
          <p className="shoper-actions__endpoint shoper-actions__endpoint--missing">
            {copy.missingCallback}{' '}
            <Link to={`/connections/${connection.id}/edit`} state={SHOPER_CALLBACK_FOCUS_STATE}>
              {copy.toast.failed.goToField}
            </Link>
          </p>
        )}
      </div>
      <ReadOnlyLock active={readOnly} message={demoReadOnlyActionMessage()}>
        <Button
          tone={webhooksConfigured ? 'secondary' : 'primary'}
          disabled={configureWebhooks.isPending || readOnly || !webhookCapabilityEnabled}
          onClick={() => void handleConfigureWebhooks()}
        >
          {configureWebhooks.isPending
            ? copy.configuring
            : webhooksConfigured
              ? copy.reconfigure
              : copy.configure}
        </Button>
      </ReadOnlyLock>
    </div>
  );
}
