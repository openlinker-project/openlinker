/**
 * PopoverOnHover stories: a trigger that opens an anchored panel on hover, focus or tap.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { PopoverOnHover } from '../../index';

const meta: Meta = { title: 'Components/PopoverOnHover', component: PopoverOnHover, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <div style={{ padding: '48px 48px 200px' }}>
      <PopoverOnHover
        title="Order #A-10293"
        trigger={(props) => (
          <button type="button" className="button button--secondary" {...props}>
            Hover for details
          </button>
        )}
      >
        2 items, 249.00 PLN, InPost Paczkomat. Paid via Przelewy24.
      </PopoverOnHover>
    </div>
  ),
};

export const UpwardAlignedEnd: Story = {
  render: () => (
    <div style={{ padding: '200px 48px 48px', display: 'flex', justifyContent: 'flex-end' }}>
      <PopoverOnHover
        ariaLabel="Stock breakdown"
        placement="up"
        align="end"
        width={240}
        trigger={(props) => (
          <button type="button" className="button button--secondary" {...props}>
            12 in stock
          </button>
        )}
      >
        Warehouse MAIN: 9. Store Kraków: 3.
      </PopoverOnHover>
    </div>
  ),
};
