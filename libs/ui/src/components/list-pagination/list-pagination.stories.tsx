/**
 * ListPagination stories: known total, counting, unavailable total and the quiet variant.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ListPagination } from '../../index';

const meta: Meta = { title: 'Components/ListPagination', component: ListPagination, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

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

export const KnownTotal: Story = { render: () => <Interactive /> };
export const Counting: Story = {
  render: () => (
    <ListPagination offset={20} limit={20} rowCount={20} total={null} totalState="pending" showTotalLoader onOffsetChange={noop} />
  ),
};
export const TotalUnavailable: Story = {
  render: () => (
    <ListPagination offset={0} limit={20} rowCount={20} total={null} totalState="unavailable" showTotalLoader={false} onOffsetChange={noop} />
  ),
};
export const Quiet: Story = {
  render: () => (
    <ListPagination variant="quiet" offset={0} limit={10} rowCount={10} total={37} totalState="known" showTotalLoader={false} onOffsetChange={noop} />
  ),
};
