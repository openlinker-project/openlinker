/**
 * Callout
 *
 * One block that says what a state means and what to do about it. Tones follow
 * the status family; only `err` is announced (`role="alert"`), because a callout
 * that is simply information must not interrupt a screen reader. `spinner` swaps
 * the icon for a spinner while something is still being waited for.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { InfoIcon } from '../icons/icons';

export interface CalloutProps {
  tone: 'ok' | 'wait' | 'warn' | 'err' | 'off';
  title?: ReactNode;
  children?: ReactNode;
  spinner?: boolean;
}

export function Callout({ tone, title, children, spinner = false }: CalloutProps): ReactElement {
  return (
    <div className={`callout callout--${tone}`} role={tone === 'err' ? 'alert' : undefined}>
      {spinner ? (
        <span className="callout__spinner" aria-hidden="true" />
      ) : (
        <InfoIcon size={15} />
      )}
      <div>
        {title !== undefined && title !== null ? <b>{title}</b> : null}
        {children !== undefined && children !== null ? (
          <div className="callout__body">{children}</div>
        ) : null}
      </div>
    </div>
  );
}
