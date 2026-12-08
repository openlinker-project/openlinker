// Ported from libs/ui/src/components/filter-check/filter-check.stories.tsx (the design book) for design-sync.
import { FilterCheck, FilterChecks } from '@openlinker/ui';


export const Checkboxes = () => (
    <FilterChecks aria-label="Order status">
      <FilterCheck label="Awaiting payment" count={12} defaultChecked />
      <FilterCheck label="Ready to ship" count={48} />
      <FilterCheck label="Shipped" count={1284} />
    </FilterChecks>
  );

export const Radios = () => (
    <FilterChecks role="radiogroup" aria-label="Channel">
      <FilterCheck type="radio" name="channel" label="All channels" defaultChecked />
      <FilterCheck type="radio" name="channel" label="Allegro" count={312} />
      <FilterCheck type="radio" name="channel" label="PrestaShop" count={87} />
    </FilterChecks>
  );

export const Tones = () => (
    <FilterChecks aria-label="Health">
      <FilterCheck label="Synced" count={940} />
      <FilterCheck label="Needs attention" tone="warning" count={7} />
      <FilterCheck label="Sync failed" tone="error" count={3} />
      <FilterCheck label="No destination" mutedLabel count={0} />
    </FilterChecks>
  );

export const Scrolling = () => (
    <FilterChecks scroll aria-label="Category">
      {['Electronics', 'Home & garden', 'Fashion', 'Sports', 'Toys', 'Automotive', 'Books', 'Health', 'Beauty', 'Office'].map(
        (c, i) => (
          <FilterCheck key={c} label={c} count={(i + 1) * 17} />
        )
      )}
    </FilterChecks>
  );
