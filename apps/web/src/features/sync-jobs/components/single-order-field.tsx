/**
 * Single Order Field
 *
 * The "One order" scope of the sync dialog (#4458): a field for the order id,
 * named the way the platform names it, and one reserved slot below it that
 * shows what the source said. The slot keeps its height across states so the
 * dialog does not jump while the operator pastes.
 *
 * @module apps/web/src/features/sync-jobs/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, FormField, Input } from '@openlinker/ui';
import { interpolate, type Messages } from '../../../shared/i18n';
import type { OrderReferenceCopy } from '../../../shared/plugins';
import type { SingleOrderState } from '../lib/single-order-fetch';
import { SourceOrderPreview } from './source-order-preview';

type SingleOrderCopy = Messages['sync-jobs']['triggerSyncDialog']['singleOrder'];

interface SingleOrderFieldProps {
  value: string;
  onChange: (value: string) => void;
  state: SingleOrderState;
  platformName: string;
  orderReference: OrderReferenceCopy | undefined;
  copy: SingleOrderCopy;
  disabled?: boolean;
  onCheckAgain: () => void;
  onLeaveDialog: () => void;
}

export function SingleOrderField({
  value,
  onChange,
  state,
  platformName,
  orderReference,
  copy,
  disabled = false,
  onCheckAgain,
  onLeaveDialog,
}: SingleOrderFieldProps): ReactElement {
  const platform = { platform: platformName };
  return (
    <>
      <FormField
        label={orderReference?.label ?? interpolate(copy.referenceLabel, platform)}
        name="sourceOrderReference"
        description={orderReference?.hint ?? interpolate(copy.referenceHint, platform)}
        error={state.kind === 'notFound' ? interpolate(copy.notFound, platform) : undefined}
      >
        <Input
          className="mono-text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={orderReference?.example}
          invalid={state.kind === 'notFound'}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
        />
      </FormField>
      <div className="single-order__slot" aria-live="polite">
        {state.kind === 'empty' ? (
          <p className="single-order__hint">{interpolate(copy.emptyHint, platform)}</p>
        ) : null}
        {state.kind === 'checking' ? (
          <p className="single-order__status" role="status">
            <span className="single-order__spin" aria-hidden />
            {interpolate(copy.checking, platform)}
          </p>
        ) : null}
        {state.kind === 'lookupFailed' ? (
          <Alert
            tone="warning"
            density="compact"
            title={interpolate(copy.lookupFailedTitle, platform)}
            action={
              <Button tone="secondary" onClick={onCheckAgain} disabled={disabled}>
                {copy.checkAgain}
              </Button>
            }
          >
            {copy.lookupFailedBody}
          </Alert>
        ) : null}
        {state.kind === 'inProgress' ? (
          <>
            <Alert
              tone="info"
              density="compact"
              title={copy.inProgressTitle}
              action={
                <Link
                  className="button button--secondary"
                  to={`/jobs-logs/${encodeURIComponent(state.preview.activeJobId ?? '')}`}
                  onClick={onLeaveDialog}
                >
                  {copy.viewJob}
                </Link>
              }
            >
              {copy.inProgressBody}
            </Alert>
            <SourceOrderPreview preview={state.preview} platformName={platformName} copy={copy} compact />
          </>
        ) : null}
        {state.kind === 'ready' ? (
          <SourceOrderPreview
            preview={state.preview}
            platformName={platformName}
            copy={copy}
            onOpenOrder={onLeaveDialog}
          />
        ) : null}
      </div>
    </>
  );
}
