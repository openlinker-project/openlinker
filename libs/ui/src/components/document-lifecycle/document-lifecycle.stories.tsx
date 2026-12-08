/**
 * DocumentLifecycle stories: an in-progress, completed and failed document timeline.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DocumentLifecycle } from '../../index';

const meta: Meta = { title: 'Components/DocumentLifecycle', component: DocumentLifecycle, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const InProgress: Story = {
  render: () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Sent to KSeF', state: 'active' },
        { id: 'cleared', label: 'Cleared', state: 'todo' },
      ]}
    />
  ),
};
export const Done: Story = {
  render: () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Sent to KSeF', state: 'done', at: '2026-12-03 10:15' },
        { id: 'cleared', label: 'Cleared', state: 'done', at: '2026-12-03 10:21' },
      ]}
    />
  ),
};
export const Failed: Story = {
  render: () => (
    <DocumentLifecycle
      kind="invoice"
      steps={[
        { id: 'issued', label: 'Issued', state: 'done', at: '2026-12-03 10:14' },
        { id: 'ksef', label: 'Rejected by KSeF', state: 'error', at: '2026-12-03 10:16' },
      ]}
    />
  ),
};
