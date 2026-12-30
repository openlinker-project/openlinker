/**
 * One-click OAuth re-authentication (#4569)
 *
 * Starts the provider login for an existing connection straight from the
 * connection page. The server reuses the app credentials stored on the
 * connection (#4568), so the usual path is one click; the app-credentials
 * dialog opens only when the server has none, or when the operator asks for it.
 *
 * The platform plugin supplies the callback route and the API call through
 * `oauthReauth`; this hook holds no platform name. It returns null for a
 * platform that does not offer one-click re-authentication.
 *
 * @module features/connections/hooks
 */
import { useMutation } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { usePlatform } from '../../../shared/plugins';
import type { Connection } from '../api/connections.types';
import {
  OAuthReauthCredentialsDialog,
  type OAuthReauthDialogReason,
} from '../components/oauth-reauth-credentials-dialog';
import type { OAuthReauthCredentialsFormSubmission } from '../components/oauth-reauth-credentials.schema';
import { redirectToProvider, rememberOAuthReauth } from '../lib/oauth-reauth-return';

export interface OAuthReauthControls {
  platformLabel: string;
  /** Starts the login with the stored app credentials. */
  start: () => void;
  /** Opens the dialog to enter app credentials; `missing` when the connection has none to reuse. */
  enterCredentials: (reason?: OAuthReauthDialogReason) => void;
  /** True from the click until the browser leaves for the provider. */
  starting: boolean;
  /** Why the last one-click start failed, described for the operator; null when it did not. */
  startError: string | null;
  /** Mount once next to the trigger. */
  dialog: ReactElement;
}

/** Only the id and the platform are read, so a panel holding a slice of the connection can use it. */
export type OAuthReauthTarget = Pick<Connection, 'id' | 'platformType'>;

export function useOAuthReauth(
  connection: OAuthReauthTarget,
  { returnTo }: { returnTo?: string } = {}
): OAuthReauthControls | null {
  const platform = usePlatform(connection.platformType);
  const apiClient = useApiClient();
  const [dialogReason, setDialogReason] = useState<OAuthReauthDialogReason | null>(null);
  const [fromDialog, setFromDialog] = useState(false);
  const reauth = platform?.oauthReauth;
  const platformLabel = platform?.displayName ?? connection.platformType;
  const redirectUri = reauth ? `${window.location.origin}${reauth.callbackPath}` : '';

  const mutation = useMutation({
    mutationFn: async (credentials?: OAuthReauthCredentialsFormSubmission) => {
      if (!reauth) throw new Error(`${connection.platformType} has no one-click re-authentication`);
      return reauth.start(apiClient, { connectionId: connection.id, redirectUri, ...credentials });
    },
    onSuccess: ({ authorizationUrl, state }) => {
      rememberOAuthReauth({
        connectionId: connection.id,
        platformType: connection.platformType,
        state,
        ...(returnTo === undefined ? {} : { returnTo }),
      });
      redirectToProvider(authorizationUrl);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'REAUTH_APP_CREDENTIALS_MISSING') {
        setFromDialog(true);
        setDialogReason('missing');
      }
    },
  });

  if (!reauth) return null;

  const failure =
    mutation.error && !(mutation.error instanceof ApiError && mutation.error.code === 'REAUTH_APP_CREDENTIALS_MISSING')
      ? describeApiError(mutation.error, 'connections')
      : null;
  // A started login keeps the pending state until the browser has left the page.
  const starting = mutation.isPending || mutation.isSuccess;

  return {
    platformLabel,
    start: (): void => {
      setFromDialog(false);
      mutation.mutate(undefined);
    },
    enterCredentials: (reason: OAuthReauthDialogReason = 'rotate'): void => {
      mutation.reset();
      setFromDialog(true);
      setDialogReason(reason);
    },
    starting: starting && !fromDialog,
    startError: fromDialog ? null : failure,
    dialog: (
      <OAuthReauthCredentialsDialog
        reason={dialogReason}
        platformLabel={platformLabel}
        redirectUri={redirectUri}
        pending={starting && fromDialog}
        error={fromDialog ? failure : null}
        onSubmit={(values) => {
          setFromDialog(true);
          mutation.mutate(values);
        }}
        onClose={() => {
          mutation.reset();
          setDialogReason(null);
        }}
      />
    ),
  };
}
