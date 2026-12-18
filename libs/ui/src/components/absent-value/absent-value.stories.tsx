/**
 * AbsentValue stories: the announced dash for a value that is absent, not zero.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { AbsentValue } from '../../index';

const meta: Meta = { title: 'Components/AbsentValue', component: AbsentValue, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <AbsentValue label="No tax rate" /> };
export const InTableCell: Story = {
  render: () => (
    <span>
      VAT rate: <AbsentValue label="Tax rate not reported by Allegro" />
    </span>
  ),
};
