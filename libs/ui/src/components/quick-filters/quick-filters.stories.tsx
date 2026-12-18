/**
 * QuickFilters stories: a row of one-click order filters with labels, a separator and an end slot.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Chip, QuickFilters, QuickFiltersLabel, QuickFiltersSeparator } from '../../index';

const meta: Meta = { title: 'Components/QuickFilters', component: QuickFilters, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const GroupedRender = () => {
  const [blocked, setBlocked] = useState(false);
  const [ready, setReady] = useState(true);
  return (
    <QuickFilters aria-label="Quick filters" end={<a className="nav-link" href="#dispatch-risk">Dispatch risk</a>}>
      <QuickFiltersLabel>Needs a look</QuickFiltersLabel>
      <Chip tone="warning">Ship-by ≤ 24h</Chip>
      <Chip tone="error" active={blocked} onClick={() => setBlocked(!blocked)}>
        Sales docs blocked <span className="chip__count">30 · oldest 28 d</span>
      </Chip>
      <QuickFiltersSeparator />
      <QuickFiltersLabel>Phase</QuickFiltersLabel>
      <Chip active={ready} onClick={() => setReady(!ready)}>
        Ready <span className="chip__count">183</span>
      </Chip>
    </QuickFilters>
  );
};

export const Grouped: Story = { render: () => <GroupedRender /> };
export const ChipsOnly: Story = {
  render: () => (
    <QuickFilters aria-label="Offer filters">
      <Chip>Active <span className="chip__count">1,204</span></Chip>
      <Chip tone="warning">Low stock <span className="chip__count">37</span></Chip>
      <Chip tone="error">Rejected <span className="chip__count">3</span></Chip>
    </QuickFilters>
  ),
};
