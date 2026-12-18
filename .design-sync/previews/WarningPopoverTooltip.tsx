// Ported from libs/ui/src/components/warning-popover-tooltip/warning-popover-tooltip.stories.tsx (the design book) for design-sync.
import { WarningPopoverTooltip } from '@openlinker/ui';


export const Default = () => (
    <WarningPopoverTooltip label="Stock warning">
      Only 2 units left in PrestaShop. The offer will pause at 0.
    </WarningPopoverTooltip>
  );
export const WithTitle = () => (
    <WarningPopoverTooltip label="Tax rate missing" title="No VAT rate on this product" width={280}>
      PrestaShop sent no tax rule for SKU TSHIRT-BLK-M. The invoice will be held until it is set.
    </WarningPopoverTooltip>
  );
