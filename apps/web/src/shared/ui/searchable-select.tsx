/**
 * SearchableSelect
 *
 * Drop-in for `Select` when the option list can grow without bound (one option
 * per connection). It stays a native `<select>` (so react-hook-form `register`,
 * `value`/`onChange` and keyboard behaviour are untouched) and only adds a
 * search box above it once there are more than `SEARCH_THRESHOLD` options. The
 * box filters the options by label; the empty-value option and the currently
 * selected one are always kept so the control never loses its state.
 *
 * @module shared/ui
 */
import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useMemo,
  useState,
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Select, type SelectProps } from './select';
import { SEARCH_THRESHOLD } from './overflow-list';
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

export const SearchableSelect = forwardRef<HTMLSelectElement, SelectProps>(
  function SearchableSelect({ children, value, onChange, ...props }, ref): ReactElement {
    const copy = useMessages('ui').overflowList;
    const [query, setQuery] = useState('');
    const options = useMemo(() => flattenOptions(children), [children]);
    const searchable = options.length > SEARCH_THRESHOLD;
    const q = query.trim().toLowerCase();
    const shown = useMemo(() => {
      if (!searchable || !q) return options;
      return options.filter((o) => {
        const optionValue = o.props.value === undefined ? '' : String(o.props.value);
        if (optionValue === '' || (value !== undefined && optionValue === String(value))) return true;
        return textOf(o.props.children).toLowerCase().includes(q);
      });
    }, [options, searchable, q, value]);

    const select = (
      <Select ref={ref} value={value} onChange={onChange as (e: ChangeEvent<HTMLSelectElement>) => void} {...props}>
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
