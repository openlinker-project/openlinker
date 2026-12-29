/**
 * Icons stories: a gallery of every exported icon with its name.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import {
  ChevronRightIcon,
  EditIcon,
  InfoIcon,
  LabelTagIcon,
  MoreIcon,
  NoteIcon,
  PrinterIcon,
  TruckIcon,
  WarningIcon,
} from '../../index';

const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 16 };
const cell: CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 12 };

const icons = [
  ['WarningIcon', WarningIcon],
  ['InfoIcon', InfoIcon],
  ['ChevronRightIcon', ChevronRightIcon],
  ['MoreIcon', MoreIcon],
  ['LabelTagIcon', LabelTagIcon],
  ['NoteIcon', NoteIcon],
  ['PrinterIcon', PrinterIcon],
  ['TruckIcon', TruckIcon],
  ['EditIcon', EditIcon],
] as const;

const meta: Meta = { title: 'Components/Icons', tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Gallery: Story = {
  render: () => (
    <div style={grid}>
      {icons.map(([name, Icon]) => (
        <div key={name} style={cell}>
          <Icon size={20} />
          <span className="mono">{name}</span>
        </div>
      ))}
    </div>
  ),
};
