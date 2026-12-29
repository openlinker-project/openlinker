/**
 * Tabs stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { KeyValueList, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from '../../index';

const ConnectionDetailRender = () => (
  <Tabs defaultValue="overview">
    <TabsList>
      <TabsTrigger value="overview">Overview</TabsTrigger>
      <TabsTrigger value="health">
        Health <span className="tabs__count">3</span>
      </TabsTrigger>
      <TabsTrigger value="actions">Actions</TabsTrigger>
      <TabsTrigger value="config">Config</TabsTrigger>
    </TabsList>

    <TabsContent value="overview">
      <KeyValueList
        items={[
          { id: 'adapter', label: 'Adapter', value: <span className="mono">allegro.publicapi.v1</span> },
          { id: 'platform', label: 'Platform', value: 'allegro' },
          { id: 'status', label: 'Status', value: <StatusBadge tone="success">active</StatusBadge> },
          { id: 'caps', label: 'Capabilities', value: 'OrderSource, OfferManager' },
        ]}
      />
    </TabsContent>

    <TabsContent value="health">
      <p className="muted-text">Last successful poll 4 minutes ago.</p>
    </TabsContent>

    <TabsContent value="actions">
      <p className="muted-text">Trigger a sync job or re-install webhooks.</p>
    </TabsContent>

    <TabsContent value="config">
      <p className="muted-text">Rate limits, stock safety buffer, pricing rule.</p>
    </TabsContent>
  </Tabs>
);

const ListingsFiltersRender = () => (
  <Tabs defaultValue="invalid">
    <TabsList>
      <TabsTrigger value="all">
        All listings <span className="tabs__count">4128</span>
      </TabsTrigger>
      <TabsTrigger value="active">
        Active <span className="tabs__count">3907</span>
      </TabsTrigger>
      <TabsTrigger value="invalid">
        Invalid <span className="tabs__count">17</span>
      </TabsTrigger>
      <TabsTrigger value="unsynced">
        Unsynced <span className="tabs__count">204</span>
      </TabsTrigger>
    </TabsList>

    <TabsContent value="all">
      <p className="muted-text">Every mapped offer across all marketplace connections.</p>
    </TabsContent>

    <TabsContent value="active">
      <p className="muted-text">Offers the marketplace reports as live and buyable.</p>
    </TabsContent>

    <TabsContent value="invalid">
      <KeyValueList
        items={[
          {
            id: 'offer-1',
            label: <span className="mono">14892036711</span>,
            value: 'Category 257 requires a brand parameter.',
          },
          {
            id: 'offer-2',
            label: <span className="mono">14892036712</span>,
            value: 'EAN 5901234123457 has no catalogue card.',
          },
          {
            id: 'offer-3',
            label: <span className="mono">14892036718</span>,
            value: 'Title is shorter than the 12-character floor.',
          },
        ]}
      />
    </TabsContent>

    <TabsContent value="unsynced">
      <p className="muted-text">Mapped, but no publication status has been read yet.</p>
    </TabsContent>
  </Tabs>
);

const UnavailableTabsRender = () => (
  <>
    <p id="tabs-story-unavailable" className="muted-text">
      Status, Delivery and Payments need a product catalogue.
    </p>
    <Tabs defaultValue="fulfillment">
      <TabsList>
        <TabsTrigger value="fulfillment">Fulfillment</TabsTrigger>
        <TabsTrigger value="status" disabled aria-describedby="tabs-story-unavailable">
          Status
        </TabsTrigger>
        <TabsTrigger value="carriers" disabled aria-describedby="tabs-story-unavailable">
          Delivery
        </TabsTrigger>
        <TabsTrigger value="payments" disabled aria-describedby="tabs-story-unavailable">
          Payments
        </TabsTrigger>
        <TabsTrigger value="delivery-on-documents">Delivery on documents</TabsTrigger>
      </TabsList>

      <TabsContent value="fulfillment">
        <p className="muted-text">Which carrier ships each delivery method.</p>
      </TabsContent>

      <TabsContent value="delivery-on-documents">
        <p className="muted-text">How delivery reads on invoices and receipts.</p>
      </TabsContent>
    </Tabs>
  </>
);

const meta: Meta = {
  title: 'Components/Tabs',
  component: Tabs,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const ConnectionDetail: Story = { render: () => <ConnectionDetailRender /> };
export const ListingsFilters: Story = { render: () => <ListingsFiltersRender /> };
export const UnavailableTabs: Story = { render: () => <UnavailableTabsRender /> };
