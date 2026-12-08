// Ported from libs/ui/src/components/provider-details/provider-details.stories.tsx (the design book) for design-sync.
import { ProviderDetails } from '@openlinker/ui';


const body = <p className="mono">KSeF number 5252556107-20261203-0A1B2C3D4E-7F. Status: accepted.</p>;

export const Collapsed = () => <ProviderDetails summary="Provider response" sourceTag="from inFakt">{body}</ProviderDetails>;
export const Open = () => (
    <ProviderDetails summary="Provider response" sourceTag="from inFakt" open>
      {body}
    </ProviderDetails>
  );
