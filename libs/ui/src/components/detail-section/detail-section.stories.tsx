/**
 * DetailSection stories: the default, hero and actions card tones.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, DetailSection } from '../../index';

const meta: Meta = { title: 'Components/DetailSection', component: DetailSection, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <DetailSection title="Shipping" titleAside="InPost Paczkomat">
      Delivery to locker WAW123M, Warszawa.
    </DetailSection>
  ),
};
export const Hero: Story = {
  render: () => (
    <DetailSection tone="hero" title="Order 8f3a-21c0">
      Allegro - 249.00 PLN - paid
    </DetailSection>
  ),
};
export const Actions: Story = {
  render: () => (
    <DetailSection tone="actions" title="Next step">
      <Button tone="primary">Generate label</Button>
    </DetailSection>
  ),
};
