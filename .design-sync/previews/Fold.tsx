// A titled settings group that collapses to one header line.
import { Fold } from '@openlinker/ui';

export const Open = () => (
  <Fold
    title="Order defaults"
    description="Status and payment method used for new Shoper orders."
    summary="Paid, card"
    open
    onOpenChange={() => {}}
  >
    <p style={{ margin: 0 }}>Settings rows go here.</p>
  </Fold>
);

export const Collapsed = () => (
  <Fold title="Callback URL" summary="Not set" attention open={false} onOpenChange={() => {}}>
    <p style={{ margin: 0 }}>Hidden until opened.</p>
  </Fold>
);
