/**
 * Help page (#4563)
 *
 * One place that lists every guide the app has. Each card opens the real guide
 * drawer in place (same copy, same drawer as on its page) and links to the page
 * it explains. The guides for the page the operator came from (`?from=`, else
 * the last page visited) come first.
 *
 * @module pages/help
 */
import { useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Input, PageLayout } from '@openlinker/ui';
import { interpolate, useMessages } from '../../shared/i18n';
import { GuideShortcutOff } from '../../shared/ui/guide-drawer';
import { useLastVisitedPath } from '../../shared/lib/last-visited-path';
import { arrangeHelpEntries } from './help-guides';
import { HelpCard, useHelpEntries } from './help-entries';

export function HelpPage(): ReactElement {
  const app = useMessages('app');
  const copy = app.help;
  const pages = app.pages;
  const [params] = useSearchParams();
  const lastVisited = useLastVisitedPath();
  const from = params.get('from') ?? lastVisited;
  const [query, setQuery] = useState('');
  const { entries, stockGuide } = useHelpEntries();

  const { here, groups } = arrangeHelpEntries(entries, query, from);
  const nothing = here.length === 0 && groups.length === 0;

  return (
    <PageLayout title={pages.help}>
      <GuideShortcutOff>
        <div className="help-page">
          <div className="help-page__search">
            <Input
              type="search"
              aria-label={copy.searchLabel}
              placeholder={copy.searchPlaceholder}
              value={query}
              data-testid="help-search"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {here.length > 0 ? (
            <section className="help-page__group help-page__group--here" aria-labelledby="help-group-here" data-testid="help-group-here">
              <h2 id="help-group-here">{interpolate(copy.forPage, { page: here[0]?.page.label ?? '' })}</h2>
              <div className="help-page__grid">
                {here.map((e) => (
                  <HelpCard key={e.id} entry={e} openLabel={copy.open} />
                ))}
              </div>
            </section>
          ) : null}
          {groups.map((group) => (
            <section key={group.area} className="help-page__group" aria-labelledby={`help-group-${group.area}`}>
              <h2 id={`help-group-${group.area}`}>{copy.areas[group.area]}</h2>
              <div className="help-page__grid">
                {group.entries.map((e) => (
                  <HelpCard key={e.id} entry={e} openLabel={copy.open} />
                ))}
              </div>
            </section>
          ))}
          {nothing ? <p className="help-page__empty">{interpolate(copy.empty, { query })}</p> : null}
        </div>
      </GuideShortcutOff>
      {stockGuide}
    </PageLayout>
  );
}
