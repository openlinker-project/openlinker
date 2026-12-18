// Ported from libs/ui/src/components/filter-panel/filter-panel.stories.tsx (the design book) for design-sync.
import {
  Button,
  FilterCheck,
  FilterChecks,
  FilterField,
  FilterGroup,
  FilterPanel,
  FilterPanelFooter,
  FilterRange,
} from '@openlinker/ui';


export const Default = () => (
    <FilterPanel
      id="orders-filters"
      label="Order filters"
      footer={
        <FilterPanelFooter
          hint="2 filters active"
          actions={
            <Button tone="secondary" className="button--sm">
              Clear all
            </Button>
          }
        />
      }
    >
      <FilterGroup legend="Status">
        <FilterChecks aria-label="Status">
          <FilterCheck label="Ready to ship" count={48} defaultChecked />
          <FilterCheck label="Shipped" count={1284} />
        </FilterChecks>
      </FilterGroup>
      <FilterGroup legend="Buyer">
        <FilterField label="SKU or order number">
          <input className="input" placeholder="e.g. PS-1042" />
        </FilterField>
      </FilterGroup>
      <FilterGroup legend="Order total (PLN)">
        <FilterRange
          rows={[
            { label: 'From', control: <input className="input" type="number" defaultValue={50} /> },
            { label: 'To', control: <input className="input" type="number" defaultValue={500} /> },
          ]}
        />
      </FilterGroup>
    </FilterPanel>
  );

export const WithoutFooter = () => (
    <FilterPanel id="offers-filters" label="Offer filters">
      <FilterGroup legend="Channel">
        <FilterChecks aria-label="Channel">
          <FilterCheck label="Allegro" count={312} />
          <FilterCheck label="Erli" count={41} />
        </FilterChecks>
      </FilterGroup>
    </FilterPanel>
  );
