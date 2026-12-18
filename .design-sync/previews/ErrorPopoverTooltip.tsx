// The error sibling of WarningPopoverTooltip: the mark that says "this stops you".
import { ErrorPopoverTooltip } from '@openlinker/ui';


export const Default = () => (
    <ErrorPopoverTooltip label="Missing EAN">
      This product has no EAN, so the offer cannot be created on Allegro.
    </ErrorPopoverTooltip>
  );
