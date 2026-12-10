/**
 * Missing permission banner (#4459)
 *
 * When a recent job on the connection was refused for a permission the
 * platform withholds, the connection says so above its summary and names the
 * area, instead of leaving it to dead jobs. The fix is one check that lists
 * every missing permission at once, on the Actions tab.
 *
 * @module apps/web/src/features/connections/components
 */
import type { ReactElement } from 'react';
import { Alert, Button } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useConnectionDiagnosticsQuery } from '../hooks/use-connection-diagnostics-query';
import { missingPermissionOf } from '../lib/error-remedy';

/** The permission the most recent refused job named, or null. */
export function useRecentMissingPermission(connectionId: string): { label: string; code: string } | null {
  const diagnostics = useConnectionDiagnosticsQuery(connectionId);
  for (const message of diagnostics.data?.recentErrors ?? []) {
    const found = missingPermissionOf(message);
    if (found) return found;
  }
  return null;
}

export interface MissingPermissionBannerProps {
  connectionId: string;
  platformName: string;
  onCheck: () => void;
}

export function MissingPermissionBanner({
  connectionId,
  platformName,
  onCheck,
}: MissingPermissionBannerProps): ReactElement | null {
  const copy = useMessages('connections').connectionDetailPage.missingPermissionBanner;
  const missing = useRecentMissingPermission(connectionId);
  if (missing === null) return null;
  return (
    <Alert
      tone="warning"
      title={copy.title}
      action={<Button onClick={onCheck}>{copy.check}</Button>}
      data-testid="missing-permission-banner"
    >
      {interpolate(copy.body, { platform: platformName, label: missing.label })}
    </Alert>
  );
}
