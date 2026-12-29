/**
 * "A new version is available" (#4466)
 *
 * A quiet strip under the top bar. It never takes focus and never reloads by
 * itself. The live region is always mounted, because a screen reader announces
 * only what appears inside a region it already knows.
 *
 * @module app/new-version
 */
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { BareIconButton, Button, ConfirmDialog, SyncIcon } from '@openlinker/ui';
import { compareVersions, isValidVersion } from '../../features/release-center/lib/compare-versions';
import { APP_VERSION } from '../../shared/config/app-version';
import { BUILD_ID } from '../../shared/config/build-id';
import { interpolate, useMessages } from '../../shared/i18n';
import { FullRefreshHelp } from './full-refresh-help';
import { hasUnsavedChanges, reloadIntoNewBuild } from './full-reload';
import { useNewVersion, useUnsavedChanges } from './use-new-version';

interface NewVersionBarProps {
  /** Keeps the bar away while the operator must not be disturbed (an open parcel). */
  held?: boolean;
}

export function NewVersionBar(props: NewVersionBarProps): ReactElement | null {
  // Dev and tests have no published build to compare with.
  return BUILD_ID ? <Bar {...props} /> : null;
}

/**
 * A rebuild can carry the same number and a rollback a lower one, and "new
 * version: v1.0.0" under v1.1.0 reads as a mistake.
 */
function isHigherVersion(version: string): boolean {
  return (
    isValidVersion(version) &&
    isValidVersion(APP_VERSION) &&
    compareVersions(version, APP_VERSION) > 0
  );
}

function Bar({ held = false }: NewVersionBarProps): ReactElement {
  const copy = useMessages('app').newVersion;
  const { pathname } = useLocation();
  const { build, dismiss } = useNewVersion(pathname);
  const shown = build !== null && !held;
  const unsaved = useUnsavedChanges(shown, pathname);
  const [asking, setAsking] = useState(false);
  const [reloading, setReloading] = useState(false);
  const host = useRef<HTMLDivElement | null>(null);

  // The bar is sticky, so everything placed under the top bar has to start below
  // it too: the page reads this height through `--shell-topbar-height`.
  useLayoutEffect(() => {
    const element = host.current;
    const shell = element?.parentElement;
    if (!element || !shell) return undefined;
    const observer = new ResizeObserver(() => {
      shell.style.setProperty('--new-version-h', `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--new-version-h');
    };
  }, []);

  const reload = (): void => {
    setReloading(true);
    void reloadIntoNewBuild();
  };
  const version = build && isHigherVersion(build.version) ? `v${build.version}` : null;

  return (
    <>
      <div ref={host} className="new-version" role="status">
        {shown ? (
          <div className="new-version__bar" data-testid="new-version-bar">
            <SyncIcon className="new-version__icon" />
            <p className="new-version__text">
              <strong>
                {version ? interpolate(copy.titleWithVersion, { version }) : copy.title}
              </strong>{' '}
              <span className="new-version__detail" data-unsaved={unsaved || undefined}>{unsaved ? copy.saveFirst : copy.detail}</span>
            </p>
            <FullRefreshHelp />
            <Button
              tone="secondary"
              className="button--sm new-version__refresh"
              disabled={reloading}
              onClick={() => {
                // Asked again here: the last read may be older than the last keystroke.
                if (hasUnsavedChanges()) setAsking(true);
                else reload();
              }}
            >
              {copy.refresh}
            </Button>
            <BareIconButton
              className="new-version__close"
              label={copy.close}
              title={copy.close}
              onClick={dismiss}
            />
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        tone="danger"
        initialFocus="cancel"
        title={copy.unsaved.title}
        description={copy.unsaved.body}
        cancelLabel={copy.unsaved.back}
        confirmLabel={copy.unsaved.refresh}
        isConfirming={reloading}
        onConfirm={reload}
      />
    </>
  );
}
