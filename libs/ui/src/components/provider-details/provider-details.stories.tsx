/**
 * ProviderDetails stories: a collapsible block of provider-reported detail, collapsed and open.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ProviderDetails } from '../../index';

const meta: Meta = { title: 'Components/ProviderDetails', component: ProviderDetails, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const body = <p className="mono">KSeF number 5252556107-20261203-0A1B2C3D4E-7F. Status: accepted.</p>;

export const Collapsed: Story = {
  render: () => <ProviderDetails summary="Provider response" sourceTag="from inFakt">{body}</ProviderDetails>,
};
export const Open: Story = {
  render: () => (
    <ProviderDetails summary="Provider response" sourceTag="from inFakt" open>
      {body}
    </ProviderDetails>
  ),
};
