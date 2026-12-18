/**
 * WarningPopoverTooltip stories: a warning icon whose popover explains the issue, with and without a title.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { WarningPopoverTooltip } from '../../index';

const meta: Meta = { title: 'Components/WarningPopoverTooltip', component: WarningPopoverTooltip, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <WarningPopoverTooltip label="Stock warning">
      Only 2 units left in PrestaShop. The offer will pause at 0.
    </WarningPopoverTooltip>
  ),
};
export const WithTitle: Story = {
  render: () => (
    <WarningPopoverTooltip label="Tax rate missing" title="No VAT rate on this product" width={280}>
      PrestaShop sent no tax rule for SKU TSHIRT-BLK-M. The invoice will be held until it is set.
    </WarningPopoverTooltip>
  ),
};
