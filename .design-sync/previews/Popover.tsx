// Ported from libs/ui/src/components/popover/popover.stories.tsx (the design book) for design-sync.
import { Button, Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@openlinker/ui';


export const Open = () => (
    <div style={{ padding: '48px 48px 220px' }}>
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button tone="secondary">Sync options</Button>
        </PopoverTrigger>
        <PopoverContent>
          <p>Re-sync 1,284 offer mappings with Allegro now? This uses about 40 API calls.</p>
          <PopoverClose asChild>
            <Button tone="secondary" className="button--sm">
              Close
            </Button>
          </PopoverClose>
        </PopoverContent>
      </Popover>
    </div>
  );

export const Closed = () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button tone="secondary">Sync options</Button>
      </PopoverTrigger>
      <PopoverContent>Re-sync offer mappings with Allegro.</PopoverContent>
    </Popover>
  );
