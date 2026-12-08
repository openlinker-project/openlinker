// Ported from libs/ui/src/components/copy-button/copy-button.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { CopyButton } from '@openlinker/ui';


const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' };

export const Chip = () => <CopyButton value="ol_order_8f3a21c0" display="ol_order_8f3a21c0" />;
export const Icon = () => <CopyButton variant="icon" value="SKU-TSHIRT-BLK-M" display="SKU-TSHIRT-BLK-M" />;
export const CompactAndLabelAlways = () => (
    <div style={stack}>
      <CopyButton variant="icon" compact value="6852000123456" display="6852000123456" />
      <CopyButton labelAlways value="FV/2026/12/0042" display="FV/2026/12/0042" />
    </div>
  );
