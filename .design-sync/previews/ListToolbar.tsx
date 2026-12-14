// Ported from libs/ui/src/components/list-toolbar/list-toolbar.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { Button, FilterToggleButton, ListToolbar, PageLayout } from '@openlinker/ui';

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

export const Full = () => <FullRender />;
export const UnderPageHeader = () => (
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
);
export const SearchAndViewsOnly = () => (
  <ListToolbar search={<Search />} views={<Button tone="ghost" className="button--sm">Views ▾</Button>} />
);
