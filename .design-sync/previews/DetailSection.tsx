// Ported from libs/ui/src/components/detail-section/detail-section.stories.tsx (the design book) for design-sync.
import { Button, DetailSection } from '@openlinker/ui';


export const Default = () => (
    <DetailSection title="Shipping" titleAside="InPost Paczkomat">
      Delivery to locker WAW123M, Warszawa.
    </DetailSection>
  );
export const Hero = () => (
    <DetailSection tone="hero" title="Order 8f3a-21c0">
      Allegro - 249.00 PLN - paid
    </DetailSection>
  );
export const Actions = () => (
    <DetailSection tone="actions" title="Next step">
      <Button tone="primary">Generate label</Button>
    </DetailSection>
  );
