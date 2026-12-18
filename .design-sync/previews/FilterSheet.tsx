// Ported from libs/ui/src/components/filter-sheet/filter-sheet.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { Button, FilterCheck, FilterChecks, FilterSection, FilterSheet } from '@openlinker/ui';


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

export const Open = () => <SheetDemo withFooter />;
export const WithoutFooter = () => <SheetDemo withFooter={false} />;
