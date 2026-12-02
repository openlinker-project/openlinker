/**
 * CategorySearchResults (#2075)
 *
 * Flat result list for a whole-tree category search — the sibling surface to
 * `CategoryTreeBrowser`, shown INSTEAD of the tree while a query is active.
 *
 * ## Why a separate primitive rather than a mode on CategoryTreeBrowser
 *
 * Only one of the three pickers that need search actually uses that primitive;
 * the two bulk modals hand-roll their own lists. A "results mode" there would
 * have served one surface and left the other two needing this component
 * anyway. The shapes also differ structurally rather than by degree: a result
 * list has no breadcrumb navigation, no drill-in, and no `onNavigate` — and
 * the tree primitive's documented `key`-remount breadcrumb-reset contract is
 * precisely the state a search must bypass.
 *
 * ## Why each row carries a breadcrumb
 *
 * A hit can come from anywhere in the tree. The operator has not drilled to it,
 * so "Buty" alone is unintelligible — `Moda › Buty damskie › Buty` is not. The
 * backend derives the path per hit for exactly this reason (ADR-037).
 *
 * Domain-agnostic like its sibling: the node shape is declared locally so
 * `shared/ui/` imports nothing from `features/` (frontend-architecture.md
 * §Dependency Rules; ESLint enforces it).
 *
 * @module apps/web/src/shared/ui
 */
import { forwardRef } from 'react';
import { describeApiError } from '../api/describe-api-error';
import { Button } from '@openlinker/ui';
import { LoadingState, ErrorState, EmptyState } from './feedback-state';
import { useMessages } from '../i18n/use-messages';
import { interpolate } from '../i18n/interpolate';
import { usePlural } from '../i18n/use-plural';

/**
 * Minimal hit shape. Structurally compatible with `CategorySearchHit` from
 * `features/mappings`, but defined here to keep `shared/` feature-free.
 */
export interface CategorySearchResultHit {
  id: string;
  name: string;
  leaf: boolean;
  /** Root -> leaf, inclusive of the hit itself. */
  path: readonly { id: string; name: string }[];
}

export interface CategorySearchResultsProps {
  /** Hits for the active query; `undefined` while the consumer's query loads. */
  hits: readonly CategorySearchResultHit[] | undefined;
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (hit: CategorySearchResultHit) => void;
  /**
   * Which hits are selectable. Marketplace pickers pass `(h) => h.leaf` (an
   * offer must sit on a leaf); the shop picker passes `() => true` (a product
   * may sit in any node — ADR-024).
   */
  canSelect: (hit: CategorySearchResultHit) => boolean;
  /** Highlights the currently-chosen category if it appears in the results. */
  selectedId?: string | null;
  /**
   * Which empty state to render. Both arrive as an empty array, so the caller —
   * which knows what its browse half reads — must say which it is. Conflating
   * them would surface the read model's staleness as a broken search, the exact
   * confusion #2075 exists to remove.
   *
   * - `'not-synced'` — the scope demonstrably has no rows (browse is empty too).
   * - `'no-matches'` — the tree is populated FROM THE SAME STORE the search
   *   reads, so an empty result really is "nothing matched".
   *
   * A third `'indeterminate'` value existed between #2075 and #2085, for the
   * shop picker whose two halves read different stores. #2085 put both on the
   * projection, so no caller can be in that position any more. Note the
   * property that makes this sound is *shared store*, not *completeness*: a
   * half-synced scope is equally incomplete on both sides, so the operator can
   * never see a node by drilling that search then denies.
   */
  emptyReason: 'no-matches' | 'not-synced';
  /** Echoed in the no-matches copy so the operator sees what was searched. */
  query: string;
  disabled?: boolean;
  /** Merged onto the list root, never replacing the base class. */
  className?: string;
  /**
   * `id` for the results `<ul>`, so the caller's search input can point at it
   * with `aria-controls`. Deliberately just that: real `<button>`s keep native
   * Tab order here, so this is not a combobox and `aria-activedescendant`
   * would misdescribe it.
   */
  listId?: string;
}

export const CategorySearchResults = forwardRef<HTMLUListElement, CategorySearchResultsProps>(
  function CategorySearchResults(
    {
      hits,
      isLoading,
      error,
      onRetry,
      onSelect,
      canSelect,
      selectedId = null,
      emptyReason,
      query,
      disabled = false,
      className = '',
      listId,
    },
    ref
  ) {
    const copy = useMessages('ui').categorySearch;
    const common = useMessages('ui').common;
    const plural = usePlural();
    if (isLoading) {
      return (
        <LoadingState
          liveRegion="off"
          title={copy.searchingTitle}
          message={copy.searchingMessage}
        />
      );
    }

    if (error) {
      return (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(error, 'ui')}
          action={<Button onClick={onRetry}>{common.retry}</Button>}
        />
      );
    }

    const results = hits ?? [];

    if (results.length === 0) {
      if (emptyReason === 'not-synced') {
        return (
          <EmptyState
            liveRegion="off"
            title={copy.unsyncedTitle}
            message={copy.unsyncedMessage}
          />
        );
      }

      return (
        <EmptyState
          liveRegion="off"
          title={copy.noMatchTitle}
          message={interpolate(copy.noMatchMessage, { query: query.trim() })}
        />
      );
    }

    return (
      <>
        {/* Results arrive asynchronously as the operator types and replace the
            tree in place, so without this a screen-reader user gets no signal
            that anything happened. The drill-down path does not need it — there
            the user initiated a navigation and focus moves — which is why the
            feedback states above keep `liveRegion="off"`. */}
        <p className="sr-only" role="status" aria-live="polite">
          {plural(results.length, copy.found)}
        </p>
        <ul
          ref={ref}
          id={listId}
          className={['category-search-results', className].filter(Boolean).join(' ')}
          role="list"
        >
          {results.map((hit) => {
            const selectable = canSelect(hit);
            const isCurrent = hit.id === selectedId;
            // Ancestors only — the hit's own name is already the row heading, so
            // repeating it in the trail below would read as a duplicate.
            const ancestors = hit.path.slice(0, -1);

            return (
              <li
                key={hit.id}
                className={[
                  'category-search-results__item',
                  isCurrent ? 'category-search-results__item--current' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <span className="category-search-results__label">
                  <b className="category-search-results__name">{hit.name}</b>
                  {ancestors.length > 0 ? (
                    <small className="category-search-results__path">
                      {ancestors.map((node, i) => (
                        <span key={node.id}>
                          {i > 0 ? (
                            <span className="category-search-results__sep" aria-hidden="true">
                              {' › '}
                            </span>
                          ) : null}
                          {node.name}
                        </span>
                      ))}
                    </small>
                  ) : (
                    <small className="category-search-results__path">{copy.topLevel}</small>
                  )}
                </span>

                {selectable ? (
                  <Button
                    tone={isCurrent ? 'secondary' : 'primary'}
                    type="button"
                    className="button--sm"
                    aria-pressed={isCurrent}
                    aria-label={interpolate(copy.selectNamed, { name: hit.name })}
                    disabled={disabled}
                    onClick={() => onSelect(hit)}
                  >
                    {isCurrent ? common.selected : common.select}
                  </Button>
                ) : (
                  // A non-leaf marketplace hit is a real match but not a valid
                  // destination. Saying so beats hiding the row, which would look
                  // like the search missed it.
                  <span className="category-search-results__unselectable">{copy.notSelectable}</span>
                )}
              </li>
            );
          })}
        </ul>
      </>
    );
  }
);
