/**
 * OptionList stories: a selectable list with icons, meta and badges.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { LanguageFlag, OptionList } from '../../index';

const meta: Meta = { title: 'Components/OptionList', component: OptionList, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const noop = () => {};

function Languages() {
  const [value, setValue] = useState<'pl' | 'en'>('en');
  return (
    <OptionList
      options={[
        { value: 'pl', label: 'Polski', icon: <LanguageFlag code="pl" />, lang: 'pl' },
        { value: 'en', label: 'English', icon: <LanguageFlag code="en" /> },
      ]}
      value={value}
      onSelect={setValue}
      onDismiss={noop}
      autoFocus={false}
    />
  );
}

function Carriers() {
  const [value, setValue] = useState<'inpost' | 'dpd' | 'allegro'>('inpost');
  return (
    <OptionList
      options={[
        { value: 'inpost', label: 'InPost Paczkomat', meta: '12.99 PLN', badge: 'Default' },
        { value: 'dpd', label: 'DPD Courier', meta: '18.50 PLN' },
        { value: 'allegro', label: 'Allegro One Box', meta: '9.99 PLN', extra: 'Only for Allegro orders' },
      ]}
      value={value}
      onSelect={setValue}
      onDismiss={noop}
      autoFocus={false}
      showCheck={false}
    />
  );
}

export const WithIcons: Story = { render: () => <Languages /> };
export const WithMetaAndBadges: Story = { render: () => <Carriers /> };
