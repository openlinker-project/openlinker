// Ported from libs/ui/src/components/note-chip/note-chip.stories.tsx (the design book) for design-sync.
import { NoteChip, PopoverCard, SkippedIcon, Button } from '@openlinker/ui';

export const Default = () => (
    <NoteChip label="1 shop skipped">
      This order is not copied to Shoper, because none of its products are published there.
    </NoteChip>
  );
export const WithCardAndAction = () => (
    <NoteChip label="1 shop skipped" width={340}>
      <PopoverCard
        tone="neutral"
        icon={<SkippedIcon />}
        title="Not copied to Shoper"
        summary="None of this order's products are published in that shop, so no copy is made there. Publish them, then check again."
        footer={<Button tone="secondary" className="button--sm">Check again</Button>}
      />
    </NoteChip>
  );
