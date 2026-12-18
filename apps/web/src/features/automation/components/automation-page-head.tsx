/**
 * The head of an automations page (#4396)
 *
 * Title, one-line description and the page actions, laid out as the design has
 * them: text on the left, actions aligned to the bottom edge on the right. Not
 * `PageLayout`, whose eyebrow-plus-title block is a different composition.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement, ReactNode } from 'react';

export interface AutomationPageHeadProps {
  title: string;
  description?: string;
  /** A small line above the title (the event's mode on its own page). */
  eyebrow?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}

export function AutomationPageHead({
  title,
  description,
  eyebrow,
  actions,
  children,
}: AutomationPageHeadProps): ReactElement {
  return (
    <header className="auto-page__head">
      <div>
        {eyebrow}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
        {children}
      </div>
      {actions}
    </header>
  );
}
