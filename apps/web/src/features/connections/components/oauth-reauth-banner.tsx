/**
 * OAuth Re-auth Banner (#4569)
 *
 * The connection-page banner for an OAuth connection that needs its owner to
 * log in at the provider again. One button starts the login; the operator
 * returns to this page, so the banner's last line carries what happened on
 * the way back (another account, a cancelled login, a failed start) instead of
 * a second banner. Who cannot edit connections sees the banner and is told who
 * can, without the button.
 *
 * @module features/connections/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Alert, Button, ErrorIcon, InfoIcon, type AlertTone } from '@openlinker/ui';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useDemoMode } from '../../system';
import type { Connection } from '../api/connections.types';
import { useOAuthReauth, type OAuthReauthTarget } from '../hooks/use-oauth-reauth';
import { readOAuthReauthReturn } from '../lib/oauth-reauth-return';

interface OAuthReauthBannerProps {
  connection: Connection;
  tone?: AlertTone;
  /** Overrides for a banner that is not about a rejected login (a restored connection, #3657). */
  title?: string;
  body?: string;
  /**
   * `enter-credentials` opens the app-credentials dialog from the button
   * instead of trying the stored pair first, for a connection known to have
   * none (a restored archive).
   */
  startMode?: 'stored' | 'enter-credentials';
}

type Foot = { kind: 'muted' | 'error' | 'info'; text: string } | null;

export function OAuthReauthBanner({
  connection,
  tone = 'warning',
  title,
  body,
  startMode = 'stored',
}: OAuthReauthBannerProps): ReactElement | null {
  const controls = useOAuthReauth(connection);
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const copy = useMessages('connections').oauthReauth;
  const location = useLocation();
  const navigate = useNavigate();
  // Read once, then drop it from history: a reload must not repeat an outcome that already happened.
  const [returned] = useState(() => readOAuthReauthReturn(location.state));
  useEffect(() => {
    if (readOAuthReauthReturn(location.state) === null) return;
    void navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null });
  }, [location, navigate]);

  if (!controls) return null;
  const params = { platform: controls.platformLabel };

  let foot: Foot = null;
  if (!write.visible) foot = { kind: 'muted', text: copy.viewer };
  else if (controls.starting) foot = { kind: 'muted', text: interpolate(copy.openingHint, params) };
  else if (controls.startError) {
    foot = { kind: 'error', text: interpolate(copy.startFailed, { ...params, message: controls.startError }) };
  } else if (returned?.outcome === 'account-mismatch') {
    foot = { kind: 'error', text: interpolate(copy.outcome.accountMismatch, params) };
  } else if (returned?.outcome === 'cancelled') foot = { kind: 'info', text: copy.outcome.cancelled };
  else if (returned?.outcome === 'failed') {
    foot = { kind: 'error', text: interpolate(copy.outcome.failed, { message: returned.message ?? '' }) };
  }
  const retry = Boolean(returned) || Boolean(controls.startError);

  return (
    <Alert
      tone={tone}
      title={title ?? interpolate(copy.title, params)}
      action={
        write.visible ? (
          <Button
            type="button"
            tone="primary"
            className="oauth-reauth__start"
            disabled={controls.starting || write.demoReadOnly}
            aria-busy={controls.starting || undefined}
            onClick={startMode === 'enter-credentials' ? (): void => controls.enterCredentials('missing') : controls.start}
          >
            {controls.starting ? (
              <>
                <span className="button__spinner" aria-hidden="true" />
                {interpolate(copy.opening, params)}
              </>
            ) : retry ? (
              copy.signInRetry
            ) : (
              interpolate(copy.signIn, params)
            )}
          </Button>
        ) : undefined
      }
    >
      <span className="oauth-reauth__body">{body ?? interpolate(copy.body, params)}</span>
      <span className="oauth-reauth__foot" aria-live="polite">
        {foot ? (
          <span className={`oauth-reauth__outcome oauth-reauth__outcome--${foot.kind}`}>
            {foot.kind === 'error' ? <ErrorIcon size={15} aria-hidden="true" /> : null}
            {foot.kind === 'info' ? <InfoIcon size={15} aria-hidden="true" /> : null}
            <span>{foot.text}</span>
          </span>
        ) : (
          <button
            type="button"
            className="oauth-reauth__rotate"
            disabled={write.demoReadOnly}
            onClick={() => controls.enterCredentials()}
          >
            {copy.rotate}
          </button>
        )}
      </span>
      {controls.dialog}
    </Alert>
  );
}

/** The same start as a text link inside a sentence, for the order-import panel. */
export function OAuthReauthLink({ connection, label }: { connection: OAuthReauthTarget; label: string }): ReactElement | null {
  const controls = useOAuthReauth(connection);
  const copy = useMessages('connections').oauthReauth;
  if (!controls) return null;
  const params = { platform: controls.platformLabel };
  return (
    <>
      <button
        type="button"
        className="oauth-reauth__link"
        disabled={controls.starting}
        aria-busy={controls.starting || undefined}
        onClick={controls.start}
      >
        {controls.starting ? interpolate(copy.opening, params) : label}
      </button>
      {controls.startError ? (
        <span className="oauth-reauth__inline-error" role="alert">
          {' '}
          {interpolate(copy.startFailed, { ...params, message: controls.startError })}
        </span>
      ) : null}
      {controls.dialog}
    </>
  );
}
