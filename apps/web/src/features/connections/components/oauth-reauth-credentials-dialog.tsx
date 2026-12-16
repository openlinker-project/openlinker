/**
 * OAuth Re-auth Credentials Dialog (#4569)
 *
 * Asks for the app's Client ID and Client Secret, and nothing else, when a
 * one-click re-authentication cannot run on the stored pair: the server has
 * none (`REAUTH_APP_CREDENTIALS_MISSING`), or the operator changed them at the
 * provider. Submitting starts the same provider login the one-click button does.
 *
 * @module features/connections/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import {
  Alert,
  Button,
  CopyCode,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormField,
  Input,
} from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import {
  oauthReauthCredentialsSchema,
  type OAuthReauthCredentialsFormSubmission,
  type OAuthReauthCredentialsFormValues,
} from './oauth-reauth-credentials.schema';

export type OAuthReauthDialogReason = 'missing' | 'rotate';

interface OAuthReauthCredentialsDialogProps {
  /** Null keeps the dialog closed. */
  reason: OAuthReauthDialogReason | null;
  platformLabel: string;
  redirectUri: string;
  pending: boolean;
  /** Why the last attempt from this dialog failed, already described for the operator. */
  error: string | null;
  onSubmit: (values: OAuthReauthCredentialsFormSubmission) => void;
  onClose: () => void;
}

export function OAuthReauthCredentialsDialog({
  reason,
  platformLabel,
  redirectUri,
  pending,
  error,
  onSubmit,
  onClose,
}: OAuthReauthCredentialsDialogProps): ReactElement {
  const copy = useMessages('connections').oauthReauth.dialog;
  const form = useForm<OAuthReauthCredentialsFormValues, undefined, OAuthReauthCredentialsFormSubmission>({
    resolver: zodResolver(oauthReauthCredentialsSchema),
    defaultValues: { clientId: '', clientSecret: '' },
  });
  const { reset } = form;

  // A secret must not survive the dialog closing.
  useEffect(() => {
    if (reason === null) reset();
  }, [reason, reset]);

  const params = { platform: platformLabel };
  return (
    <Dialog open={reason !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="oauth-reauth-dialog">
        <DialogTitle>
          {interpolate(reason === 'missing' ? copy.missingTitle : copy.rotateTitle, params)}
        </DialogTitle>
        <DialogDescription>
          {interpolate(reason === 'missing' ? copy.missingBody : copy.rotateBody, params)}
        </DialogDescription>
        <form
          id="oauth-reauth-credentials"
          className="oauth-reauth-dialog__form"
          noValidate
          onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <FormField label={copy.clientId} name="clientId" error={form.formState.errors.clientId?.message}>
            <Input
              {...form.register('clientId')}
              autoComplete="off"
              spellCheck={false}
              invalid={Boolean(form.formState.errors.clientId)}
            />
          </FormField>
          <FormField
            label={copy.clientSecret}
            name="clientSecret"
            error={form.formState.errors.clientSecret?.message}
          >
            <Input
              {...form.register('clientSecret')}
              type="password"
              autoComplete="off"
              invalid={Boolean(form.formState.errors.clientSecret)}
            />
          </FormField>
          <div className="oauth-reauth-dialog__redirect">
            <span>{copy.redirectUri}</span>
            <CopyCode text={redirectUri} />
          </div>
        </form>
        <DialogFooter>
          <Button type="button" tone="secondary" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button type="submit" form="oauth-reauth-credentials" tone="primary" disabled={pending}>
            {interpolate(pending ? copy.submitting : copy.submit, params)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
