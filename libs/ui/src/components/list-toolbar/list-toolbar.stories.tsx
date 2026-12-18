/**
 * ListToolbar stories: the fixed toolbar order of a list, alone, under a page header, and with slots left out.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button, FilterToggleButton, ListToolbar, PageLayout } from '../../index';

const meta: Meta = { title: 'Components/ListToolbar', component: ListToolbar, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const Search = () => (
  <div className="list-search">
    <span className="list-search__glyph" aria-hidden="true">
      ⌕
    </span>
    <input className="control" type="search" aria-label="Search" placeholder="Search by name or SKU..." />
  </div>
);

const FullRender = () => {
  const [expanded, setExpanded] = useState(false);
  return (
    <ListToolbar
      search={<Search />}
      filters={<FilterToggleButton expanded={expanded} count={2} onClick={() => setExpanded(!expanded)} />}
      columns={<Button tone="secondary" className="button--sm">Columns & sort</Button>}
      views={<Button tone="ghost" className="button--sm">Views ▾</Button>}
    />
  );
};

export const Full: Story = { render: () => <FullRender /> };

export const UnderPageHeader: Story = {
  render: () => (
    <PageLayout
      title="Orders"
      actions={
        <>
          <Button tone="secondary">Export</Button>
          <Button tone="ghost">Refresh</Button>
        </>
      }
    >
      <FullRender />
    </PageLayout>
  ),
};

export const SearchAndViewsOnly: Story = {
  render: () => <ListToolbar search={<Search />} views={<Button tone="ghost" className="button--sm">Views ▾</Button>} />,
};
