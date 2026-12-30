/**
 * List filter controls (#4565)
 *
 * The pieces every list toolbar shares once its quick filters move out of the
 * toolbar: the search box, the Filters button and the Filters side panel (a
 * bottom sheet on phones) holding one section per former dropdown. The orders
 * and products filter bars build the same panel by hand; these keep the
 * remaining lists in step without each page restating the footer and copy.
 *
 * Presentational: every value and callback is the caller's; filters still
 * apply as they change, so the panel footer only clears or closes.
 *
 * @module shared/ui
 */
import { useId, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import {
  Button,
  FilterCheck,
  FilterChecks,
  FilterSection,
  FilterToggleButton,
  Input,
  SidePanel,
} from '@openlinker/ui';
import { useMessages } from '../i18n';

export interface ListSearchProps {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** Keyboard shortcut glyph shown inside the box, e.g. `/`; the page binds the key. */
  shortcut?: string;
  'data-testid'?: string;
}

/** The toolbar search box (`.list-search` with its glyph), first in `ListToolbar`. */
export function ListSearch({ label, placeholder, value, onChange, inputRef, shortcut, 'data-testid': testId }: ListSearchProps): ReactElement {
  return (
    <div className="list-search">
      <span className="list-search__glyph" aria-hidden="true">
        ⌕
      </span>
      <Input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      {shortcut ? (
        <span className="button__shortcut list-search__kbd" aria-hidden="true">
          {shortcut}
        </span>
      ) : null}
    </div>
  );
}

export interface ListFiltersProps {
  /** Number of active filters shown on the button; `0` shows no badge. */
  activeCount: number;
  /** Clears every filter the panel holds. */
  onClearAll: () => void;
  /** Opened from elsewhere (a phone menu): the page owns the state and the button is not drawn. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Panel sections, usually `FilterSection` / `RadioFilterSection`. */
  children: ReactNode;
  'data-testid'?: string;
}

/**
 * The Filters button plus the panel it opens. Render it in `ListToolbar`'s
 * `filters` slot; the panel is portalled, so it can sit inside the toolbar.
 */
export function ListFilters({ activeCount, onClearAll, children, open: controlledOpen, onOpenChange, 'data-testid': testId }: ListFiltersProps): ReactElement {
  const copy = useMessages('ui').listFilters;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  return (
    <>
      {controlledOpen === undefined ? (
        <FilterToggleButton
          expanded={open}
          count={activeCount}
          label={copy.filters}
          aria-haspopup="dialog"
          data-testid={testId}
          onClick={() => {
            setOpen(true);
          }}
        />
      ) : null}
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        title={copy.filters}
        description={copy.panelHint}
        width={420}
        className="filters-panel"
        closeIcon
        closeLabel={copy.close}
        footer={
          <>
            <Button tone="secondary" onClick={onClearAll}>
              {copy.clearAll}
            </Button>
            <Button
              tone="primary"
              onClick={() => {
                setOpen(false);
              }}
            >
              {copy.showResults}
            </Button>
          </>
        }
      >
        <div className="filter-sections">{children}</div>
      </SidePanel>
    </>
  );
}

export interface RadioFilterOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export interface RadioFilterSectionProps<T extends string> {
  title: string;
  /** Label of the "no filter" choice. */
  anyLabel: string;
  /** Count beside the "no filter" choice, e.g. the unfiltered total. */
  anyCount?: number;
  value: T | null;
  options: readonly RadioFilterOption<T>[];
  onChange: (value: T | null) => void;
  defaultOpen?: boolean;
  /** Set when another filter already decides this one: shown, choices locked. */
  disabledNote?: string;
}

/** A single-choice filter (what a toolbar dropdown was) as a panel section of radios. */
export function RadioFilterSection<T extends string>({
  title,
  anyLabel,
  anyCount,
  value,
  options,
  onChange,
  defaultOpen,
  disabledNote,
}: RadioFilterSectionProps<T>): ReactElement {
  const name = useId();
  const selected = value === null ? undefined : options.find((o) => o.value === value);
  return (
    <FilterSection
      title={title}
      summary={selected?.label ?? (value ?? anyLabel)}
      active={value !== null}
      defaultOpen={defaultOpen ?? value !== null}
    >
      {disabledNote ? <p className="filter-panel__hint">{disabledNote}</p> : null}
      <FilterChecks role="radiogroup" aria-label={title} scroll={options.length > 8}>
        <FilterCheck
          type="radio"
          name={name}
          label={anyLabel}
          count={anyCount}
          checked={value === null}
          onChange={() => {
            onChange(null);
          }}
        />
        {options.map((o) => (
          <FilterCheck
            key={o.value}
            type="radio"
            name={name}
            label={o.label}
            count={o.count}
            disabled={disabledNote !== undefined}
            checked={value === o.value}
            onChange={() => {
              onChange(o.value);
            }}
          />
        ))}
      </FilterChecks>
    </FilterSection>
  );
}
