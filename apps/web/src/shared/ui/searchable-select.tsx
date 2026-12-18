/**
 * SearchableSelect
 *
 * Drop-in for `Select` when the option list can grow without bound (one option
 * per connection). It stays a native `<select>` (so react-hook-form `register`,
 * `value`/`onChange` and keyboard behaviour are untouched) and only adds a
 * search box above it once there are more than `CLIENT_SEARCH_THRESHOLD` options. The
 * box filters the options by label; the empty-value option and the currently
 * selected one are always kept so the control never loses its state.
 *
 * "Currently selected" is read from the live `<select>` when no `value` is
 * passed. Under react-hook-form `register` the control is uncontrolled, and
 * dropping the picked `<option>` from the DOM makes the browser fall back to
 * the first option without a change event, so the form would keep an id the
 * screen no longer shows.
 *
 * @module shared/ui
 */
import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ForwardedRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Select } from '@openlinker/ui';
import type { SelectProps } from '@openlinker/ui';
import { CLIENT_SEARCH_THRESHOLD, matchesQuery, normaliseQuery } from '../lib/client-search';
import { useMessages } from '../i18n/use-messages';

function flattenOptions(children: ReactNode): ReactElement<{ value?: unknown; children?: ReactNode }>[] {
  const out: ReactElement<{ value?: unknown; children?: ReactNode }>[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode }>(child)) return;
    if (child.type === Fragment) {
      out.push(...flattenOptions(child.props.children));
    } else {
      out.push(child);
    }
  });
  return out;
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

function assignRef<T>(ref: ForwardedRef<T>, node: T | null): void {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}

export const SearchableSelect = forwardRef<HTMLSelectElement, SelectProps>(
  function SearchableSelect({ children, value, onChange, ...props }, ref): ReactElement {
    const copy = useMessages('ui').overflowList;
    const [query, setQuery] = useState('');
    const selectRef = useRef<HTMLSelectElement | null>(null);
    const mergedRef = useCallback(
      (node: HTMLSelectElement | null) => {
        selectRef.current = node;
        assignRef(ref, node);
      },
      [ref],
    );
    const options = useMemo(() => flattenOptions(children), [children]);
    const searchable = options.length > CLIENT_SEARCH_THRESHOLD;
    const q = normaliseQuery(query);
    // Read on every render, not memoised: an uncontrolled pick or a form reset
    // changes the DOM value without changing any prop.
    const picked = value !== undefined ? String(value) : (selectRef.current?.value ?? '');
    const shown =
      !searchable || !q
        ? options
        : options.filter((o) => {
            const optionValue = o.props.value === undefined ? '' : String(o.props.value);
            if (optionValue === '' || optionValue === picked) return true;
            return matchesQuery(textOf(o.props.children), q);
          });

    const select = (
      <Select ref={mergedRef} value={value} onChange={onChange as (e: ChangeEvent<HTMLSelectElement>) => void} {...props}>
        {searchable ? shown : children}
      </Select>
    );
    if (!searchable) return select;
    return (
      <span className="searchable-select">
        <input
          type="search"
          className="control"
          value={query}
          placeholder={copy.search}
          aria-label={copy.search}
          onChange={(e) => setQuery(e.target.value)}
        />
        {select}
      </span>
    );
  }
);
