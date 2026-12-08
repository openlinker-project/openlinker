// Ported from libs/ui/src/components/list-pagination/list-pagination.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { ListPagination } from '@openlinker/ui';


const noop = () => {};

function Interactive() {
  const [offset, setOffset] = useState(0);
  const total = 1284;
  return (
    <ListPagination
      offset={offset}
      limit={20}
      rowCount={Math.min(20, total - offset)}
      total={total}
      totalState="known"
      showTotalLoader={false}
      onOffsetChange={setOffset}
    />
  );
}

export const KnownTotal = () => <Interactive />;
export const Counting = () => (
    <ListPagination offset={20} limit={20} rowCount={20} total={null} totalState="pending" showTotalLoader onOffsetChange={noop} />
  );
export const TotalUnavailable = () => (
    <ListPagination offset={0} limit={20} rowCount={20} total={null} totalState="unavailable" showTotalLoader={false} onOffsetChange={noop} />
  );
export const Quiet = () => (
    <ListPagination variant="quiet" offset={0} limit={10} rowCount={10} total={37} totalState="known" showTotalLoader={false} onOffsetChange={noop} />
  );
