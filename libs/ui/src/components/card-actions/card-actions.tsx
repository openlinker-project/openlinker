/**
 * CardActions
 *
 * The action row of a status card: a primary, quiet and danger button style,
 * and an overflow menu for the rest. A disabled action keeps its place and
 * carries its reason as the title, so a person can see the action exists and
 * why it cannot run yet. Renders nothing when there is nothing to offer.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../dropdown-menu/dropdown-menu';
import { MoreIcon } from '../icons/icons';

export interface CardAction {
  key: string;
  label: string;
  tone?: 'primary' | 'quiet' | 'danger';
  icon?: ReactNode;
  /** Present when the action cannot run; shown as the button's title. */
  disabledReason?: string;
  onClick?: () => void;
}

export interface CardOverflowAction {
  key: string;
  label: string;
  onClick: () => void;
}

export interface CardActionsProps {
  actions: readonly CardAction[];
  overflow?: readonly CardOverflowAction[];
  moreLabel: string;
}

export function CardActions({ actions, overflow = [], moreLabel }: CardActionsProps): ReactElement | null {
  if (actions.length === 0 && overflow.length === 0) return null;
  return (
    <div className="card-actions">
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          title={action.disabledReason}
          disabled={action.disabledReason !== undefined}
          onClick={action.onClick}
          className={`card-actions__btn card-actions__btn--${action.tone ?? 'quiet'}`}
        >
          {action.icon}
          {action.label}
        </button>
      ))}
      {overflow.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="card-actions__more" aria-label={moreLabel}>
              <MoreIcon size={16} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="card-actions__menu">
            {overflow.map((item) => (
              <DropdownMenuItem key={item.key} onSelect={item.onClick}>
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
