/**
 * Connection test result line (#4459)
 *
 * One line under "Check connection" that stays until the next test, in place
 * of a toast that vanished. It says what the test found in a few words; the
 * details open from a mark, the same hover-card family the pack bench and the
 * listing wizard use:
 *
 * - an error mark with a count: every permission the platform withholds, at
 *   once, with "Check again";
 * - a warning mark: optional permissions whose absence only limits the
 *   connection;
 * - an info mark: what the platform does not let us check before first use,
 *   each with a generic hint.
 *
 * @module apps/web/src/features/connections/components
 */
import type { ReactElement, ReactNode } from 'react';
import {
  Button,
  CheckIcon,
  ErrorIcon,
  ErrorPopoverTooltip,
  IconWithOnHoverPopoverTooltip,
  InfoIcon,
  PopoverCard,
  WarningIcon,
  WarningPopoverTooltip,
} from '@openlinker/ui';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { PlatformContribution } from '../../../shared/plugins';
import type {
  ConnectionPermissionReport,
  ConnectionTestResult,
  PermissionFinding,
} from '../api/connections.types';
import { describeConnectionTestFailure } from '../lib/describe-connection-test-failure';

export type ConnectionTestLineState =
  | { kind: 'checking' }
  | { kind: 'result'; result: ConnectionTestResult }
  | { kind: 'error'; message: string };

export interface ConnectionTestResultLineProps {
  state: ConnectionTestLineState;
  /** The platform's display name, for the hints ("Shoper does not show..."). */
  platformName: string;
  /** The platform's own sentence for a failure (`PlatformContribution.describeTestFailure`). */
  describeFailure?: PlatformContribution['describeTestFailure'];
  onRecheck: () => void;
}

export function ConnectionTestResultLine({
  state,
  platformName,
  describeFailure,
  onRecheck,
}: ConnectionTestResultLineProps): ReactElement {
  const copy = useMessages('connections').connectionTestResult;
  const format = useFormat();

  if (state.kind === 'checking') {
    return (
      <p className="conn-test-line is-busy" aria-live="polite" aria-busy="true" data-testid="connection-test-line">
        <span className="conn-test-line__spin" aria-hidden="true" />
        <span className="conn-test-line__body">{copy.checking}</span>
      </p>
    );
  }

  if (state.kind === 'error') {
    return (
      <p className="conn-test-line is-bad" aria-live="polite" data-testid="connection-test-line">
        <span className="conn-test-line__mark" aria-hidden="true"><ErrorIcon size={15} /></span>
        <span className="conn-test-line__body">
          <strong>{interpolate(copy.lead, { title: copy.failedTitle })}</strong> {state.message}
        </span>
      </p>
    );
  }

  const { result } = state;
  const report = result.permissions;
  const time = interpolate(copy.latency, { ms: format.number(result.latencyMs) });

  if (report && report.missing.length > 0) {
    return (
      <MissingLine
        report={report}
        platformName={platformName}
        advice={describeFailure?.(result) ?? null}
        time={time}
        onRecheck={onRecheck}
      />
    );
  }

  if (!result.success) {
    return (
      <p className="conn-test-line is-bad" aria-live="polite" data-testid="connection-test-line">
        <span className="conn-test-line__mark" aria-hidden="true"><ErrorIcon size={15} /></span>
        <span className="conn-test-line__body">
          <strong className="conn-test-line__lead">{interpolate(copy.lead, { title: copy.failedTitle })}</strong>{' '}
          {describeFailure?.(result) ?? describeConnectionTestFailure(result)}
        </span>
      </p>
    );
  }

  const keyOnly = report?.unchecked.some((u) => u.kind === 'key-permissions') ?? false;
  const text = report === undefined
    ? interpolate(copy.okPlain, { ms: format.number(result.latencyMs) })
    : keyOnly
      ? interpolate(copy.okKeyOnly, { platform: platformName })
      : copy.okAll;
  return (
    <p className="conn-test-line is-ok" aria-live="polite" data-testid="connection-test-line">
      <span className="conn-test-line__ok" aria-hidden="true"><CheckIcon size={14} /></span>
      <span className="conn-test-line__body">
        <span>{text}</span>
        {report ? <OptionalMark report={report} /> : null}
        {report ? <UncheckedMark report={report} platformName={platformName} /> : null}
        {report ? <span className="conn-test-line__time">{time}</span> : null}
      </span>
    </p>
  );
}

function MissingLine({
  report,
  platformName,
  advice,
  time,
  onRecheck,
}: {
  report: ConnectionPermissionReport;
  platformName: string;
  advice: string | null;
  time: string;
  onRecheck: () => void;
}): ReactElement {
  const copy = useMessages('connections').connectionTestResult;
  const capabilityLabel = useMessages('connections').capabilityLabel as Record<string, string | undefined>;
  const plural = usePlural();
  const title = plural(report.missing.length, copy.missingTitle);
  const capabilities = [...new Set(report.missing.map((m) => m.capability).filter((c): c is string => !!c))]
    .map((c) => capabilityLabel[c] ?? c)
    .join(', ');
  return (
    <p className="conn-test-line is-bad" aria-live="polite" data-testid="connection-test-line">
      <ErrorPopoverTooltip count={report.missing.length} label={title} width={380} align="start">
        {(panel) => (
          <PopoverCard
            icon={<ErrorIcon />}
            tone="error"
            title={title}
            summary={interpolate(copy.missingSummary, { platform: platformName })}
            items={report.missing.map((m) => <FindingItem key={`${m.code}-${m.access}`} finding={m} />)}
          >
            <div className="conn-test-line__actions">
              <Button
                tone="secondary"
                className="button--sm"
                onClick={() => {
                  panel.close();
                  onRecheck();
                }}
              >
                {copy.recheck}
              </Button>
            </div>
          </PopoverCard>
        )}
      </ErrorPopoverTooltip>
      <span className="conn-test-line__body">
        <strong className="conn-test-line__lead">{interpolate(copy.lead, { title })}</strong>
        {capabilities ? <span> {interpolate(copy.missingConsequence, { capabilities })}</span> : null}
        {advice !== null ? <span> {advice}</span> : null}
        <OptionalMark report={report} />
        <UncheckedMark report={report} platformName={platformName} />
        <span className="conn-test-line__time">{time}</span>
      </span>
    </p>
  );
}

function FindingItem({ finding }: { finding: PermissionFinding }): ReactElement {
  const copy = useMessages('connections').connectionTestResult;
  const capabilityLabel = useMessages('connections').capabilityLabel as Record<string, string | undefined>;
  const detail: ReactNode[] = [copy.access[finding.access]];
  if (finding.capability) {
    detail.push(interpolate(copy.neededBy, { capability: capabilityLabel[finding.capability] ?? finding.capability }));
  }
  return (
    <span className="conn-test-finding">
      <strong>{finding.label}</strong>
      <span className="conn-test-finding__detail">{detail.join(', ')}</span>
      {finding.code !== finding.label ? <code>{finding.code}</code> : null}
    </span>
  );
}

function OptionalMark({ report }: { report: ConnectionPermissionReport }): ReactElement | null {
  const copy = useMessages('connections').connectionTestResult;
  const plural = usePlural();
  if (report.optional.length === 0) return null;
  const label = plural(report.optional.length, copy.optionalLabel);
  return (
    <WarningPopoverTooltip count={report.optional.length} label={label} width={340} align="start">
      <PopoverCard
        icon={<WarningIcon />}
        tone="warning"
        title={copy.optionalTitle}
        summary={copy.optionalSummary}
        items={report.optional.map((m) => <FindingItem key={`${m.code}-${m.access}`} finding={m} />)}
      />
    </WarningPopoverTooltip>
  );
}

function UncheckedMark({
  report,
  platformName,
}: {
  report: ConnectionPermissionReport;
  platformName: string;
}): ReactElement | null {
  const copy = useMessages('connections').connectionTestResult;
  const plural = usePlural();
  if (report.unchecked.length === 0) return null;
  const label = plural(report.unchecked.length, copy.uncheckedLabel);
  return (
    <IconWithOnHoverPopoverTooltip
      icon={<InfoIcon />}
      tone="info"
      label={label}
      count={report.unchecked.length}
      width={360}
      align="start"
    >
      <PopoverCard
        icon={<InfoIcon />}
        tone="info"
        title={copy.uncheckedTitle}
        summary={interpolate(copy.uncheckedSummary, { platform: platformName })}
        items={report.unchecked.map((u, i) => {
          const kind = copy.unchecked[u.kind];
          return (
            <span key={`${u.kind}-${String(i)}`} className="conn-test-finding">
              <strong>{u.label ?? kind.name}</strong>
              <span className="conn-test-finding__detail">{interpolate(kind.hint, { platform: platformName })}</span>
            </span>
          );
        })}
        footer={copy.uncheckedFooter}
      />
    </IconWithOnHoverPopoverTooltip>
  );
}
