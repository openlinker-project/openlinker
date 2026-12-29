// Ported from libs/ui/src/components/back-link/back-link.stories.tsx (the design book) for design-sync.
import { BackLink } from '@openlinker/ui';


export const Default = () => <BackLink to="/orders" label="Orders" />;
export const Connections = () => <BackLink to="/connections" label="All connections" />;
