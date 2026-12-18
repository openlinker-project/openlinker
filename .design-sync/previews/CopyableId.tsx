// Ported from libs/ui/src/components/copyable-id/copyable-id.stories.tsx (the design book) for design-sync.
import { CopyableId } from '@openlinker/ui';


export const Default = () => <CopyableId id="ol_product_fce2df4d853f4499" />;
export const ShortLabel = () => (
    <CopyableId
      id="3b9c2e10-7d41-4f8a-9e22-61a0c5d7b118"
      label="3b9c2e10…"
      copyLabel="Copy connection ID for Allegro Main"
    />
  );
