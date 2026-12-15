/**
 * ViewsBar
 *
 * The "Views" button of a list and the menu behind it: every built-in, shared
 * and personal view with its counter (toned for a built-in view that flags a
 * problem), plus per-view actions. Since #4557 there is no tab strip: views
 * live in this one menu next to Filters and Columns, so the top of a list holds
 * a single toolbar row. Presentational: the caller owns every decision.
 *
 * @module apps/web/src/features/saved-views/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate } from '../../../shared/i18n/interpolate';
import { useMessages } from '../../../shared/i18n/use-messages';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@openlinker/ui';
import type { ListView, ViewScope } from '../lib/saved-view.types';
import { ViewIcon } from './view-icons';

export interface ViewsBarProps {
  activeId: string;
  /** Every view, for the menu. */
  views: ListView[];
  defaultId: string;
  isAdmin: boolean;
  /** False on a list with built-in views only: no per-view menu, no "save as new". */
  customViews: boolean;
  onSelect: (id: string) => void;
  onSetDefault: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}

const GROUPS: Array<[ViewScope, 'builtIn' | 'shared' | 'mine']> = [
  ['system', 'builtIn'],
  ['shared', 'shared'],
  ['personal', 'mine'],
];

export function ViewsBar(props: ViewsBarProps): ReactElement {
  const copy = useMessages('saved-views').viewsBar;
  const { activeId, views, defaultId, isAdmin, customViews } = props;
  const [open, setOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<string | null>(null);

  const canEdit = (view: ListView): boolean =>
    view.scope === 'personal' || (view.scope === 'shared' && isAdmin);
  const groups = customViews ? GROUPS : GROUPS.slice(0, 1);
  // The label stays "Views" (the approved mockup); the name and title say which view is open.
  const activeName = views.find((view) => view.id === activeId)?.name ?? '';
  const needsAttention = views.some((view) => view.tone === 'error' && (view.count ?? 0) > 0);
  const triggerName = [
    interpolate(copy.triggerWithActive, { name: activeName }),
    needsAttention ? copy.triggerAttention : null,
  ]
    .filter(Boolean)
    .join('. ');

  const close = (): void => {
    setOpen(false);
    setRowMenu(null);
  };
  const run = (action: () => void): void => {
    action();
    close();
  };

  return (
    <div className="sv-views">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setRowMenu(null);
        }}
      >
        <PopoverTrigger asChild>
          <Button tone="ghost" className="button--sm" aria-label={triggerName} title={triggerName}>
            {copy.viewsButton}
            {needsAttention ? <span className="sv-views__dot" aria-hidden="true" /> : null}
            <ViewIcon name="down" size={11} />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="sv-menu"
          aria-label={copy.group}
          onEscapeKeyDown={(event) => {
            // The row's submenu is the top layer inside the menu: it closes first.
            if (rowMenu) {
              event.preventDefault();
              setRowMenu(null);
            }
          }}
        >
          {groups.map(([scope, labelKey]) => {
            const inGroup = views.filter((view) => view.scope === scope);
            return (
              <div key={scope}>
                <div className="sv-menu__label">{copy[labelKey]}</div>
                {inGroup.length === 0 ? <div className="sv-menu__note">{copy.none}</div> : null}
                {inGroup.map((view) => (
                  <div key={view.id} className="sv-vrow">
                    <button
                      type="button"
                      className="sv-reset sv-menu__item"
                      aria-current={view.id === activeId ? 'true' : undefined}
                      aria-label={
                        view.count !== undefined
                          ? interpolate(copy.itemWithCount, { name: view.name, count: view.count })
                          : undefined
                      }
                      onClick={() => run(() => props.onSelect(view.id))}
                    >
                      <span className="sv-menu__name">{view.name}</span>
                      {view.count !== undefined ? (
                        <span
                          className={[
                            'sv-menu__count',
                            view.tone === 'error' && view.count > 0 ? 'sv-menu__count--err' : '',
                            view.tone === 'warning' && view.count > 0 ? 'sv-menu__count--warn' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          {view.count}
                        </span>
                      ) : null}
                      {view.id === defaultId ? <span className="sv-hint">{copy.defaultBadge}</span> : null}
                    </button>
                    {customViews ? (
                      <button
                        type="button"
                        className="sv-reset sv-vrow__more"
                        aria-label={interpolate(copy.actionsFor, { name: view.name })}
                        aria-expanded={rowMenu === view.id}
                        onClick={() => setRowMenu(rowMenu === view.id ? null : view.id)}
                      >
                        <ViewIcon name="dots" />
                      </button>
                    ) : null}
                    {rowMenu === view.id ? (
                      <div className="sv-sub" role="menu" aria-label={view.name}>
                        {view.scope !== 'system' ? (
                          <button type="button" role="menuitem" className="sv-reset sv-menu__item" onClick={() => run(() => props.onSetDefault(view.id))}>
                            {view.id === defaultId ? copy.defaultForMe : copy.openByDefault}
                          </button>
                        ) : null}
                        <button type="button" role="menuitem" className="sv-reset sv-menu__item" onClick={() => run(() => props.onDuplicate(view.id))}>
                          {copy.duplicate}
                        </button>
                        {canEdit(view) ? (
                          <button type="button" role="menuitem" className="sv-reset sv-menu__item" onClick={() => run(() => props.onRename(view.id))}>
                            {copy.rename}
                          </button>
                        ) : null}
                        {canEdit(view) ? (
                          <button type="button" role="menuitem" className="sv-reset sv-menu__item sv-menu__item--danger" onClick={() => run(() => props.onDelete(view.id))}>
                            {copy.delete}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            );
          })}
          {customViews ? (
            <>
              <div className="sv-menu__sep" />
              <button type="button" className="sv-reset sv-menu__item" onClick={() => run(props.onNew)}>
                <ViewIcon name="plus" />
                <span className="sv-menu__name">{copy.saveNew}</span>
              </button>
            </>
          ) : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
