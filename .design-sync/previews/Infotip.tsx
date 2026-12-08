// Ported from libs/ui/src/components/infotip/infotip.stories.tsx (the design book) for design-sync.
import { useEffect, useRef, type ReactNode } from 'react';
import { Infotip } from '@openlinker/ui';

// Opens the real popover after mount (it opens on click) so the card shows its content.
const OpenOnMount = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('button')?.click(); }, []);
  return <div ref={ref} style={{ paddingBottom: 220 }}>{children}</div>;
};


export const Single = () => (
    <OpenOnMount><Infotip
      ariaLabel="About net sales"
      definitions={[{ term: 'Net sales', text: 'Order value excluding VAT, for orders that were not cancelled.', formula: 'gross / (1 + rate)' }]}
    /></OpenOnMount>
  );

export const MultipleWithCaveat = () => (
    <OpenOnMount><div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Infotip
        align="end"
        ariaLabel="About these KPIs"
        definitions={[
          { term: 'Revenue', text: 'Sum of order totals in the reporting currency (PLN).' },
          { term: 'AOV', text: 'Average order value.', formula: 'revenue / orders' },
          {
            term: 'Unconverted',
            text: 'Orders in another currency that have no exchange-rate stamp yet.',
            caveat: 'Not included in revenue until stamped.',
          },
        ]}
      />
    </div></OpenOnMount>
  );
