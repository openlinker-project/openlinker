// Ported from libs/ui/src/components/inline-disclosure/inline-disclosure.stories.tsx (the design book) for design-sync.
import { InlineDisclosure } from '@openlinker/ui';


const body = (
  <select className="input" defaultValue="pln">
    <option value="pln">PLN - Polish zloty</option>
    <option value="eur">EUR - Euro</option>
  </select>
);

export const Collapsed = () => <InlineDisclosure label="Reporting currency" value="PLN">{body}</InlineDisclosure>;
export const Open = () => (
    <InlineDisclosure label="Reporting currency" value="PLN" changeLabel="Change currency" defaultOpen>
      {body}
    </InlineDisclosure>
  );
