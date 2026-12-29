/**
 * FilterSheet stories: the mobile filter sheet, open, with collapsible sections.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button, FilterCheck, FilterChecks, FilterSection, FilterSheet } from '../../index';

const meta: Meta = { title: 'Components/FilterSheet', component: FilterSheet, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

function SheetDemo({ withFooter }: { withFooter: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button tone="secondary" onClick={() => setOpen(true)}>
        Filters
      </Button>
      <FilterSheet
        open={open}
        onOpenChange={setOpen}
        title="Filter orders"
        description="Narrow the order list by status and channel."
        footer={withFooter ? <Button onClick={() => setOpen(false)}>Show 48 orders</Button> : undefined}
      >
        <FilterSection title="Status" summary="Ready to ship" active defaultOpen>
          <FilterChecks aria-label="Status">
            <FilterCheck label="Ready to ship" count={48} defaultChecked />
            <FilterCheck label="Shipped" count={1284} />
          </FilterChecks>
        </FilterSection>
        <FilterSection title="Channel" summary="All channels">
          <FilterChecks aria-label="Channel">
            <FilterCheck label="Allegro" count={312} />
            <FilterCheck label="PrestaShop" count={87} />
          </FilterChecks>
        </FilterSection>
      </FilterSheet>
    </>
  );
}

export const Open: Story = { render: () => <SheetDemo withFooter /> };
export const WithoutFooter: Story = { render: () => <SheetDemo withFooter={false} /> };
