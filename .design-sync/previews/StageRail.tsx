// Ported from libs/ui/src/components/stage-rail/stage-rail.stories.tsx (the design book) for design-sync.
import { StageRail } from '@openlinker/ui';


const steps = [
  { key: 'placed', label: 'Placed' },
  { key: 'synced', label: 'Synced' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'Shipped' },
];

export const InProgress = () => <StageRail steps={steps} at={1} ariaLabel="Order progress" />;
export const Complete = () => <StageRail steps={steps} at={3} ariaLabel="Order progress" />;
export const StoppedByError = () => <StageRail steps={steps} at={1} stop={{ tone: 'err', label: 'Sync failed' }} ariaLabel="Order progress" />;
export const Cancelled = () => <StageRail steps={steps} at={2} stop={{ tone: 'off', label: 'Cancelled' }} ariaLabel="Order progress" />;
