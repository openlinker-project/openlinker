// Ported from libs/ui/src/components/card-actions/card-actions.stories.tsx (the design book) for design-sync.
import { CardActions } from '@openlinker/ui';


const noop = () => {};

export const Default = () => (
    <CardActions
      moreLabel="More actions"
      actions={[
        { key: 'label', label: 'Generate label', tone: 'primary', onClick: noop },
        { key: 'invoice', label: 'Issue invoice', tone: 'quiet', onClick: noop },
      ]}
    />
  );
export const WithOverflow = () => (
    <CardActions
      moreLabel="More actions"
      actions={[{ key: 'label', label: 'Generate label', tone: 'primary', onClick: noop }]}
      overflow={[
        { key: 'resync', label: 'Re-sync from Allegro', onClick: noop },
        { key: 'copy', label: 'Copy order ID', onClick: noop },
      ]}
    />
  );
export const DisabledAndDanger = () => (
    <CardActions
      moreLabel="More actions"
      actions={[
        { key: 'label', label: 'Generate label', tone: 'primary', disabledReason: 'Order is not paid yet' },
        { key: 'cancel', label: 'Cancel order', tone: 'danger', onClick: noop },
      ]}
    />
  );
