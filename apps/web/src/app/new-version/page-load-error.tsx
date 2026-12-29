/**
 * Shown in place of a page that could not open (#4466)
 *
 * Replaces React Router's developer screen. Under the app shell the menu and the
 * top bar stay, so the operator can simply go elsewhere.
 *
 * @module app/new-version
 */
import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';
import { Button, EmptyState, ErrorState } from '@openlinker/ui';
import { BUILD_ID } from '../../shared/config/build-id';
import { interpolate, useMessages } from '../../shared/i18n';
import { FullRefreshHelp } from './full-refresh-help';
import { reloadIntoNewBuild } from './full-reload';
import { checkPublishedBuild, getNewerBuild, subscribeToNewerBuild } from './published-build';

export function PageLoadError(): ReactElement {
  const copy = useMessages('app').newVersion.failedPage;
  const refreshLabel = useMessages('app').newVersion.refresh;
  const error = useRouteError();
  const newer = useSyncExternalStore(subscribeToNewerBuild, getNewerBuild);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    void checkPublishedBuild();
  }, []);

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="page-load-error">
        <EmptyState
          title={copy.missingTitle}
          message={copy.missingBody}
          action={<Link to="/">{copy.goToStart}</Link>}
        />
      </div>
    );
  }

  const refresh = (
    <span className="page-load-error__actions">
      <Button
        tone="primary"
        disabled={reloading}
        onClick={() => {
          setReloading(true);
          void reloadIntoNewBuild();
        }}
      >
        {refreshLabel}
      </Button>
      {newer ? null : <FullRefreshHelp />}
    </span>
  );
  return (
    <div className="page-load-error" data-testid="page-load-error">
      {newer ? (
        <EmptyState title={copy.staleTitle} message={copy.staleBody} action={refresh} />
      ) : (
        <ErrorState title={copy.title} message={copy.body} action={refresh} />
      )}
      {BUILD_ID ? (
        <p className="page-load-error__build mono-text">
          {interpolate(copy.build, { id: BUILD_ID })}
        </p>
      ) : null}
    </div>
  );
}
