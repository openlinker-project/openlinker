// FilterPanelFooter renders inside a FilterPanel; the preview shows it there.
import { Button, FilterCheck, FilterChecks, FilterField, FilterGroup, FilterPanel, FilterPanelFooter, FilterRange } from '@openlinker/ui';

export const InFilterPanel = () => (
  <FilterPanel
    id="orders-filters-FilterPanelFooter"
    label="Order filters"
    footer={<FilterPanelFooter hint="2 filters active" actions={<Button tone="secondary" className="button--sm">Clear all</Button>} />}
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
