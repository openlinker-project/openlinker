/**
 * RawPayloadPanel stories: a JSON webhook body collapsed and expanded, and a plain-text payload.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { RawPayloadPanel } from '../../index';

const meta: Meta = { title: 'Components/RawPayloadPanel', component: RawPayloadPanel, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const payload = {
  event: 'order.created',
  checkoutFormId: '29a1f3c0-7b4e-11ef-9a3d-0242ac120002',
  buyer: { login: 'jan_k', country: 'PL' },
  lineItems: [{ offerId: '17284930112', sku: 'TSHIRT-BLK-M', quantity: 2, price: { amount: '79.90', currency: 'PLN' } }],
  delivered: false,
};

export const Collapsed: Story = {
  render: () => <RawPayloadPanel payload={payload} description="Allegro webhook, received 14:02:11" />,
};
export const Expanded: Story = {
  render: () => <RawPayloadPanel payload={payload} defaultOpen title="Source payload" description="Allegro webhook, received 14:02:11" />,
};
export const PlainText: Story = {
  render: () => <RawPayloadPanel payload="HTTP 503 Service Unavailable from api.allegro.pl" defaultOpen />,
};
