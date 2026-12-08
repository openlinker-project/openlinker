// Ported from libs/ui/src/components/side-panel/side-panel.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { Button, SidePanel } from '@openlinker/ui';


const Render = ({ floating }: { floating?: boolean }) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button tone="secondary" onClick={() => setOpen(true)}>Open panel</Button>
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        floating={floating}
        kicker="Order"
        title="ORD-2026-118342"
        meta="Allegro · 2 items · 159.80 PLN"
        description="Order details and sync status"
        footer={<Button tone="primary">Generate label</Button>}
      >
        <p>Shipped to PrestaShop as order #4821. Waiting for InPost label.</p>
      </SidePanel>
    </>
  );
};

export const Open = () => <Render />;
export const Floating = () => <Render floating />;
