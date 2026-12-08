// Ported from libs/ui/src/components/absent-value/absent-value.stories.tsx (the design book) for design-sync.
import { AbsentValue } from '@openlinker/ui';


export const Default = () => <AbsentValue label="No tax rate" />;
export const InTableCell = () => (
    <span>
      VAT rate: <AbsentValue label="Tax rate not reported by Allegro" />
    </span>
  );
