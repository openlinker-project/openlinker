import type { ReactElement } from 'react';
import { env } from '../config/env';
import { APP_VERSION } from '../config/app-version';
import { getLocale } from '../i18n/active-locale';
import { useMessages } from '../i18n/use-messages';
import { interpolate } from '../i18n/interpolate';
import { messagesIn } from '../i18n/messages';

type EnvironmentTone = 'info' | 'neutral' | 'review' | 'success' | 'warning';

export interface EnvironmentMeta {
  label: string;
  shortLabel: string;
  /** Full word for screen readers when the visible label is abbreviated. */
  accessibleLabel?: string;
  tone: EnvironmentTone;
}

function toReadableLabel(value: string): string {
  return value
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getEnvironmentMeta(appEnv: string): EnvironmentMeta {
  // Names are identical in both languages (see the `ui` namespace), so the active
  // language is read only to satisfy the copy lookup.
  const copy = messagesIn('ui', getLocale()).environment.names;
  const normalized = appEnv.trim().toLowerCase();

  switch (normalized) {
    case 'dev':
    case 'development':
    case 'local':
    case 'test':
      return {
        label: copy.developmentShort,
        shortLabel: copy.developmentShort,
        accessibleLabel: copy.development,
        tone: 'info',
      };
    case 'stage':
    case 'staging':
    case 'qa':
    case 'uat':
      return {
        label: copy.staging,
        shortLabel: copy.stagingShort,
        tone: 'warning',
      };
    case 'demo':
      return {
        label: copy.demo,
        shortLabel: copy.demo,
        tone: 'review',
      };
    case 'preview':
      return {
        label: copy.preview,
        shortLabel: copy.previewShort,
        tone: 'review',
      };
    case 'prod':
    case 'production':
      return {
        label: copy.production,
        shortLabel: copy.productionShort,
        tone: 'success',
      };
    default: {
      const label = toReadableLabel(appEnv) || copy.custom;

      return {
        label,
        shortLabel: label.slice(0, 4),
        tone: 'neutral',
      };
    }
  }
}

interface EnvironmentBadgeProps {
  appEnv?: string;
  compact?: boolean;
  /** Release version, revealed beside the environment label on hover/focus, e.g. `"0.10.0"`. */
  version?: string;
  className?: string;
}

export function EnvironmentBadge({
  appEnv = env.VITE_APP_ENV,
  compact = false,
  version = APP_VERSION,
  className = '',
}: EnvironmentBadgeProps): ReactElement {
  const copy = useMessages('ui').environment;
  const environment = getEnvironmentMeta(appEnv);
  const classes = [
    'context-chip',
    `context-chip--${environment.tone}`,
    version ? 'environment-badge--reveal' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const label = compact ? environment.shortLabel : environment.label;
  const spokenName = environment.accessibleLabel ?? environment.label;
  const ariaLabel = version
    ? interpolate(copy.ariaLabelVersion, { env: spokenName, version })
    : interpolate(copy.ariaLabel, { env: spokenName });

  return (
    // `role="img"` is what makes the aria-label valid (a bare span is the generic
    // role, which ARIA forbids labelling). `title` gives touch and mouse users the
    // version the hover/focus reveal shows only to pointer and keyboard users.
    <span
      className={classes}
      role="img"
      aria-label={ariaLabel}
      title={version ? ariaLabel : undefined}
      tabIndex={version ? 0 : undefined}
    >
      <span className="environment-badge__env">{label}</span>
      {/* An empty APP_VERSION means the build-time inject never ran — omit
          the line rather than render a fake-looking "v0.0.0". */}
      {version ? (
        <span className="environment-badge__version-clip">
          <span className="environment-badge__version">
            {interpolate(copy.version, { version })}
          </span>
        </span>
      ) : null}
    </span>
  );
}
