/**
 * FilterPanel stories: a desktop filter panel with groups, fields, a range and a footer.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Button,
  FilterCheck,
  FilterChecks,
  FilterField,
  FilterGroup,
  FilterPanel,
  FilterPanelFooter,
  FilterRange,
} from '../../index';

const meta: Meta = { title: 'Components/FilterPanel', component: FilterPanel, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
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
  ),
};

export const WithoutFooter: Story = {
  render: () => (
    <FilterPanel id="offers-filters" label="Offer filters">
      <FilterGroup legend="Channel">
        <FilterChecks aria-label="Channel">
          <FilterCheck label="Allegro" count={312} />
          <FilterCheck label="Erli" count={41} />
        </FilterChecks>
      </FilterGroup>
    </FilterPanel>
  ),
};
