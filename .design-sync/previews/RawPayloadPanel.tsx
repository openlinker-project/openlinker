// Ported from libs/ui/src/components/raw-payload-panel/raw-payload-panel.stories.tsx (the design book) for design-sync.
import { RawPayloadPanel } from '@openlinker/ui';


const payload = {
  event: 'order.created',
  checkoutFormId: '29a1f3c0-7b4e-11ef-9a3d-0242ac120002',
  buyer: { login: 'jan_k', country: 'PL' },
  lineItems: [{ offerId: '17284930112', sku: 'TSHIRT-BLK-M', quantity: 2, price: { amount: '79.90', currency: 'PLN' } }],
  delivered: false,
};

export const Collapsed = () => <RawPayloadPanel payload={payload} description="Allegro webhook, received 14:02:11" />;
export const Expanded = () => <RawPayloadPanel payload={payload} defaultOpen title="Source payload" description="Allegro webhook, received 14:02:11" />;
export const PlainText = () => <RawPayloadPanel payload="HTTP 503 Service Unavailable from api.allegro.pl" defaultOpen />;
