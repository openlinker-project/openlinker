/**
 * Furgonetka Setup Page (#4501)
 *
 * Starts the Furgonetka OAuth flow (#4498): the API answers with the
 * authorization URL and the browser leaves for the Furgonetka sign-in page,
 * which sends the operator back to the callback route.
 *
 * `?reauth=<connectionId>` re-authorizes an existing connection in place (the
 * connection detail page links here when it is `needs_reauth`): the connection
 * keeps its name and settings, so only the environment is asked for, prefilled
 * from the stored config.
 *
 * @module plugins/furgonetka/components
 */
import { useEffect, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { useConnectionQuery } from '../../../features/connections';
import {
  FURGONETKA_ENVIRONMENT_VALUES,
  useStartFurgonetkaOAuthMutation,
} from '../../../features/furgonetka';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert } from '../../../shared/ui/alert';
import { BackLink } from '../../../shared/ui/back-link';
import { Button } from '../../../shared/ui/button';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { PageLayout } from '../../../shared/ui/page-layout';
import { Select } from '../../../shared/ui/select';
import { useFurgonetkaMessages } from '../messages';
import {
  FURGONETKA_SETUP_DEFAULT_VALUES,
  furgonetkaSetupSchema,
  toStartFurgonetkaOAuthInput,
  type FurgonetkaSetupFormValues,
} from './furgonetka-setup.schema';

function isEnvironment(value: unknown): value is FurgonetkaSetupFormValues['environment'] {
  return (FURGONETKA_ENVIRONMENT_VALUES as readonly unknown[]).includes(value);
}

export function FurgonetkaSetupPage(): ReactElement {
  const copy = useFurgonetkaMessages().setup;
  const [searchParams] = useSearchParams();
  const reauthConnectionId = searchParams.get('reauth') ?? undefined;
  const reauthConnection = useConnectionQuery(reauthConnectionId ?? '', {
    enabled: reauthConnectionId !== undefined,
  });
  const startOAuth = useStartFurgonetkaOAuthMutation();
  const form = useForm<FurgonetkaSetupFormValues>({
    resolver: zodResolver(furgonetkaSetupSchema),
    defaultValues: FURGONETKA_SETUP_DEFAULT_VALUES,
  });

  // A re-authorization must reach the host the connection was created on.
  const storedEnvironment = reauthConnection.data?.config.environment;
  useEffect(() => {
    if (isEnvironment(storedEnvironment)) form.setValue('environment', storedEnvironment);
  }, [storedEnvironment, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const { authorizationUrl } = await startOAuth.mutateAsync(
        toStartFurgonetkaOAuthInput(values, reauthConnectionId),
      );
      window.location.assign(authorizationUrl);
    } catch {
      // The mutation's error is rendered above the form.
    }
  });

  const errors = form.formState.errors;

  return (
    <PageLayout eyebrow={copy.eyebrow} title={copy.title} description={copy.description}>
      <form className="wizard-card" onSubmit={(event) => void onSubmit(event)} noValidate>
        <BackLink to="/connections/new" label={copy.backLabel} className="wizard-card__back" />

        {reauthConnectionId ? (
          <Alert tone="warning" title={copy.reauth.title}>
            {copy.reauth.body}
          </Alert>
        ) : null}
        {startOAuth.error ? (
          <Alert tone="error" title={copy.startFailed}>
            {describeApiError(startOAuth.error, 'furgonetka')}
          </Alert>
        ) : null}

        <FormField
          label={copy.environment.label}
          name="environment"
          description={copy.environment.description}
          error={errors.environment?.message}
        >
          <Select {...form.register('environment')}>
            <option value="sandbox">{copy.environment.sandbox}</option>
            <option value="production">{copy.environment.production}</option>
          </Select>
        </FormField>

        {reauthConnectionId ? null : (
          <>
            <FormField
              label={copy.name.label}
              name="connectionName"
              description={copy.name.description}
              error={errors.connectionName?.message}
            >
              <Input {...form.register('connectionName')} placeholder={copy.name.placeholder} />
            </FormField>
            <FormField
              label={copy.companyId.label}
              name="companyId"
              description={copy.companyId.description}
              error={errors.companyId?.message}
            >
              <Input
                {...form.register('companyId')}
                className="mono-text"
                inputMode="numeric"
                invalid={Boolean(errors.companyId)}
              />
            </FormField>
          </>
        )}

        <p className="muted-text">{copy.redirectNote}</p>
        <div className="form-actions">
          <Button type="submit" disabled={startOAuth.isPending}>
            {startOAuth.isPending ? copy.submitting : copy.submit}
          </Button>
        </div>
      </form>
    </PageLayout>
  );
}
