/**
 * Infotip stories: metric definitions behind an info button, single and multiple.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Infotip } from '../../index';

const meta: Meta = { title: 'Components/Infotip', component: Infotip, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Single: Story = {
  render: () => (
    <Infotip
      ariaLabel="About net sales"
      definitions={[{ term: 'Net sales', text: 'Order value excluding VAT, for orders that were not cancelled.', formula: 'gross / (1 + rate)' }]}
    />
  ),
};

export const MultipleWithCaveat: Story = {
  render: () => (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Infotip
        align="end"
        ariaLabel="About these KPIs"
        definitions={[
          { term: 'Revenue', text: 'Sum of order totals in the reporting currency (PLN).' },
          { term: 'AOV', text: 'Average order value.', formula: 'revenue / orders' },
          {
            term: 'Unconverted',
            text: 'Orders in another currency that have no exchange-rate stamp yet.',
            caveat: 'Not included in revenue until stamped.',
          },
        ]}
      />
    </div>
  ),
};
