// A collapsible section of a FilterSheet (mobile filters). Shown on its own, as it renders inside the sheet.
import { FilterCheck, FilterChecks, FilterSection } from '@openlinker/ui';

export const OpenAndActive = () => (
  <div style={{ maxWidth: 360 }}>
    <FilterSection title="Status" summary="Ready to ship" active defaultOpen>
      <FilterChecks aria-label="Status">
        <FilterCheck label="Ready to ship" count={48} defaultChecked />
        <FilterCheck label="Shipped" count={1284} />
      </FilterChecks>
    </FilterSection>
  </div>
);
export const Collapsed = () => (
  <div style={{ maxWidth: 360 }}>
    <FilterSection title="Channel" summary="All">
      <FilterChecks aria-label="Channel">
        <FilterCheck label="Allegro" count={312} />
      </FilterChecks>
    </FilterSection>
  </div>
);
