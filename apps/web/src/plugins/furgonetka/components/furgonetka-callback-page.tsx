/**
 * Furgonetka OAuth Callback Page (#4501)
 *
 * Where Furgonetka sends the operator after they approve OpenLinker. The code
 * and state go to the API once; on success the operator lands on the
 * connection's own page. Furgonetka's code lives only 30 seconds, so a refused
 * code says to start again rather than to wait.
 *
 * @module plugins/furgonetka/components
 */
import { useState, type ReactElement } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useSetupReturn } from '../../../features/connections';
import { useHandleFurgonetkaCallback } from '../../../features/furgonetka';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import { ErrorState, LoadingState, PageLayout } from '@openlinker/ui';
import { useFurgonetkaMessages } from '../messages';

/** Codes meaning Furgonetka refused the code itself, usually because it expired. */
const CODE_REFUSED = new Set(['OAUTH_CODE_EXCHANGE_REJECTED', 'OAUTH_CODE_EXCHANGE_FAILED']);

function errorCode(error: unknown): string | null {
  return error instanceof ApiError ? (error.code ?? null) : null;
}

/** The redirect's code and state, or null when either is missing. */
function readRedirect(): { code: string; state: string } | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  return code && state ? { code, state } : null;
}

export function FurgonetkaCallbackPage(): ReactElement {
  const copy = useFurgonetkaMessages().callback;
  const [redirect] = useState(readRedirect);
  const state = useHandleFurgonetkaCallback(redirect);

  const isSetup = useSetupReturn(
    new URLSearchParams(window.location.search).get('state'),
    redirect === null
      ? { status: 'cancelled' }
      : state.status === 'success'
        ? { status: 'success', connectionId: state.data.connectionId }
        : state.status === 'error'
          ? { status: 'error', message: describeApiError(state.error, 'furgonetka') }
          : { status: 'pending' }
  );
  if (isSetup) {
    return (
      <PageLayout eyebrow="Furgonetka" title={copy.title} description={copy.description}>
        <LoadingState title={copy.loadingTitle} message={copy.loading} />
      </PageLayout>
    );
  }
  if (state.status === 'success') {
    return <Navigate to={`/connections/${state.data.connectionId}`} replace />;
  }

  function renderContent(): ReactElement {
    const startOver = (
      <Link className="button" to="/connections/new/furgonetka">
        {copy.startOver}
      </Link>
    );
    if (redirect === null) {
      return <ErrorState title={copy.missingTitle} message={copy.missing} action={startOver} />;
    }
    if (state.status !== 'error') {
      return <LoadingState title={copy.loadingTitle} message={copy.loading} />;
    }
    const code = errorCode(state.error);
    if (code === 'OAUTH_STATE_INVALID') {
      return (
        <ErrorState
          title={copy.alreadyUsedTitle}
          message={copy.alreadyUsed}
          action={
            <Link className="button" to="/connections">
              {copy.viewAll}
            </Link>
          }
        />
      );
    }
    const message =
      code !== null && CODE_REFUSED.has(code)
        ? copy.expired
        : interpolate(copy.failedPrefix, { message: describeApiError(state.error, 'furgonetka') });
    return <ErrorState title={copy.failedTitle} message={message} action={startOver} />;
  }

  return (
    <PageLayout eyebrow="Furgonetka" title={copy.title} description={copy.description}>
      {renderContent()}
    </PageLayout>
  );
}
