/**
 * Parameter Value Search Input (#4616)
 *
 * The field for a category parameter whose value list is too long to send
 * with the schema (`valueSearch`, e.g. Empik's 15 000 producers). The operator
 * types; after two characters the wizard asks the API for matching entries and
 * shows them under the field. Picking one stores its label, which the
 * marketplace adapter translates to the list's code at submit.
 *
 * The field also says when the typed text is not on the list, so an unknown
 * name is caught here and not after submit. The text is kept as typed: the
 * Review step blocks the row, and the operator decides what to pick.
 *
 * @module apps/web/src/features/listings/components
 */
import { useEffect, useId, useState, type KeyboardEvent, type ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import type { CategoryParameter } from '../api/listings.types';
import {
  PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH,
  useCategoryParameterValuesQuery,
} from '../hooks/use-category-parameter-values-query';
import { findListedEntry } from '../lib/parameter-value-search';

/** Wait this long after the last keystroke before searching. */
export const PARAMETER_VALUE_SEARCH_DEBOUNCE_MS = 250;

interface ParameterValueSearchInputProps {
  connectionId: string;
  categoryId: string;
  parameter: CategoryParameter;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  invalid?: boolean;
}

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return (): void => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function ParameterValueSearchInput({
  connectionId,
  categoryId,
  parameter,
  value,
  onChange,
  onBlur,
  invalid = false,
}: ParameterValueSearchInputProps): ReactElement {
  const copy = useMessages('listings').categoryParametersStep.valueSearch;
  const listboxId = `${useId()}-values`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = useDebounced(value, PARAMETER_VALUE_SEARCH_DEBOUNCE_MS);
  const search = useCategoryParameterValuesQuery(connectionId, categoryId, parameter.id, query);
  const entries = search.data ?? [];
  const searchable = value.trim().length >= PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH;
  // The answer describes `query`; while the debounce runs it is not yet about `value`.
  const settled = query === value && search.isSuccess;
  const listed = settled ? findListedEntry(entries, value) : undefined;
  const showList = open && searchable && entries.length > 0;

  const pick = (label: string): void => {
    onChange(label);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' && entries.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(current + 1, entries.length - 1));
    } else if (event.key === 'ArrowUp' && entries.length > 0) {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter' && showList && active >= 0 && entries[active]) {
      event.preventDefault();
      pick(entries[active].value);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  let status: { text: string; tone: 'muted' | 'error' } | null = null;
  if (!searchable) {
    status = value.trim() ? { text: copy.typeMore, tone: 'muted' } : null;
  } else if (search.isError) {
    status = { text: copy.failed, tone: 'error' };
  } else if (!settled) {
    status = { text: copy.searching, tone: 'muted' };
  } else if (!listed) {
    status = {
      text: interpolate(copy.notOnList, { value: value.trim(), name: parameter.name }),
      tone: 'error',
    };
  }

  return (
    <div className="parameter-value-search">
      <input
        type="text"
        className="control"
        role="combobox"
        aria-label={parameter.name}
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listboxId}
        aria-activedescendant={showList && active >= 0 ? `${listboxId}-${active}` : undefined}
        aria-invalid={invalid || (status?.tone === 'error' && settled) || undefined}
        placeholder={interpolate(copy.placeholder, { name: parameter.name.toLowerCase() })}
        value={value}
        onChange={(event): void => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={(): void => setOpen(true)}
        onBlur={(): void => {
          setOpen(false);
          onBlur();
        }}
        onKeyDown={onKeyDown}
      />
      {showList ? (
        <ul className="parameter-value-search__list" id={listboxId} role="listbox">
          {entries.map((entry, index) => (
            <li
              key={entry.id}
              id={`${listboxId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={[
                'parameter-value-search__option',
                index === active ? 'parameter-value-search__option--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              // mousedown, not click: the input's blur would close the list first.
              onMouseDown={(event): void => {
                event.preventDefault();
                pick(entry.value);
              }}
            >
              {entry.value}
            </li>
          ))}
        </ul>
      ) : null}
      {status ? (
        <p
          className={[
            'parameter-value-search__status',
            status.tone === 'error' ? 'parameter-value-search__status--error' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-live="polite"
        >
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
