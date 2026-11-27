/**
 * Preview of the settings on recent orders (#2729)
 *
 * Runs the DRAFT values from the form against the connection's most recent
 * orders and says which would get a label and which would be refused, before
 * anything is saved. It is driven by the parent's current form values, so what
 * is previewed is exactly what Save would write.
 *
 * Reports its own states rather than hiding them: a failed run, an unreadable
 * response (never rendered as "nothing to preview") and an empty result.
 *
 * @module apps/web/src/features/auto-dispatch/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { Alert, Button, StatusBadge } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { AutoDispatchPreview, AutoDispatchPreviewItem } from '../api/auto-dispatch.types';

export interface AutoDispatchPreviewPanelProps {
  readonly onRun: () => void;
  readonly running: boolean;
  /** Disabled while the form holds a value that cannot be previewed (it is invalid). */
  readonly disabled: boolean;
  readonly error: Error | null;
  /** `undefined` before the first run; `null` when the response could not be read. */
  readonly result: AutoDispatchPreview | null | undefined;
}

export function AutoDispatchPreviewPanel(props: AutoDispatchPreviewPanelProps): ReactElement {
  const copy = useMessages('auto-dispatch').preview;
  const format = useFormat();
  let body: ReactElement | null = null;

  const describeParcel = (item: AutoDispatchPreviewItem): string =>
    interpolate(copy.parcel, {
      weight:
        item.weightGrams === null
          ? copy.none
          : interpolate(copy.weightValue, { grams: format.number(item.weightGrams) }),
      template: item.template ?? copy.none,
      box:
        item.dimensions === null
          ? copy.none
          : interpolate(copy.boxValue, {
              length: format.number(item.dimensions.length),
              width: format.number(item.dimensions.width),
              height: format.number(item.dimensions.height),
            }),
    });

  if (props.error !== null) {
    body = (
      <Alert tone="error" title={copy.failedTitle}>
        {describeApiError(props.error, 'auto-dispatch')}
      </Alert>
    );
  } else if (props.result === null) {
    body = (
      <Alert tone="warning" title={copy.failedTitle}>
        {copy.unreadable}
      </Alert>
    );
  } else if (props.result !== undefined && props.result.items.length === 0) {
    body = <p className="auto-dispatch__help">{copy.empty}</p>;
  } else if (props.result !== undefined) {
    const refused = props.result.items.filter((item) => item.refusal !== null).length;
    body = (
      <>
        <p className="auto-dispatch__bucket-title" data-testid="auto-dispatch-preview-summary">
          {interpolate(copy.summary, {
            labelled: format.number(props.result.items.length - refused),
            refused: format.number(refused),
          })}
        </p>
        <ul className="auto-dispatch__list">
          {props.result.items.map((item) => (
            <li className="auto-dispatch__row" key={item.workId} data-testid="auto-dispatch-preview-row">
              <div className="auto-dispatch__row-main">
                <p className="auto-dispatch__row-reason">
                  <Link to={`/orders/${encodeURIComponent(item.orderId)}`}>{item.orderId}</Link>
                </p>
                <p className="auto-dispatch__row-meta">
                  {item.refusal === null
                    ? describeParcel(item)
                    : copy.reasons[item.refusal]}
                </p>
              </div>
              <StatusBadge tone={item.refusal === null ? 'success' : 'warning'} compact withDot>
                {item.refusal === null ? copy.wouldLabel : copy.refused}
              </StatusBadge>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <section className="auto-dispatch__block" data-testid="auto-dispatch-preview">
      <h3 className="auto-dispatch__block-title">{copy.title}</h3>
      <p className="auto-dispatch__help">{copy.help}</p>
      <div>
        <Button
          type="button"
          tone="secondary"
          data-testid="btn-auto-dispatch-preview"
          disabled={props.running || props.disabled}
          onClick={props.onRun}
        >
          {props.running ? copy.running : copy.run}
        </Button>
      </div>
      <div aria-live="polite">{body}</div>
    </section>
  );
}
